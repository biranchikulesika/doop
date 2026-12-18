/**
 * ONNX Runtime session wiring for the on-device models.
 *
 * The .onnx files are bundled as Android assets, and ONNX Runtime resolves
 * `file:///android_asset/` paths for us.
 */
import { Platform } from 'react-native';
import * as ort from 'onnxruntime-react-native';

import { detect, type Det } from './scrfd';
import { alignCrop, normalize } from './recognize';

const DET_MODEL = 'det_500m.onnx';
const REC_MODEL = 'w600k_mbf.onnx';

import { GalleryNative } from '../native/gallery';

function assetUri(name: string): string {
  return Platform.OS === 'android'
    ? `file:///android_asset/models/${name}`
    : `${name}`;
}

/** 9 detector outputs: 3x scores, 3x boxes, 3x keypoints. */
const DET_OUTPUT_COUNT = 9;

let detSession: ort.InferenceSession | null = null;
let recSession: ort.InferenceSession | null = null;
let sessionsPromise: Promise<{ det: ort.InferenceSession; rec: ort.InferenceSession }> | null = null;
let activeInferenceCount = 0;
let releasePending = false;

async function sessions() {
  if (detSession && recSession) {
    return { det: detSession, rec: recSession };
  }
  if (!sessionsPromise) {
    sessionsPromise = (async () => {
      const detPath = Platform.OS === 'android' ? await GalleryNative.getModelPath(DET_MODEL) : assetUri(DET_MODEL);
      const recPath = Platform.OS === 'android' ? await GalleryNative.getModelPath(REC_MODEL) : assetUri(REC_MODEL);
      // Strict gentle CPU limits: 1 thread per session prevents ONNX from monopolizing CPU cores or causing thermal throttling
      const sessionOpts: ort.InferenceSession.SessionOptions = {
        intraOpNumThreads: 1,
        interOpNumThreads: 1,
        executionMode: 'sequential',
        graphOptimizationLevel: 'all',
        enableCpuMemArena: true,
        enableMemPattern: true,
      };
      const [det, rec] = await Promise.all([
        ort.InferenceSession.create(detPath, sessionOpts),
        ort.InferenceSession.create(recPath, sessionOpts),
      ]);
      detSession = det;
      recSession = rec;
      return { det, rec };
    })().catch(err => {
      sessionsPromise = null;
      throw err;
    });
  }
  return sessionsPromise;
}

export type Face = {
  bbox: [number, number, number, number];
  score: number;
  kps: number[];
  embedding: Float32Array;
};

/**
 * Detect and embed every face in one image.
 *
 * INVARIANT (letterbox parity): on Android the native side
 * (GalleryModule.decodeImage) now downscales AND letterboxes into an exact
 * 640x640 RGBA buffer before it crosses the bridge — aspect math, top-left
 * placement and pad value all mirror src/ml/scrfd.ts `preprocess`, which here
 * takes a normalize-only fast path for the pre-letterboxed input. The pixel
 * pipeline output must match the pre-Kotlin JS letterbox closely; changing
 * either side (Kotlin letterbox or JS preprocess/normalize) invalidates the
 * embeddings already persisted in face_index.json — new ones would stop
 * cosine-matching the stored ones at THRESHOLD 0.65.
 */
async function runDetector(
  det: ort.InferenceSession,
  blob: Float32Array,
  iw: number,
  ih: number,
): Promise<Float32Array[]> {
  const inputTensor = new ort.Tensor('float32', blob, [1, 3, ih, iw]);
  let out: ort.InferenceSession.OnnxValueMapType | null = null;
  try {
    out = await det.run({ [det.inputNames[0]]: inputTensor });
    const data: Float32Array[] = [];
    for (let i = 0; i < DET_OUTPUT_COUNT; i++) {
      data.push(Float32Array.from(out[det.outputNames[i]].data as Float32Array));
    }
    return data;
  } finally {
    (inputTensor as any).dispose?.();
    if (out) {
      for (const t of Object.values(out)) {
        (t as any)?.dispose?.();
      }
    }
  }
}

