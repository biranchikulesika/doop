/**
 * SCRFD-500M face detection, a port of InsightFace's Python implementation.
 *
 * Mirrors insightface/model_zoo/scrfd.py exactly: 9 outputs means fmc=3,
 * strides [8,16,32], 2 anchors per cell, kps on. Written without any React
 * Native import so it can be unit-tested in plain Node.
 */

export type Det = {
  bbox: [number, number, number, number]; // x1, y1, x2, y2 in source pixels
  score: number;
  kps: number[]; // 10 floats: 5 x,y pairs
};

export const DET_SIZE = 640;

/**
 * InsightFace runs SCRFD at two scales when no explicit input_size is given
 * (insightface DEFAULT_DET_SIZES), stacks the candidates, then applies one
 * global NMS. ml/detect.py uses FaceAnalysis with the default det_size, so the
 * on-device path must do the same or it will miss small faces.
 */
export const DET_SIZES: [number, number][] = [
  [128, 128],
  [640, 640],
];

const MEAN = 127.5;
const STD = 128.0;
const STRIDES = [8, 16, 32];
const NUM_ANCHORS = 2;
const DEFAULT_NMS_THRESH = 0.4;
const DEFAULT_DET_THRESH = 0.5;

/**
 * Resize preserving aspect ratio into the top-left of a black `iw x ih` canvas,
 * exactly like insightface's _detect_candidates. The returned blob is NCHW RGB,
 * (px - 127.5) / 128.
 *
 * INVARIANT (letterbox parity with GalleryModule.decodeImage in Kotlin):
 * Android now ships an exact `iw x ih` letterboxed buffer whose aspect math,
 * top-left placement and pad value mirror this function — the pad normalizes
 * to 0.0 because Kotlin pads with raw 127.5±0.5. Output pixels must match the
 * pre-Kotlin JS letterbox closely; changing either side invalidates the face
 * embeddings already persisted in face_index.json (they would stop
 * cosine-matching new ones at THRESHOLD 0.65).
 */
export function preprocess(rgba: Uint8Array, width: number, height: number, iw: number, ih: number) {
  const imRatio = height / width;
  const modelRatio = ih / iw;
  let nw: number;
  let nh: number;
  if (imRatio > modelRatio) {
    nh = ih;
    nw = Math.trunc(ih / imRatio);
  } else {
    nw = iw;
    nh = Math.trunc(iw * imRatio);
  }

  // Fast path: the image already matches the canvas (decodeImage ships a
  // pre-letterboxed 640x640). With step = 1 the bilinear branch below is an
  // exact pass-through anyway, so skip the neighbour gathers and normalize
  // straight from the RGBA buffer — same numbers, ~3x fewer ops per pixel.
  if (nw === width && nh === height && nw === iw && nh === ih) {
    const plane = ih * iw;
    const canvas = new Float32Array(3 * plane);
    for (let i = 0; i < plane; i++) {
      const o = i * 4;
      canvas[i] = (rgba[o] - MEAN) / STD;
      canvas[plane + i] = (rgba[o + 1] - MEAN) / STD;
      canvas[2 * plane + i] = (rgba[o + 2] - MEAN) / STD;
    }
    return { blob: canvas, scale: ih / height, nw, nh };
  }
  // `scale` maps model coordinates back to source pixels; the sampling below
  // needs the inverse, since source = (dst + 0.5) * (srcSize / dstSize) - 0.5.
  const scale = nh / height;
  const stepX = width / nw;
  const stepY = height / nh;

  // cv2.resize INTER_LINEAR on the padded black canvas. We clamp to stay inside
  // the image, which is what OpenCV does at the borders.
  const canvas = new Float32Array(3 * ih * iw);
  const plane = ih * iw;
  for (let y = 0; y < nh; y++) {
    let fy = (y + 0.5) * stepY - 0.5;
    fy = fy < 0 ? 0 : fy > height - 1 ? height - 1 : fy;
    const y0 = Math.floor(fy);
    const y1 = Math.min(y0 + 1, height - 1);
    const wy = fy - y0;
    for (let x = 0; x < nw; x++) {
      let fx = (x + 0.5) * stepX - 0.5;
      fx = fx < 0 ? 0 : fx > width - 1 ? width - 1 : fx;
      const x0 = Math.floor(fx);
      const x1 = Math.min(x0 + 1, width - 1);
      const wx = fx - x0;
      const i00 = (y0 * width + x0) * 4;
      const i01 = (y0 * width + x1) * 4;
      const i10 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;
      const dst = y * iw + x;
      // RGBA -> RGB, and pack the three channels into the NCHW planes.
      for (let c = 0; c < 3; c++) {
        const p00 = rgba[i00 + c];
        const p01 = rgba[i01 + c];
        const p10 = rgba[i10 + c];
        const p11 = rgba[i11 + c];
        const top = p00 + (p01 - p00) * wx;
        const bot = p10 + (p11 - p10) * wx;
        canvas[c * plane + dst] = (top + (bot - top) * wy - MEAN) / STD;
      }
    }
  }
  return { blob: canvas, scale, nw, nh };
}

