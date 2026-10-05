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

  // Active clusters and the squared-size weight used by Lance-Williams.
  const alive: number[] = [];
  const members: number[][] = [];
  const size: number[] = [];
  const dist: number[][] = [];
  for (let i = 0; i < n; i++) {
    alive.push(i);
    members.push([i]);
    size.push(1);
    const row: number[] = [];
    for (let j = 0; j < n; j++) {
      row.push(i === j ? 0 : distance(i, j));
    }
    dist.push(row);
  }

  while (alive.length > 1) {
    // Find the closest pair of active clusters.
    let best = Infinity;
    let bi = 0;
    let bj = 1;
    for (let ii = 0; ii < alive.length; ii++) {
      for (let jj = ii + 1; jj < alive.length; jj++) {
        const d = dist[alive[ii]][alive[jj]];
        if (d < best) {
          best = d;
          bi = ii;
          bj = jj;
        }
      }
    }
    // sklearn stops when the closest merge would exceed the threshold, and the
    // surviving clusters are the output.
    if (best > threshold) {
      break;
    }

    const a = alive[bi];
    const b = alive[bj];
    const sa = size[a];
    const sb = size[b];
    // Lance-Williams update for average linkage.
    for (const other of alive) {
      if (other === a || other === b) {
        continue;
      }
      dist[a][other] = (sa * dist[a][other] + sb * dist[b][other]) / (sa + sb);
      dist[other][a] = dist[a][other];
    }
    members[a] = members[a].concat(members[b]);
    size[a] = sa + sb;
    dist[a][a] = 0;

    const drop = bj > bi ? bj : bi;
    alive.splice(drop, 1);
  }

  // Biggest group first, ties broken by lowest member index, to match the
  // ordering ml/cluster.py prints.
  const clusters = alive.map(c => members[c].sort((x, y) => x - y));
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