async function performRelease(): Promise<void> {
  if (activeInferenceCount > 0) {
    releasePending = true;
    return;
  }
  releasePending = false;
  const d = detSession;
  const r = recSession;
  detSession = null;
  recSession = null;
  sessionsPromise = null;
  await Promise.all([
    (d as any)?.release?.().catch?.(() => {}),
    (r as any)?.release?.().catch?.(() => {}),
  ]);
}

/**
 * Release cached ONNX sessions to free native arena memory when idle/backgrounded.
 * Defers actual release if an inference call is currently in flight.
 */
export async function releaseSessions(): Promise<void> {
  await performRelease();
}

const REC_CROP_FLOATS = 3 * 112 * 112;
let recSupportsBatch: boolean | null = null;

async function runRecSingle(
  rec: ort.InferenceSession,
  crop: Float32Array,
): Promise<Float32Array> {
  const inputTensor = new ort.Tensor('float32', crop, [1, 3, 112, 112]);
  let out: ort.InferenceSession.OnnxValueMapType | null = null;
  try {
    out = await rec.run({ [rec.inputNames[0]]: inputTensor });
    return normalize(Float32Array.from(out[rec.outputNames[0]].data as Float32Array));
  } finally {
    (inputTensor as any).dispose?.();
    if (out) {
      for (const t of Object.values(out)) {
        (t as any)?.dispose?.();
      }
    }
  }
}

export async function facesIn(
  rgba: Uint8Array,
  width: number,
  height: number,
): Promise<Face[]> {
  releasePending = false;
  activeInferenceCount++;
  try {
    const { det, rec } = await sessions();

    const boxes: Det[] = await detect(
      rgba,
      width,
      height,
      (blob, iw, ih) => runDetector(det, blob, iw, ih),
    );

    if (boxes.length === 0) return [];
    const crops = boxes.map(b => alignCrop(rgba, width, height, b.kps));

    if (boxes.length > 1 && recSupportsBatch !== false) {
      const batched = new Float32Array(boxes.length * REC_CROP_FLOATS);
      for (let i = 0; i < crops.length; i++) {
        batched.set(crops[i], i * REC_CROP_FLOATS);
      }
      const batchTensor = new ort.Tensor('float32', batched, [boxes.length, 3, 112, 112]);
      let out: ort.InferenceSession.OnnxValueMapType | null = null;
      try {
        out = await rec.run({ [rec.inputNames[0]]: batchTensor });
        const raw = out[rec.outputNames[0]].data as Float32Array;
        const dim = Math.floor(raw.length / boxes.length);
        recSupportsBatch = true;
        return boxes.map((b, i) => ({
          bbox: b.bbox,
          score: b.score,
          kps: b.kps,
          embedding: normalize(Float32Array.from(raw.subarray(i * dim, (i + 1) * dim))),
        }));
      } catch {
        // Model exported with static batch=1; remember and fall back to per-face inference.
        recSupportsBatch = false;
      } finally {
        (batchTensor as any).dispose?.();
        if (out) {
          for (const t of Object.values(out)) {
            (t as any)?.dispose?.();
          }
        }
      }
    }

    const faces: Face[] = [];
    for (let i = 0; i < boxes.length; i++) {
      const b = boxes[i];
      const embedding = await runRecSingle(rec, crops[i]);
      faces.push({ bbox: b.bbox, score: b.score, kps: b.kps, embedding });
    }
    return faces;
  } finally {
    activeInferenceCount = Math.max(0, activeInferenceCount - 1);
    if (releasePending && activeInferenceCount === 0) {
      void performRelease();
    }
  }
}

/** Face count without keeping embeddings, for a quick re-check. */
export async function countFaces(rgba: Uint8Array, width: number, height: number): Promise<number> {
  releasePending = false;
  activeInferenceCount++;
  try {
    const { det } = await sessions();
    return await detect(
      rgba,
      width,
      height,
      (blob, iw, ih) => runDetector(det, blob, iw, ih),
    ).then(d => d.length);
  } finally {
    activeInferenceCount = Math.max(0, activeInferenceCount - 1);
    if (releasePending && activeInferenceCount === 0) {
      void performRelease();
    }
  }
}

