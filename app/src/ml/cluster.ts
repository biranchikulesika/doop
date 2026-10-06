/**
 * Cosine-distance agglomerative clustering with average linkage.
 *
 * Matches sklearn's AgglomerativeClustering(metric="precomputed",
 * linkage="average", n_clusters=None), which is what ml/cluster.py uses, so the
 * on-device grouping matches the validated Python pipeline.
 */

import { cosineDistance } from './recognize';

export type Cluster = number[]; // indices into the input array

/**
 * Generic average-linkage merge. `n` is small (faces in one photo library), so
 * the O(n^3) Lance-Williams update is fine and keeps the code obvious.
 *
 * ponytail: O(n^3) in face count, ~1 ms at 100 faces. Swap in a sparse
 * neighbour list if a library ever reaches tens of thousands.
 */
export function averageLinkage(distance: (i: number, j: number) => number, n: number, threshold: number): Cluster[] {
  if (n === 0) {
    return [];
  }
  if (n === 1) {
    return [[0]];
  }

  const alive = new Int32Array(n);
  for (let i = 0; i < n; i++) alive[i] = i;
  let aliveCount = n;

  const members: number[][] = Array.from({ length: n }, (_, i) => [i]);
  const size = new Int32Array(n);
  size.fill(1);

  // dist matrix as Float32Array for flat cache locality and zero GC pressure
  const dist = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    const off = i * n;
    for (let j = 0; j < n; j++) {
      dist[off + j] = i === j ? 0 : distance(i, j);
    }
  }

  // nearest[i] = index of closest active cluster to i
  const nearest = new Int32Array(n);
  const nearestDist = new Float32Array(n);

  for (let i = 0; i < n; i++) {
    let bestD = Infinity;
    let bestJ = -1;
    const off = i * n;
    for (let j = 0; j < n; j++) {
      if (i === j) continue;
      const d = dist[off + j];
      if (d < bestD) {
        bestD = d;
        bestJ = j;
      }
    }
    nearest[i] = bestJ;
    nearestDist[i] = bestD;
  }

  while (aliveCount > 1) {
    let best = Infinity;
    let bi = -1;
    let bj = -1;
    for (let k = 0; k < aliveCount; k++) {
      const u = alive[k];
      if (nearestDist[u] < best) {
        best = nearestDist[u];
        bi = u;
        bj = nearest[u];
      }
    }

    if (best > threshold || bi === -1) {
      break;
    }

    const a = bi < bj ? bi : bj;
    const b = bi < bj ? bj : bi;
    const sa = size[a];
    const sb = size[b];
    const totalSize = sa + sb;
    const aOff = a * n;
    const bOff = b * n;

    // Lance-Williams update for average linkage:
    // D(a U b, other) = (sa * D(a, other) + sb * D(b, other)) / (sa + sb)
    for (let k = 0; k < aliveCount; k++) {
      const other = alive[k];
      if (other === a || other === b) continue;
      const d = (sa * dist[aOff + other] + sb * dist[bOff + other]) / totalSize;
      dist[aOff + other] = d;
      dist[other * n + a] = d;
    }
    dist[aOff + a] = 0;

    members[a].push(...members[b]);
    size[a] = totalSize;

    // Remove b from alive
    let bIdx = -1;
    for (let k = 0; k < aliveCount; k++) {
      if (alive[k] === b) {
        bIdx = k;
        break;
      }
    }
    alive[bIdx] = alive[aliveCount - 1];
    aliveCount--;

    // Update nearest for a
    let bestAD = Infinity;
    let bestAJ = -1;
    for (let k = 0; k < aliveCount; k++) {
      const other = alive[k];
      if (other === a) continue;
      const d = dist[aOff + other];
      if (d < bestAD) {
        bestAD = d;
        bestAJ = other;
      }
    }
    nearest[a] = bestAJ;
    nearestDist[a] = bestAD;

    // Update any cluster whose nearest was a or b
    for (let k = 0; k < aliveCount; k++) {
      const other = alive[k];
      if (other === a) continue;
      if (nearest[other] === a || nearest[other] === b) {
        let bestOD = Infinity;
        let bestOJ = -1;
        const oOff = other * n;
        for (let l = 0; l < aliveCount; l++) {
          const cand = alive[l];
          if (cand === other) continue;
          const d = dist[oOff + cand];
          if (d < bestOD) {
            bestOD = d;
            bestOJ = cand;
          }
        }
        nearest[other] = bestOJ;
        nearestDist[other] = bestOD;
      } else {
        const d = dist[other * n + a];
        if (d < nearestDist[other]) {
          nearestDist[other] = d;
          nearest[other] = a;
        }
      }
    }
  }

  // Biggest group first, ties broken by lowest member index, to match the
  // ordering ml/cluster.py prints.
  const clusters: Cluster[] = [];
  for (let k = 0; k < aliveCount; k++) {
    clusters.push(members[alive[k]].sort((x, y) => x - y));
  }
  clusters.sort((p, q) => q.length - p.length || p[0] - q[0]);
  return clusters;
}

/** Fast clustering wrapper for normalized face embeddings. */
export function clusterFaces(embeddings: Float32Array[], threshold: number): Cluster[] {
  const n = embeddings.length;
  if (n === 0) return [];
  if (n === 1) return [[0]];

  // Precompute symmetric pairwise distances in a flat typed array (50% fewer calculations, zero map churn)
  const flatDist = new Float32Array(n * n);
  for (let i = 0; i < n; i++) {
    const offset = i * n;
    for (let j = i + 1; j < n; j++) {
      const d = cosineDistance(embeddings[i], embeddings[j]);
      flatDist[offset + j] = d;
      flatDist[j * n + i] = d;
    }
  }

  const distFn = (i: number, j: number) => flatDist[i * n + j];
  return averageLinkage(distFn, n, threshold);
}

