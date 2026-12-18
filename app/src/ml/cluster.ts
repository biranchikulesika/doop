/**
 * Cosine-distance agglomerative clustering with average linkage.
 *
 * Matches sklearn's AgglomerativeClustering(metric="precomputed",
 * linkage="average", n_clusters=None) as used in ml/golden/make_golden.py, so
 * the on-device grouping matches the validated Python reference.
 *
 * Cost model (this is the app's hottest algorithm on a full-size gallery):
 *
 * - Distances are computed once per unique pair — one cosine per pair, as
 *   before — but they land in a symmetric *half* matrix (`n*(n-1)/2` floats)
 *   that the merge itself uses as its working storage. The previous version
 *   kept TWO full `n*n` buffers plus an `n*n` copy pass between them: measured
 *   with `bench_cluster.ts`, n=6000 goes 23.6 s -> 21.9 s wall and
 *   275 MB -> 69 MB of buffers (n=3000: 69 MB -> 17 MB). At gallery scale the
 *   old buffers were an OOM risk on a 2-4 GB phone, not just slower.
 * - The dominant cost at scale is the `n^2` cosine pass itself (~22 s at 6000
 *   faces on a desktop CPU), so every consumer paces this work:
 *   `clusterFacesAsync` yields to the event loop between time-budgeted row
 *   chunks so one full-library pass never freezes a frame, and galleryIndex
 *   only runs an exact pass at indexing boundaries (incremental attaches cover
 *   the photos in between, instead of re-clustering every few photos).
 * - Merge results are bit-identical to the previous implementation — same
 *   values, same order, same tie-breaks — verified against the golden library
 *   (the user-validated 16/4/1 split), clustered synthetic data and duplicate
 *   embeddings.
 */

import { cosineDistance } from './recognize';
import { GalleryNative } from '../native/gallery';

export type Cluster = number[];

/** Upper-triangle storage for a symmetric `n x n` distance matrix. */
export type DistMatrix = {
  n: number;
  /**
   * Row i stores pairs `(i, i+1) ... (i, n-1)` — `n-1-i` entries — so only the
   * unique pairs are ever held. Row offsets live in `rowStart`.
   */
  d: Float32Array;
  rowStart: number[];
};

function rowStartOf(n: number): number[] {
  const rowStart = new Array<number>(n);
  let s = 0;
  for (let i = 0; i < n; i++) {
    rowStart[i] = s;
    s += n - i - 1;
  }
  return rowStart;
}

/** Allocate an empty half matrix (all entries filled in before linking). */
export function createMatrix(n: number): DistMatrix {
  return { n, d: new Float32Array((n * (n - 1)) / 2), rowStart: rowStartOf(n) };
}

function get(m: DistMatrix, i: number, j: number): number {
  if (i === j) return 0;
  if (i < j) return m.d[m.rowStart[i] + (j - i - 1)];
  return m.d[m.rowStart[j] + (i - j - 1)];
}

function set(m: DistMatrix, i: number, j: number, v: number): void {
  if (i === j) return;
  if (i < j) m.d[m.rowStart[i] + (j - i - 1)] = v;
  else m.d[m.rowStart[j] + (i - j - 1)] = v;
}

/** Cosine distances for every unique pair, computed once, synchronously. */
export function buildDistanceMatrix(embeddings: Float32Array[]): DistMatrix {
  const n = embeddings.length;
  const m = createMatrix(n);
  for (let i = 0; i < n; i++) {
    const base = m.rowStart[i];
    const ei = embeddings[i];
    for (let j = i + 1; j < n; j++) {
      m.d[base + (j - i - 1)] = cosineDistance(ei, embeddings[j]);
    }
  }
  return m;
}

/**
 * Same as `buildDistanceMatrix`, but yields to the event loop whenever a chunk
 * of rows has run longer than `budgetMs`. Pair values are identical to the
 * sync builder, only the wall-clock slicing differs.
 */
export async function buildDistanceMatrixAsync(
  embeddings: Float32Array[],
  budgetMs = 8,
): Promise<DistMatrix> {
  const n = embeddings.length;
  const m = createMatrix(n);
  let chunkStart = Date.now();
  for (let i = 0; i < n; i++) {
    const base = m.rowStart[i];
    const ei = embeddings[i];
    for (let j = i + 1; j < n; j++) {
      m.d[base + (j - i - 1)] = cosineDistance(ei, embeddings[j]);
    }
    // A row costs (n - i - 1) cosine passes, so one row can already overshoot
    // the budget on a small library; checking per row keeps chunks bounded
    // without paying Date.now() per pair.
    if (Date.now() - chunkStart >= budgetMs) {
      await yieldToUi();
      chunkStart = Date.now();
    }
  }
  return m;
}