const PET_MODEL = 'pet_det_v1.onnx';
const PET_CLASSES: Record<number, string> = {
  14: 'bird',
  15: 'cat',
  16: 'dog',
  17: 'horse',
  18: 'sheep',
  19: 'cow',
};
const COCO_OBJECTS: Record<number, string> = {
  1: 'bicycle', 2: 'car', 3: 'motorcycle', 4: 'airplane', 5: 'bus', 6: 'train',
  7: 'truck', 8: 'boat', 9: 'traffic light', 10: 'fire hydrant', 11: 'stop sign',
  12: 'parking meter', 13: 'bench',
  20: 'elephant', 21: 'bear', 22: 'zebra', 23: 'giraffe',
  24: 'backpack', 25: 'umbrella', 26: 'handbag', 27: 'tie', 28: 'suitcase',
  29: 'frisbee', 30: 'skis', 31: 'snowboard', 32: 'sports ball', 33: 'kite',
  34: 'baseball bat', 35: 'baseball glove', 36: 'skateboard', 37: 'surfboard', 38: 'tennis racket',
  39: 'bottle', 40: 'wine glass', 41: 'cup', 42: 'fork', 43: 'knife', 44: 'spoon', 45: 'bowl',
  46: 'banana', 47: 'apple', 48: 'sandwich', 49: 'orange', 50: 'broccoli',
  51: 'carrot', 52: 'hot dog', 53: 'pizza', 54: 'donut', 55: 'cake',
  56: 'chair', 57: 'couch', 58: 'plant', 59: 'bed', 60: 'table', 61: 'toilet',
  62: 'tv', 63: 'laptop', 64: 'mouse', 65: 'remote', 66: 'keyboard', 67: 'phone',
  68: 'microwave', 69: 'oven', 70: 'toaster', 71: 'sink', 72: 'refrigerator',
  73: 'book', 74: 'clock', 75: 'vase', 76: 'scissors', 77: 'teddy bear',
  78: 'hair drier', 79: 'toothbrush',
};
let petSession: ort.InferenceSession | null = null;
let petSessionPromise: Promise<ort.InferenceSession | null> | null = null;

async function getPetDetectorSession(): Promise<ort.InferenceSession | null> {
  if (petSession) return petSession;
  if (!petSessionPromise) {
    petSessionPromise = (async () => {
      try {
        const path =
          Platform.OS === 'android'
            ? await GalleryNative.getModelPath(PET_MODEL)
            : assetUri(PET_MODEL);
        const s = await ort.InferenceSession.create(path, {
          intraOpNumThreads: 1,
          interOpNumThreads: 1,
          executionMode: 'sequential',
          graphOptimizationLevel: 'all',
          enableCpuMemArena: true,
          enableMemPattern: true,
        });
        petSession = s;
        return s;
      } catch {
        return null;
      }
    })();
  }
  return petSessionPromise;
}

/**
 * Runs YOLOv10n pet detection (`pet_det_v1.onnx`) on an RGBA frame.
 * Returns detections with `score >= 0.45` for COCO animal classes in original image coordinates.
 */
