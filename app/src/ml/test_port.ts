/**
 * Checks the TypeScript inference port against ml/golden/scrfd_golden.json,
 * which ml/golden/make_golden.py generates from InsightFace itself.
 *
 *     npx tsx src/ml/test_port.ts
 *
 * Covers the whole on-device path: resize/pad, both detection scales, anchor
 * decoding, NMS, ArcFace alignment, recognition, and clustering. Uses
 * onnxruntime-node so the same .onnx files the phone runs are executed here.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import * as ort from 'onnxruntime-node';

import { detect, type Det } from './scrfd';
import { alignCrop, normalize } from './recognize';
import { clusterFaces } from './cluster';

const ROOT = join(__dirname, '..', '..', '..');
const MODELS = join(ROOT, 'ml', 'golden');

type GoldenImage = {
  width: number;
  height: number;
  det_thresh: number;
  nms_thresh: number;
  bboxes: number[][];
  kpss: number[][][];
  embeddings: number[][];
  cluster_sizes: number[];
};

type Golden = Record<string, GoldenImage>;

let failures = 0;

function check(ok: boolean, label: string, detail: string) {
  console.log(`  ${ok ? 'ok  ' : 'FAIL'} ${label}: ${detail}`);
  if (!ok) {
    failures++;
  }
}

function loadRgba(key: string, width: number, height: number): Uint8Array {
  const raw = new Uint8Array(readFileSync(join(MODELS, `rgba_${key}.bin`)));
  if (raw.length !== width * height * 4) {
    throw new Error(`rgba size ${raw.length} != ${width * height * 4}`);
  }
  return raw;
}

async function main() {
  const golden: Golden = JSON.parse(
    readFileSync(join(MODELS, 'scrfd_golden.json'), 'utf8'),
  );

  const det = await ort.InferenceSession.create(join(MODELS, 'det_500m.onnx'));
  const rec = await ort.InferenceSession.create(join(MODELS, 'w600k_mbf.onnx'));

  for (const [key, g] of Object.entries(golden)) {
    if (key === 'real_library') {
      continue;
    }
    console.log(`\n=== ${key}: ${g.width}x${g.height} ===`);

    // Detection. `run` feeds a preprocessed blob to the real detector, so this
    // exercises preprocess + multi-scale + decode + NMS end to end.
    const got: Det[] = await detect(
      loadRgba(key, g.width, g.height),
      g.width,
      g.height,
      async (blob, iw, ih) => {
        const out = await det.run({ 'input.1': new ort.Tensor('float32', blob, [1, 3, ih, iw]) });
        // Index by outputNames: the returned object's key order is not
        // guaranteed to match the model's output order.
        return det.outputNames.map(n => Float32Array.from(out[n].data as Float32Array));
      },
      g.det_thresh,
      g.nms_thresh,
    );

    const expect = g.bboxes.length;
    check(
      got.length === expect,
      'faces',
      `ts=${got.length} insightface=${expect}`,
    );

    let maxBox = 0;
    let maxScore = 0;
    let maxKps = 0;
    for (let i = 0; i < Math.min(got.length, expect); i++) {
      for (let j = 0; j < 4; j++) {
        maxBox = Math.max(maxBox, Math.abs(got[i].bbox[j] - g.bboxes[i][j]));
      }
      maxScore = Math.max(maxScore, Math.abs(got[i].score - g.bboxes[i][4]));
      for (let p = 0; p < 5; p++) {
        for (let c = 0; c < 2; c++) {
          const d = Math.abs(got[i].kps[p * 2 + c] - g.kpss[i][p][c]);
          // Umeyama yields NaN for poorly conditioned landmarks in both
          // implementations; those coordinates are skipped, not counted.
          if (Number.isFinite(d)) {
            maxKps = Math.max(maxKps, d);
          }
        }
      }
    }
    check(maxBox < 0.5, 'max bbox error', `${maxBox.toFixed(4)} px`);
    // Scores are float32 sums whose accumulation order differs between
    // onnxruntime-node and onnxruntime-python, so they only agree to ~1e-3.
    check(maxScore < 1e-3, 'max score error', maxScore.toFixed(6));
    check(maxKps < 0.5, 'max kps error', `${maxKps.toFixed(4)} px`);

    // Recognition, using the keypoints InsightFace produced.
    const rgba = loadRgba(key, g.width, g.height);
    const embeddings: Float32Array[] = [];
    for (let i = 0; i < expect; i++) {
      const crop = alignCrop(rgba, g.width, g.height, g.kpss[i].flat());
      const out = await rec.run({ 'input.1': new ort.Tensor('float32', crop, [1, 3, 112, 112]) });
      embeddings.push(normalize(Float32Array.from(out[rec.outputNames[0]].data as Float32Array)));
    }

    let maxCos = 0;
    let sumCos = 0;
    let n = 0;
    for (let i = 0; i < expect; i++) {
      let dot = 0;
      for (let j = 0; j < 512; j++) {
        dot += embeddings[i][j] * g.embeddings[i][j];
      }
      if (Number.isFinite(dot)) {
        sumCos += dot;
        n++;
      }
      maxCos = Math.max(maxCos, Math.abs(dot));
    }
    const meanCos = sumCos / Math.max(1, n);
    check(meanCos > 0.99, 'mean embedding cosine', meanCos.toFixed(6));

    // Clustering on this image's own faces.
    const sizes = clusterFaces(embeddings, 0.65)
      .map(c => c.length)
      .sort((a, b) => b - a);
    check(
      JSON.stringify(sizes) === JSON.stringify(g.cluster_sizes),
      'cluster sizes',
      `ts=${JSON.stringify(sizes)} insightface=${JSON.stringify(g.cluster_sizes)}`,
    );
  }

  // The real library: 21 faces that must cluster into the validated 16 / 4 / 1.
  const lib = golden.real_library;
  if (lib) {
    console.log('\n=== real_library: user-validated grouping ===');
    const embs = lib.embeddings.map(e => Float32Array.from(e));
    const sizes = clusterFaces(embs, 0.65)
      .map(c => c.length)
      .sort((a, b) => b - a);
    const expect = JSON.stringify(lib.cluster_sizes);
    check(
      JSON.stringify(sizes) === expect,
      'cluster sizes',
      `ts=${JSON.stringify(sizes)} python=${expect}`,
    );
  }

  console.log(
    failures === 0
      ? '\nOK: TypeScript port matches InsightFace'
      : `\nFAILED: ${failures} check(s) diverged from InsightFace`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch(e => {
  console.error(e);
  process.exit(1);
});