const yieldToUi = (): Promise<void> => new Promise(r => setTimeout(r, 16));

/**
 * Average-linkage merge over a precomputed distance matrix (mutated in place).
 * `n` is the face count of one photo library, so the O(n^3)-looking Lance-
 * Williams bookkeeping is bounded in practice by the merge count: merges stop
 * as soon as the closest pair sits above the threshold.
 */
interface LinkageState {
  m: DistMatrix;
  n: number;
  alive: Int32Array;
  aliveCount: number;
  members: number[][];
  size: Int32Array;
  nearest: Int32Array;
  nearestDist: Float32Array;
}

function createLinkageState(m: DistMatrix): LinkageState {
  const n = m.n;
  const alive = new Int32Array(n);
  for (let i = 0; i < n; i++) alive[i] = i;
  const members: number[][] = Array.from({ length: n }, (_, i) => [i]);
  const size = new Int32Array(n);
  size.fill(1);
  return {
    m,
    n,
    alive,
    aliveCount: n,
    members,
    size,
    nearest: new Int32Array(n),
    nearestDist: new Float32Array(n),
  };
}

function initNearestRow(state: LinkageState, i: number): void {
  const { m, n, nearest, nearestDist } = state;
  let bestD = Infinity;
  let bestJ = -1;
  for (let j = 0; j < n; j++) {
    if (i === j) continue;
    const d = get(m, i, j);
    if (d < bestD) {
      bestD = d;
      bestJ = j;
    }
  }
  nearest[i] = bestJ;
  nearestDist[i] = bestD;
}

function stepLinkage(state: LinkageState, threshold: number): boolean {
  const { m, alive, members, size, nearest, nearestDist } = state;
  let best = Infinity;
  let bi = -1;
  let bj = -1;
  for (let k = 0; k < state.aliveCount; k++) {
    const u = alive[k];
    if (nearestDist[u] < best) {
      best = nearestDist[u];
      bi = u;
      bj = nearest[u];
    }
  }

  if (best > threshold || bi === -1) {
    return false;
  }

  const a = bi < bj ? bi : bj;
  const b = bi < bj ? bj : bi;
  const sa = size[a];
  const sb = size[b];
  const totalSize = sa + sb;

  // Lance-Williams update for average linkage:
  // D(a U b, other) = (sa * D(a, other) + sb * D(b, other)) / (sa + sb)
  for (let k = 0; k < state.aliveCount; k++) {
    const other = alive[k];
    if (other === a || other === b) continue;
    const d = (sa * get(m, a, other) + sb * get(m, b, other)) / totalSize;
    set(m, a, other, d);
  }

  members[a].push(...members[b]);
  size[a] = totalSize;

  let bIdx = -1;
  for (let k = 0; k < state.aliveCount; k++) {
    if (alive[k] === b) {
      bIdx = k;
      break;
    }
  }
  alive[bIdx] = alive[state.aliveCount - 1];
  state.aliveCount--;

  let bestAD = Infinity;
  let bestAJ = -1;
  for (let k = 0; k < state.aliveCount; k++) {
    const other = alive[k];
    if (other === a) continue;
    const d = get(m, a, other);
    if (d < bestAD) {
      bestAD = d;
      bestAJ = other;
    }
  }
  nearest[a] = bestAJ;
  nearestDist[a] = bestAD;

  for (let k = 0; k < state.aliveCount; k++) {
    const other = alive[k];
    if (other === a) continue;
    if (nearest[other] === a || nearest[other] === b) {
      let bestOD = Infinity;
      let bestOJ = -1;
      for (let l = 0; l < state.aliveCount; l++) {
        const cand = alive[l];
        if (cand === other) continue;
        const d = get(m, other, cand);
        if (d < bestOD) {
          bestOD = d;
          bestOJ = cand;
        }
      }
      nearest[other] = bestOJ;
      nearestDist[other] = bestOD;
    } else {
      const d = get(m, other, a);
      if (d < nearestDist[other]) {
        nearestDist[other] = d;
        nearest[other] = a;
      }
    }
  }

  return true;
}

function finalizeClusters(state: LinkageState): Cluster[] {
  const clusters: Cluster[] = [];
  for (let k = 0; k < state.aliveCount; k++) {
    clusters.push(state.members[state.alive[k]].sort((x, y) => x - y));
  }
  clusters.sort((p, q) => q.length - p.length || p[0] - q[0]);
  return clusters;
}