export async function detectPets(
  rgba: Uint8Array,
  width: number,
  height: number,
): Promise<Array<{ bbox: [number, number, number, number]; species: string; score: number }>> {
  const session = await getPetDetectorSession();
  if (!session || width <= 0 || height <= 0) return [];

  const SIZE = 640;
  const scale = Math.min(SIZE / width, SIZE / height);
  const nw = Math.max(1, Math.round(width * scale));
  const nh = Math.max(1, Math.round(height * scale));
  const padX = Math.floor((SIZE - nw) / 2);
  const padY = Math.floor((SIZE - nh) / 2);

  const blob = new Float32Array(3 * SIZE * SIZE);
  blob.fill(114 / 255);
  const plane = SIZE * SIZE;

  for (let dy = 0; dy < nh; dy++) {
    const sy = Math.min(height - 1, Math.floor(dy / scale));
    const dstRow = (padY + dy) * SIZE + padX;
    const srcRow = sy * width;
    for (let dx = 0; dx < nw; dx++) {
      const sx = Math.min(width - 1, Math.floor(dx / scale));
      const si = (srcRow + sx) * 4;
      const di = dstRow + dx;
      blob[di] = rgba[si] / 255;
      blob[plane + di] = rgba[si + 1] / 255;
      blob[2 * plane + di] = rgba[si + 2] / 255;
    }
  }

  const inputTensor = new ort.Tensor('float32', blob, [1, 3, SIZE, SIZE]);
  let out: ort.InferenceSession.OnnxValueMapType | null = null;
  try {
    out = await session.run({ [session.inputNames[0]]: inputTensor });
    const outTensor = out[session.outputNames[0]];
    const data = outTensor?.data as Float32Array | undefined;
    if (!data) return [];

    const candidates: Array<{ bbox: [number, number, number, number]; species: string; score: number }> = [];
    for (let i = 0; i + 5 < data.length; i += 6) {
      const score = data[i + 4];
      const clsId = Math.round(data[i + 5]);
      const species = PET_CLASSES[clsId];
      if (!species || score < 0.6) continue;

      const x1 = Math.max(0, Math.round((data[i] - padX) / scale));
      const y1 = Math.max(0, Math.round((data[i + 1] - padY) / scale));
      const x2 = Math.min(width, Math.round((data[i + 2] - padX) / scale));
      const y2 = Math.min(height, Math.round((data[i + 3] - padY) / scale));
      if (x2 <= x1 || y2 <= y1) continue;
      candidates.push({ bbox: [x1, y1, x2, y2], species, score });
    }
    candidates.sort((a, b) => b.score - a.score);
    const results: typeof candidates = [];
    for (const c of candidates) {
      const overlaps = results.some(r => {
        const ix1 = Math.max(r.bbox[0], c.bbox[0]);
        const iy1 = Math.max(r.bbox[1], c.bbox[1]);
        const ix2 = Math.min(r.bbox[2], c.bbox[2]);
        const iy2 = Math.min(r.bbox[3], c.bbox[3]);
        const inter = Math.max(0, ix2 - ix1) * Math.max(0, iy2 - iy1);
        if (inter <= 0) return false;
        const areaA = (r.bbox[2] - r.bbox[0]) * (r.bbox[3] - r.bbox[1]);
        const areaB = (c.bbox[2] - c.bbox[0]) * (c.bbox[3] - c.bbox[1]);
        return inter / Math.max(1, areaA + areaB - inter) > 0.5;
      });
      if (!overlaps) results.push(c);
    }
    return results;
  } finally {
    (inputTensor as any).dispose?.();
    if (out) {
      for (const k of Object.keys(out)) {
        try {
          (out[k] as any)?.dispose?.();
        } catch {
          // ignore
        }
      }
    }
  }
}

/**
 * Reuses `pet_det_v1.onnx` (YOLOv10n) to detect everyday COCO objects (`chair`, `laptop`, `phone`, `book`, etc.).
 */
export async function detectObjects(
  rgba: Uint8Array,
  width: number,
  height: number,
): Promise<Array<{ label: string; score: number }>> {
  const session = await getPetDetectorSession();
  if (!session || width <= 0 || height <= 0) return [];

  const SIZE = 640;
  const scale = Math.min(SIZE / width, SIZE / height);
  const nw = Math.max(1, Math.round(width * scale));
  const nh = Math.max(1, Math.round(height * scale));
  const padX = Math.floor((SIZE - nw) / 2);
  const padY = Math.floor((SIZE - nh) / 2);

  const blob = new Float32Array(3 * SIZE * SIZE);
  blob.fill(114 / 255);
  const plane = SIZE * SIZE;
  for (let dy = 0; dy < nh; dy++) {
    const sy = Math.min(height - 1, Math.floor(dy / scale));
    const dstRow = (padY + dy) * SIZE + padX;
    const srcRow = sy * width;
    for (let dx = 0; dx < nw; dx++) {
      const sx = Math.min(width - 1, Math.floor(dx / scale));
      const si = (srcRow + sx) * 4;
      const di = dstRow + dx;
      blob[di] = rgba[si] / 255;
      blob[plane + di] = rgba[si + 1] / 255;
      blob[2 * plane + di] = rgba[si + 2] / 255;
    }
  }

  const inputTensor = new ort.Tensor('float32', blob, [1, 3, SIZE, SIZE]);
  let out: ort.InferenceSession.OnnxValueMapType | null = null;
  try {
    out = await session.run({ [session.inputNames[0]]: inputTensor });
    const outTensor = out[session.outputNames[0]];
    const data = outTensor?.data as Float32Array | undefined;
    if (!data) return [];

    const bestByLabel = new Map<string, number>();
    for (let i = 0; i + 5 < data.length; i += 6) {
      const score = data[i + 4];
      const label = COCO_OBJECTS[Math.round(data[i + 5])];
      if (!label || score < 0.55) continue;
      const prev = bestByLabel.get(label) ?? 0;
      if (score > prev) bestByLabel.set(label, score);
    }
    return Array.from(bestByLabel.entries()).map(([label, score]) => ({ label, score }));
  } finally {
    (inputTensor as any).dispose?.();
    if (out) {
      for (const k of Object.keys(out)) {
        try {
          (out[k] as any)?.dispose?.();
        } catch {
          // ignore
        }
      }
    }
  }
}