const ANCHOR_CACHE = new Map<string, Float32Array>();

/**
 * Anchor centres for one stride: a grid of cell centres scaled by the stride,
 * then each centre repeated NUM_ANCHORS times (interleaved), matching
 * insightface's `np.stack([centers] * num_anchors, axis=1).reshape(-1, 2)`.
 */
function anchorCenters(height: number, width: number, stride: number): Float32Array {
  const key = `${height}_${width}_${stride}`;
  const cached = ANCHOR_CACHE.get(key);
  if (cached) return cached;

  const n = height * width * NUM_ANCHORS;
  const out = new Float32Array(n * 2);
  let w = 0;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let a = 0; a < NUM_ANCHORS; a++) {
        out[w++] = x * stride;
        out[w++] = y * stride;
      }
    }
  }
  ANCHOR_CACHE.set(key, out);
  return out;
}

/** Decode distances to boxes; identical to insightface's distance2bbox. */
function distance2bbox(pts: Float32Array, dist: Float32Array, count: number) {
  const out = new Float32Array(count * 4);
  for (let i = 0; i < count; i++) {
    const px = pts[i * 2];
    const py = pts[i * 2 + 1];
    const d = i * 4;
    out[i * 4] = px - dist[d];
    out[i * 4 + 1] = py - dist[d + 1];
    out[i * 4 + 2] = px + dist[d + 2];
    out[i * 4 + 3] = py + dist[d + 3];
  }
  return out;
}

/** Decode distances to 5 keypoints; identical to insightface's distance2kps. */
function distance2kps(pts: Float32Array, dist: Float32Array, count: number) {
  const out = new Float32Array(count * 10);
  for (let i = 0; i < count; i++) {
    const px = pts[i * 2];
    const py = pts[i * 2 + 1];
    for (let j = 0; j < 5; j++) {
      out[i * 10 + j * 2] = px + dist[i * 10 + j * 2];
      out[i * 10 + j * 2 + 1] = py + dist[i * 10 + j * 2 + 1];
    }
  }
  return out;
}

