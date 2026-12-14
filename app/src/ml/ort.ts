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

    const faces: Face[] = [];
    for (const b of boxes) {
      const crop = alignCrop(rgba, width, height, b.kps);
      const inputTensor = new ort.Tensor('float32', crop, [1, 3, 112, 112]);
      let out: ort.InferenceSession.OnnxValueMapType | null = null;
      try {
        out = await rec.run({ [rec.inputNames[0]]: inputTensor });
        const embedding = normalize(Float32Array.from(out[rec.outputNames[0]].data as Float32Array));
        faces.push({ bbox: b.bbox, score: b.score, kps: b.kps, embedding });
      } finally {
        (inputTensor as any).dispose?.();
        if (out) {
          for (const t of Object.values(out)) {
            (t as any)?.dispose?.();
          }
        }
      }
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

    const results: Array<{ bbox: [number, number, number, number]; species: string; score: number }> = [];
    for (let i = 0; i + 5 < data.length; i += 6) {
      const score = data[i + 4];
      const clsId = Math.round(data[i + 5]);
      const species = PET_CLASSES[clsId];
      if (!species || score < 0.45) continue;

      const x1 = Math.max(0, Math.round((data[i] - padX) / scale));
      const y1 = Math.max(0, Math.round((data[i + 1] - padY) / scale));
      const x2 = Math.min(width, Math.round((data[i + 2] - padX) / scale));
      const y2 = Math.min(height, Math.round((data[i + 3] - padY) / scale));
      if (x2 <= x1 || y2 <= y1) continue;
      results.push({ bbox: [x1, y1, x2, y2], species, score });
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

// Map representative ImageNet-1k class indices to high-level gallery scene/activity labels
function mapImageNetClass(idx: number): string | null {
  if (idx === 923 || (idx >= 924 && idx <= 969)) return 'food'; // plate, dishes, pizza, burger, etc.
  if (idx === 928 || idx === 965) return 'birthday'; // ice cream / cake / dessert
  if (idx === 970 || idx === 971 || idx === 972 || idx === 975 || idx === 976 || idx === 978 || idx === 980) return 'nature'; // alp, valley, cliff, lakeside, promontory, seashore, volcano
  if (idx === 819 || idx === 546 || idx === 402 || idx === 594) return 'dancing'; // stage, electric guitar, acoustic guitar, harp
  if (idx === 578 || idx === 903) return 'marriage'; // gown, wig/ceremonial attire
  if (idx === 917 || idx === 921 || idx === 446) return 'documents'; // comic/book/menu/binder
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