const EXPR_MODEL = 'expr_v1.onnx';
const EXPR_LABELS = ['neutral', 'smile', 'surprise', 'sad', 'anger', 'disgust', 'fear', 'contempt'];
let exprSession: ort.InferenceSession | null = null;
let exprSessionPromise: Promise<ort.InferenceSession | null> | null = null;

async function getExprSession(): Promise<ort.InferenceSession | null> {
  if (exprSession) return exprSession;
  if (!exprSessionPromise) {
    exprSessionPromise = (async () => {
      try {
        const path =
          Platform.OS === 'android'
            ? await GalleryNative.getModelPath(EXPR_MODEL)
            : assetUri(EXPR_MODEL);
        const s = await ort.InferenceSession.create(path, {
          intraOpNumThreads: 1,
          interOpNumThreads: 1,
          executionMode: 'sequential',
          graphOptimizationLevel: 'all',
          enableCpuMemArena: true,
          enableMemPattern: true,
        });
        exprSession = s;
        return s;
      } catch {
        return null;
      }
    })();
  }
  return exprSessionPromise;
}

/**
 * Classifies facial expression (`expr_v1.onnx`, FER+) on a face crop bounded by `bbox`.
 * Returns the top expression label and softmax confidence (`>= 0.45`), or `null`.
 */
export async function detectExpression(
  rgba: Uint8Array,
  width: number,
  height: number,
  bbox: [number, number, number, number],
): Promise<{ label: string; confidence: number } | null> {
  const session = await getExprSession();
  if (!session || width <= 0 || height <= 0) return null;

  const [bx1, by1, bx2, by2] = bbox;
  const x1 = Math.max(0, Math.floor(bx1));
  const y1 = Math.max(0, Math.floor(by1));
  const x2 = Math.min(width, Math.ceil(bx2));
  const y2 = Math.min(height, Math.ceil(by2));
  const bw = x2 - x1;
  const bh = y2 - y1;
  if (bw <= 4 || bh <= 4) return null;

  const SIZE = 64;
  const blob = new Float32Array(SIZE * SIZE);
  for (let dy = 0; dy < SIZE; dy++) {
    const sy = Math.min(height - 1, y1 + Math.floor((dy / SIZE) * bh));
    const srcRow = sy * width;
    for (let dx = 0; dx < SIZE; dx++) {
      const sx = Math.min(width - 1, x1 + Math.floor((dx / SIZE) * bw));
      const si = (srcRow + sx) * 4;
      blob[dy * SIZE + dx] = 0.299 * rgba[si] + 0.587 * rgba[si + 1] + 0.114 * rgba[si + 2];
    }
  }

  const inputTensor = new ort.Tensor('float32', blob, [1, 1, SIZE, SIZE]);
  let out: ort.InferenceSession.OnnxValueMapType | null = null;
  try {
    out = await session.run({ [session.inputNames[0]]: inputTensor });
    const outTensor = out[session.outputNames[0]];
    const logits = outTensor?.data as Float32Array | undefined;
    if (!logits || logits.length < 8) return null;

    let maxLogit = -Infinity;
    for (let i = 0; i < 8; i++) if (logits[i] > maxLogit) maxLogit = logits[i];
    let sumExp = 0;
    let bestIdx = 0;
    let bestExp = -1;
    for (let i = 0; i < 8; i++) {
      const e = Math.exp(logits[i] - maxLogit);
      sumExp += e;
      if (e > bestExp) {
        bestExp = e;
        bestIdx = i;
      }
    }
    const confidence = sumExp > 0 ? bestExp / sumExp : 0;
    if (confidence < 0.45) return null;
    return { label: EXPR_LABELS[bestIdx], confidence };
  } finally {
    (inputTensor as any).dispose?.();
    if (out) {
      for (const k of Object.keys(out)) {
        try {
          (out[k] as any)?.dispose?.();
        } catch {
          // ignore
        }
      }
    }
  }
}