/** Greedy NMS using the +1 area convention insightface uses. */
export function nms(dets: Det[], thresh: number): number[] {
  const order = dets.map((_, i) => i);
  order.sort((a, b) => dets[b].score - dets[a].score);
  const areas = dets.map(d => (d.bbox[2] - d.bbox[0] + 1) * (d.bbox[3] - d.bbox[1] + 1));
  const keep: number[] = [];
  const alive = order.slice();
  while (alive.length > 0) {
    const i = alive.shift()!;
    keep.push(i);
    const rest: number[] = [];
    for (const j of alive) {
      const xx1 = Math.max(dets[i].bbox[0], dets[j].bbox[0]);
      const yy1 = Math.max(dets[i].bbox[1], dets[j].bbox[1]);
      const xx2 = Math.min(dets[i].bbox[2], dets[j].bbox[2]);
      const yy2 = Math.min(dets[i].bbox[3], dets[j].bbox[3]);
      const w = Math.max(0, xx2 - xx1 + 1);
      const h = Math.max(0, yy2 - yy1 + 1);
      const inter = w * h;
      const ovr = inter / (areas[i] + areas[j] - inter);
      if (ovr <= thresh) {
        rest.push(j);
      }
    }
    alive.length = 0;
    alive.push(...rest);
  }
  return keep;
}

export type ScrfdRawOutputs = Float32Array[]; // [s0,s1,s2, b0,b1,b2, k0,k1,k2]

/**
 * Turn one scale's raw model outputs into candidate detections in source-image
 * pixels. `scale` is the resize factor from preprocess(); boxes and keypoints are
 * divided by it, which is how insightface maps back to the original image.
 * NMS is deliberately NOT applied here: insightface runs it once, after the
 * per-scale candidate lists have been stacked.
 */
export function decode(
  raw: ScrfdRawOutputs,
  scale: number,
  iw: number,
  ih: number,
  detThresh = DEFAULT_DET_THRESH,
): Det[] {
  const all: Det[] = [];

  for (let idx = 0; idx < STRIDES.length; idx++) {
    const stride = STRIDES[idx];
    const scores = raw[idx];
    const bboxPred = raw[3 + idx];
    const kpsPred = raw[6 + idx];

    const count = scores.length;

    // bbox and kps predictions are scaled by the stride, as insightface does.
    const bboxScaled = new Float32Array(bboxPred.length);
    for (let i = 0; i < bboxPred.length; i++) {
      bboxScaled[i] = bboxPred[i] * stride;
    }
    const kpsScaled = new Float32Array(kpsPred.length);
    for (let i = 0; i < kpsPred.length; i++) {
      kpsScaled[i] = kpsPred[i] * stride;
    }

    const centers = anchorCenters(ih / stride, iw / stride, stride);
    const boxes = distance2bbox(centers, bboxScaled, count);
    const kpss = distance2kps(centers, kpsScaled, count);

    for (let i = 0; i < count; i++) {
      const s = scores[i];
      if (s < detThresh) {
        continue;
      }
      const kps: number[] = [];
      for (let j = 0; j < 10; j++) {
        kps.push(kpss[i * 10 + j] / scale);
      }
      all.push({
        bbox: [
          boxes[i * 4] / scale,
          boxes[i * 4 + 1] / scale,
          boxes[i * 4 + 2] / scale,
          boxes[i * 4 + 3] / scale,
        ],
        score: s,
        kps,
      });
    }
  }
  return all;
}

/**
 * Run SCRFD exactly like insightface: every scale, candidates stacked, sorted by
 * descending score, then a single global NMS.
 *
 * `run` executes the model on a preprocessed blob, so this module stays free of
 * any ONNX Runtime import and can be tested in plain Node.
 */
export function detect(
  rgba: Uint8Array,
  width: number,
  height: number,
  run: (blob: Float32Array, iw: number, ih: number) => ScrfdRawOutputs | Promise<ScrfdRawOutputs>,
  detThresh = DEFAULT_DET_THRESH,
  nmsThresh = DEFAULT_NMS_THRESH,
): Promise<Det[]> {
  return (async () => {
    const candidates: Det[] = [];
    for (const [iw, ih] of DET_SIZES) {
      const { blob, scale } = preprocess(rgba, width, height, iw, ih);
      candidates.push(...decode(await run(blob, iw, ih), scale, iw, ih, detThresh));
    }
    candidates.sort((a, b) => b.score - a.score);
    return nms(candidates, nmsThresh).map(i => candidates[i]);
  })();
}
