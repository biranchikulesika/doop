/**
 * ArcFace face recognition: MobileFaceNet (w600k_mbf.onnx), 512-d embedding.
 *
 * The 5-point alignment mirrors insightface/utils/face_align.py: a similarity
 * transform (uniform scale + rotation + translation, no shear) maps the detected
 * landmarks onto the canonical ArcFace template, then the crop is normalised to
 * (px - 127.5) / 127.5. Kept free of React Native imports so it runs in Node.
 */

/** Canonical ArcFace target points for a 112x112 crop, as [x, y] pairs. */
export const ARCFACE_DST = [
  [38.2946, 51.6963],
  [73.5318, 51.5014],
  [56.0252, 71.7366],
  [41.5493, 92.3655],
  [70.7299, 92.2041],
];

const SIZE = 112;
const MEAN = 127.5;
const STD = 127.5;

/**
 * Least-squares similarity transform mapping `src` (5 points) onto `dst`.
 * Returns the upper 2x3 row-major matrix [a, b, tx, c, d, ty], matching the
 * 2x3 slice that skimage's SimilarityTransform produces.
 */
export function similarityTransform(src: number[][], dst: number[][]): number[] {
  const n = src.length;
  // Normalise both point sets to zero mean, which is what makes the solution a
  // pure similarity (uniform scale + rotation) rather than a general affine.
  const mean = (pts: number[][]) => {
    let sx = 0;
    let sy = 0;
    for (const p of pts) {
      sx += p[0];
      sy += p[1];
    }
    return [sx / n, sy / n];
  };
  const ms = mean(src);
  const md = mean(dst);

  let sxx = 0;
  let sxy = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i][0] - ms[0];
    const sy = src[i][1] - ms[1];
    const dx = dst[i][0] - md[0];
    const dy = dst[i][1] - md[1];
    sxx += dx * sx + dy * sy; // trace of the covariance
    sxy += dy * sx - dx * sy; // its antisymmetric part
  }
  // Variance of the source points; dividing by it is what makes the solution a
  // similarity (uniform scale + rotation) rather than a general affine.
  let variance = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i][0] - ms[0];
    const sy = src[i][1] - ms[1];
    variance += sx * sx + sy * sy;
  }
  const a = sxx / variance;
  const b = sxy / variance;

  const tx = md[0] - (a * ms[0] - b * ms[1]);
  const ty = md[1] - (b * ms[0] + a * ms[1]);
  return [a, -b, tx, b, a, ty];
}

/**
 * Warp the face around `kps` into a SIZE x SIZE RGB blob, normalised for the
 * recognition model. Uses inverse mapping so every output pixel is sampled from
 * the source, avoiding holes.
 */
export function alignCrop(
  rgba: Uint8Array,
  width: number,
  height: number,
  kps: number[],
): Float32Array {
  const src: number[][] = [];
  for (let i = 0; i < 5; i++) {
    src.push([kps[i * 2], kps[i * 2 + 1]]);
  }
  const [a, b, tx, c, d, ty] = similarityTransform(src, ARCFACE_DST);

  const out = new Float32Array(3 * SIZE * SIZE);
  const plane = SIZE * SIZE;
  for (let y = 0; y < SIZE; y++) {
    for (let x = 0; x < SIZE; x++) {
      // Invert [a b tx; c d ty] to find the source pixel for this output pixel.
      const det = a * d - b * c;
      // OpenCV samples warpAffine at integer pixel centres, so no +0.5 here.
      const px = x;
      const py = y;
      const ox = (px - tx) * d - (py - ty) * b;
      const oy = -(px - tx) * c + (py - ty) * a;
      const sx = det === 0 ? 0 : ox / det;
      const sy = det === 0 ? 0 : oy / det;

      const dst = y * SIZE + x;
      if (sx < 0 || sy < 0 || sx > width - 1 || sy > height - 1) {
        // Outside the source: insightface pads with 0, and (0 - 127.5) / 127.5.
        out[dst] = -1;
        out[plane + dst] = -1;
        out[2 * plane + dst] = -1;
        continue;
      }
      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = Math.min(x0 + 1, width - 1);
      const y1 = Math.min(y0 + 1, height - 1);
      const wx = sx - x0;
      const wy = sy - y0;
      const i00 = (y0 * width + x0) * 4;
      const i01 = (y0 * width + x1) * 4;
      const i10 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;
      for (let ch = 0; ch < 3; ch++) {
        const top = rgba[i00 + ch] + (rgba[i01 + ch] - rgba[i00 + ch]) * wx;
        const bot = rgba[i10 + ch] + (rgba[i11 + ch] - rgba[i10 + ch]) * wx;
        out[ch * plane + dst] = (top + (bot - top) * wy - MEAN) / STD;
      }
    }
  }
  return out;
}

/** Cosine distance between two already L2-normalised embeddings. */
export function cosineDistance(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) {
    dot += a[i] * b[i];
  }
  return 1 - dot;
}

/** L2-normalise in place. */
export function normalize(v: Float32Array): Float32Array {
  let norm = 0;
  for (let i = 0; i < v.length; i++) {
    norm += v[i] * v[i];
  }
  norm = Math.sqrt(norm);
  if (norm === 0) {
    return v;
  }
  for (let i = 0; i < v.length; i++) {
    v[i] /= norm;
  }
  return v;
}