const SCENE_MODEL = 'scene_doc_v1.onnx';
let sceneSession: ort.InferenceSession | null = null;
let sceneSessionPromise: Promise<ort.InferenceSession | null> | null = null;

// Map representative ImageNet-1k class indices to high-level gallery scene, activity, and object labels
function mapImageNetClass(idx: number): string | null {
  if (idx === 923 || (idx >= 924 && idx <= 969)) return 'food'; // plate, dishes, pizza, burger, etc.
  if (idx === 928 || idx === 965) return 'birthday'; // ice cream / cake / dessert
  if (idx === 970 || idx === 971 || idx === 972 || idx === 975 || idx === 976 || idx === 978 || idx === 980) return 'nature'; // alp, valley, cliff, lakeside, promontory, seashore, volcano
  if (idx === 819 || idx === 546 || idx === 402 || idx === 594) return 'dancing'; // stage, electric guitar, acoustic guitar, harp
  if (idx === 578 || idx === 903) return 'marriage'; // gown, ceremonial attire
  if (idx === 917 || idx === 446) return 'documents'; // binder / menu
  if (idx === 418 || idx === 563) return 'pen'; // ballpoint / fountain pen
  if (idx === 921 || idx === 549 || idx === 700) return 'paper'; // book jacket / envelope / paper towel
  if (idx === 559 || idx === 765 || idx === 423) return 'chair'; // folding chair / rocking chair / barber chair
  if (idx === 545) return 'fan'; // electric fan
  if (idx === 620 || idx === 681) return 'laptop'; // laptop / notebook computer
  if (idx === 487) return 'phone'; // cellular telephone
  if (idx === 898 || idx === 720) return 'bottle'; // water bottle / pill bottle
  if (idx === 504 || idx === 968) return 'cup'; // coffee mug / cup
  if (idx === 817 || idx === 656 || idx === 751) return 'car'; // sports car / minivan / racer
  if (idx === 444 || idx === 671) return 'bicycle'; // bicycle-built-for-two / mountain bike
  if (idx === 531 || idx === 892) return 'watch'; // digital watch / wall clock
  if (idx === 836 || idx === 837) return 'glasses'; // sunglasses
  if (idx === 985 || idx === 986 || idx === 984) return 'flower'; // daisy / orchid / rapeseed
  return null;
}

async function getSceneSession(): Promise<ort.InferenceSession | null> {
  if (sceneSession) return sceneSession;
  if (!sceneSessionPromise) {
    sceneSessionPromise = (async () => {
      try {
        const path =
          Platform.OS === 'android'
            ? await GalleryNative.getModelPath(SCENE_MODEL)
            : assetUri(SCENE_MODEL);
        const s = await ort.InferenceSession.create(path, {
          intraOpNumThreads: 1,
          interOpNumThreads: 1,
          executionMode: 'sequential',
          graphOptimizationLevel: 'all',
          enableCpuMemArena: true,
          enableMemPattern: true,
        });
        sceneSession = s;
        return s;
      } catch {
        return null;
      }
    })();
  }
  return sceneSessionPromise;
}

/**
 * Classifies high-level scene/activity context (`scene_doc_v1.onnx`, MobileNetV2) on an RGBA frame.
 */
