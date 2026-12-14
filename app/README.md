# On-device People gallery (React Native)

Android app that finds faces in your photo gallery, groups them into people, and
lets you put a name on each person. Everything runs on the device with ONNX
Runtime; no server, no network calls.

It is a port of the Python pipeline in `../ml`, and the port is checked against
InsightFace itself (see **Verifying the port** below).

## How it works

| Stage | What happens |
| --- | --- |
| Gallery scan | Native module queries `MediaStore` for every image |
| Decode | Kotlin decodes to raw RGBA (React Native has no image decoder) |
| Detection | SCRFD-500M at **two scales**, 128×128 and 640×640 |
| Recognition | MobileFaceNet, 512-d, L2-normalised, from 5-point aligned crops |
| Grouping | Average-linkage agglomerative clustering on cosine distance, threshold `0.65` |
| Names | Stored against a stable per-person anchor, so they survive re-clustering |

Detection runs at two scales because that is what InsightFace does by default
(`DEFAULT_DET_SIZES = [(128,128), (640,640)]`); candidates from both passes are
stacked and then reduced by a single global NMS. A fixed 640 pass alone misses
small faces.

## Running it

```sh
npm install
npm run android          # needs a connected device or running emulator
```

Grant photo access when prompted. The first scan is slow (a couple of seconds
per photo); later scans only process photos that are new, so they are quick.

## Verifying the port

`ml/golden/make_golden.py` regenerates `ml/golden/scrfd_golden.json` from InsightFace:
raw model tensors at each scale, the authoritative detections and keypoints, and
recognition embeddings. It also embeds the real library's clustering result.

```sh
cd app && npm run test:port
```

Checks the TypeScript against it:

```
=== group: 1280x886 ===
  ok   faces: ts=6 insightface=6
  ok   max bbox error: 0.0939 px
  ok   max kps error: 0.0668 px
  ok   mean embedding cosine: 0.999897
=== real_library: user-validated grouping ===
  ok   cluster sizes: ts=[16,4,1] python=[16,4,1]
```

Boxes and keypoints land within ~0.1 px of InsightFace. Embeddings agree to
cosine 0.995+. Score differences are ~3e-4, which is just float32 accumulation
order differing between the two ONNX runtimes.

## Layout

```
src/ml/scrfd.ts          resize/pad, anchors, decode, two-scale detect, NMS
src/ml/recognize.ts      ArcFace similarity align, embed helpers, cosine distance
src/ml/cluster.ts        average-linkage agglomerative clustering
src/ml/ort.ts            ONNX session wiring + facesIn()
src/ml/test_port.ts      the check above (Node, not shipped in the app)
src/native/gallery.ts    typed bridge to the Kotlin module
src/index/galleryIndex.ts  incremental index, people grouping, name persistence
android/.../gallery/     GalleryModule.kt, GalleryPackage.kt
```

`src/ml/*.ts` deliberately import nothing from React Native so the inference
core stays runnable in plain Node for testing.

## Models

`det_500m.onnx` and `w600k_mbf.onnx` from InsightFace's `buffalo_sc`, bundled as
Android assets under `android/app/src/main/assets/models/` and loaded via
`file:///android_asset/models/...`.

## Notes and limits

- Android only so far; `App.tsx` shows an explicit message elsewhere. The iOS
  side would need the same native module written in Swift/ObjC.
- Labels and the index persist as one JSON file in the app's private storage
  (via the native module, so there is no AsyncStorage dependency).
- A person is anchored to its single largest face. Re-indexing a photo could
  move that anchor and lose a name.
- `0.65` was tuned on one small library of 3 people; worth re-checking on a
  larger and more varied one.
- The debug APK is large (~16 MB of models plus three ABIs of ONNX Runtime).
  Release builds should use ABI splits.