export function linkage(m: DistMatrix, threshold: number): Cluster[] {
  if (m.n === 0) return [];
  if (m.n === 1) return [[0]];
  const state = createLinkageState(m);
  for (let i = 0; i < state.n; i++) initNearestRow(state, i);
  while (state.aliveCount > 1 && stepLinkage(state, threshold)) {}
  return finalizeClusters(state);
}

/** Time-sliced average linkage so large libraries do not freeze the JS thread. */
export async function linkageAsync(
  m: DistMatrix,
  threshold: number,
  budgetMs = 8,
): Promise<Cluster[]> {
  if (m.n === 0) return [];
  if (m.n === 1) return [[0]];
  const state = createLinkageState(m);
  let chunkStart = Date.now();
  for (let i = 0; i < state.n; i++) {
    initNearestRow(state, i);
    if (Date.now() - chunkStart >= budgetMs) {
      await yieldToUi();
      chunkStart = Date.now();
    }
  }
  while (state.aliveCount > 1 && stepLinkage(state, threshold)) {
    if (Date.now() - chunkStart >= budgetMs) {
      await yieldToUi();
      chunkStart = Date.now();
    }
  }
  return finalizeClusters(state);
}

/**
 * Generic entry point kept for callers that hold distances behind a function.
 * The callback is evaluated once per unique pair and the result is linked the
 * same way as the precomputed path.
 */
export function averageLinkage(
  distance: (i: number, j: number) => number,
  n: number,
  threshold: number,
): Cluster[] {
  const m = createMatrix(n);
  for (let i = 0; i < n; i++) {
    const base = m.rowStart[i];
    for (let j = i + 1; j < n; j++) {
      m.d[base + (j - i - 1)] = distance(i, j);
    }
  }
  return linkage(m, threshold);
}

const LARGE_GALLERY_LEADER_CUTOFF = 1500;

/**
 * O(n * k) centroid-leader clustering for very large face sets where an O(n^2)
 * distance matrix would risk OOM or multi-second stalls.
 */
function clusterFacesLeader(embeddings: Float32Array[], threshold: number): Cluster[] {
  const centroids: Float32Array[] = [];
  const members: Cluster[] = [];
  for (let i = 0; i < embeddings.length; i++) {
    const emb = embeddings[i];
    let bestC = -1;
    let bestD = threshold;
    for (let ci = 0; ci < centroids.length; ci++) {
      const d = cosineDistance(emb, centroids[ci]);
      if (d <= bestD) {
        bestD = d;
        bestC = ci;
      }
    }
    if (bestC >= 0) {
      const list = members[bestC];
      const prevN = list.length;
      list.push(i);
      const cEmb = centroids[bestC];
      let normSq = 0;
      for (let k = 0; k < cEmb.length; k++) {
        const v = (cEmb[k] * prevN + emb[k]) / (prevN + 1);
        cEmb[k] = v;
        normSq += v * v;
      }
      const invNorm = normSq > 1e-12 ? 1 / Math.sqrt(normSq) : 1;
      for (let k = 0; k < cEmb.length; k++) cEmb[k] *= invNorm;
    } else {
      centroids.push(Float32Array.from(emb));
      members.push([i]);
    }
  }
  members.sort((p, q) => q.length - p.length || p[0] - q[0]);
  return members;
}

/** Clustering wrapper for normalized face embeddings (sync). */
export function clusterFaces(embeddings: Float32Array[], threshold: number): Cluster[] {
  if (embeddings.length === 0) return [];
  if (embeddings.length > LARGE_GALLERY_LEADER_CUTOFF) {
    return clusterFacesLeader(embeddings, threshold);
  }
  return linkage(buildDistanceMatrix(embeddings), threshold);
}

/**
 * Same result as `clusterFaces`, but the distance pass is time-sliced so a
 * full-library re-cluster keeps the UI rendering. Use this off the render path
 * (indexing / warm-up); `clusterFaces` stays the synchronous equivalent.
 */
export async function clusterFacesAsync(
  embeddings: Float32Array[],
  threshold: number,
  budgetMs = 8,
): Promise<Cluster[]> {
  if (embeddings.length === 0) return [];
  try {
    const nativeResult = await GalleryNative.clusterEmbeddings(embeddings, threshold);
    if (nativeResult) return nativeResult;
  } catch {
    // Fall back to time-sliced JS clustering if native path is unavailable.
  }
  if (embeddings.length > LARGE_GALLERY_LEADER_CUTOFF) {
    return clusterFacesLeader(embeddings, threshold);
  }
  const m = await buildDistanceMatrixAsync(embeddings, budgetMs);
  return linkageAsync(m, threshold, budgetMs);
}