export async function detectScene(
  rgba: Uint8Array,
  width: number,
  height: number,
): Promise<{ label: string; confidence: number } | null> {
  const session = await getSceneSession();
  if (!session || width <= 0 || height <= 0) return null;

  const SIZE = 224;
  const blob = new Float32Array(3 * SIZE * SIZE);
  const plane = SIZE * SIZE;
  const mean = [0.485, 0.456, 0.406];
  const std = [0.229, 0.224, 0.225];

  for (let dy = 0; dy < SIZE; dy++) {
    const sy = Math.min(height - 1, Math.floor((dy / SIZE) * height));
    const srcRow = sy * width;
    for (let dx = 0; dx < SIZE; dx++) {
      const sx = Math.min(width - 1, Math.floor((dx / SIZE) * width));
      const si = (srcRow + sx) * 4;
      const di = dy * SIZE + dx;
      blob[di] = (rgba[si] / 255 - mean[0]) / std[0];
      blob[plane + di] = (rgba[si + 1] / 255 - mean[1]) / std[1];
      blob[2 * plane + di] = (rgba[si + 2] / 255 - mean[2]) / std[2];
    }
  }

  const inputTensor = new ort.Tensor('float32', blob, [1, 3, SIZE, SIZE]);
  let out: ort.InferenceSession.OnnxValueMapType | null = null;
  try {
    out = await session.run({ [session.inputNames[0]]: inputTensor });
    const outTensor = out[session.outputNames[0]];
    const logits = outTensor?.data as Float32Array | undefined;
    if (!logits || logits.length < 1000) return null;

    let maxLogit = -Infinity;
    for (let i = 0; i < 1000; i++) if (logits[i] > maxLogit) maxLogit = logits[i];
    let sumExp = 0;
    let bestIdx = 0;
    let bestExp = -1;
    for (let i = 0; i < 1000; i++) {
      const e = Math.exp(logits[i] - maxLogit);
      sumExp += e;
      if (e > bestExp) {
        bestExp = e;
        bestIdx = i;
      }
    }
    const confidence = sumExp > 0 ? bestExp / sumExp : 0;
    const label = mapImageNetClass(bestIdx);
    if (!label || confidence < 0.25) return null;
    return { label, confidence };
  } finally {
    (inputTensor as any).dispose?.();
    if (out) {
      for (const k of Object.keys(out)) {
        try {
          (out[k] as any)?.dispose?.();
        } catch {
          // ignore
        }
      }
    }
  }
}

export const CLIP_MODEL_ID = 'clip_vit_b32_v1';
const CLIP_VISION_MODEL = 'clip_vision_v1.onnx';
const CLIP_TEXT_MODEL = 'clip_text_v1.onnx';
const CLIP_TOKENIZER_FILE = 'clip_tokenizer.json';
const CLIP_MEAN = [0.48145466, 0.4578275, 0.40821073];
const CLIP_STD = [0.26862954, 0.26130258, 0.27577711];

let clipVisionPromise: Promise<ort.InferenceSession | null> | null = null;
let clipTextPromise: Promise<ort.InferenceSession | null> | null = null;
let clipTokenizerPromise: Promise<import('./clipTokenizer').ClipTokenizer | null> | null = null;

async function getClipVisionSession(): Promise<ort.InferenceSession | null> {
  if (!clipVisionPromise) {
    clipVisionPromise = (async () => {
      try {
        const path = Platform.OS === 'android'
          ? await GalleryNative.getModelPath(CLIP_VISION_MODEL)
          : assetUri(CLIP_VISION_MODEL);
        return await ort.InferenceSession.create(path, {
          intraOpNumThreads: 1,
          interOpNumThreads: 1,
          executionMode: 'sequential',
          graphOptimizationLevel: 'all',
          enableCpuMemArena: true,
          enableMemPattern: true,
        });
      } catch {
        return null;
      }
    })();
  }
  return clipVisionPromise;
}

