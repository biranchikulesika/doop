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