async function getClipTextSession(): Promise<ort.InferenceSession | null> {
  if (!clipTextPromise) {
    clipTextPromise = (async () => {
      try {
        const path = Platform.OS === 'android'
          ? await GalleryNative.getModelPath(CLIP_TEXT_MODEL)
          : assetUri(CLIP_TEXT_MODEL);
        return await ort.InferenceSession.create(path, {
          intraOpNumThreads: 2,
          interOpNumThreads: 1,
          executionMode: 'sequential',
          graphOptimizationLevel: 'all',
          enableCpuMemArena: true,
          enableMemPattern: true,
        });
      } catch {
        return null;
      }
    })();
  }
  return clipTextPromise;
}

async function getClipTokenizer(): Promise<import('./clipTokenizer').ClipTokenizer | null> {
  if (!clipTokenizerPromise) {
    clipTokenizerPromise = (async () => {
      try {
        const text = await GalleryNative.readModelText(CLIP_TOKENIZER_FILE);
        if (!text) return null;
        const { createClipTokenizer } = require('./clipTokenizer');
        return createClipTokenizer(text);
      } catch {
        return null;
      }
    })();
  }
  return clipTokenizerPromise;
}

/**
 * Encodes an RGBA image frame into an L2-normalized 512-d CLIP embedding (`clip_vision_v1.onnx`).
 */
export async function encodeClipImage(
  rgba: Uint8Array,
  width: number,
  height: number,
): Promise<Float32Array | null> {
  const session = await getClipVisionSession();
  if (!session || width <= 0 || height <= 0) return null;

  const SIZE = 224;
  const blob = new Float32Array(3 * SIZE * SIZE);
  const plane = SIZE * SIZE;
  // Shortest-side resize + center crop (matches OpenAI CLIP preprocess)
  const cropSize = Math.min(width, height);
  const x0 = Math.floor((width - cropSize) / 2);
  const y0 = Math.floor((height - cropSize) / 2);

  for (let dy = 0; dy < SIZE; dy++) {
    const sy = Math.min(height - 1, y0 + Math.floor((dy / SIZE) * cropSize));
    const srcRow = sy * width;
    for (let dx = 0; dx < SIZE; dx++) {
      const sx = Math.min(width - 1, x0 + Math.floor((dx / SIZE) * cropSize));
      const si = (srcRow + sx) * 4;
      const di = dy * SIZE + dx;
      blob[di] = (rgba[si] / 255 - CLIP_MEAN[0]) / CLIP_STD[0];
      blob[plane + di] = (rgba[si + 1] / 255 - CLIP_MEAN[1]) / CLIP_STD[1];
      blob[2 * plane + di] = (rgba[si + 2] / 255 - CLIP_MEAN[2]) / CLIP_STD[2];
    }
  }

  const inputTensor = new ort.Tensor('float32', blob, [1, 3, SIZE, SIZE]);
  let out: ort.InferenceSession.OnnxValueMapType | null = null;
  try {
    out = await session.run({ [session.inputNames[0]]: inputTensor });
    const raw = out[session.outputNames[0]]?.data as Float32Array | undefined;
    if (!raw || raw.length === 0) return null;
    return normalize(Float32Array.from(raw));
  } finally {
    (inputTensor as any).dispose?.();
    if (out) {
      for (const t of Object.values(out)) {
        (t as any)?.dispose?.();
      }
    }
  }
}

/**
 * Encodes a natural-language search query into an L2-normalized 512-d CLIP text embedding (`clip_text_v1.onnx`).
 */
export async function encodeClipText(query: string): Promise<Float32Array | null> {
  const trimmed = query.trim();
  if (!trimmed) return null;
  const [session, tokenizer] = await Promise.all([getClipTextSession(), getClipTokenizer()]);
  if (!session || !tokenizer) return null;

  const ids = tokenizer.encode(trimmed, 77);
  const inputTensor = new ort.Tensor('int64', ids, [1, 77]);
  let out: ort.InferenceSession.OnnxValueMapType | null = null;
  try {
    out = await session.run({ [session.inputNames[0]]: inputTensor });
    const raw = out[session.outputNames[0]]?.data as Float32Array | undefined;
    if (!raw || raw.length === 0) return null;
    return normalize(Float32Array.from(raw));
  } finally {
    (inputTensor as any).dispose?.();
    if (out) {
      for (const t of Object.values(out)) {
        (t as any)?.dispose?.();
      }
    }
  }
}
