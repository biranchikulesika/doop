# Doop App

React Native app with an Android native layer (`Kotlin` + `SQLite`) and a `Vite` web preview. All AI inference runs locally on the device using ONNX Runtime and ML Kit.

---

## How the Pipeline Works

| Stage | What Happens |
|---|---|
| **Scan** | `GalleryModule.kt` syncs photos from Android `MediaStore` into `gallery_intel.db`. |
| **Decode** | Native Kotlin decodes and letterboxes images to raw RGBA. |
| **Detect** | `det_500m.onnx` (SCRFD-500M) finds faces at `128x128` and `640x640`, then applies global NMS. |
| **Embed** | `w600k_mbf.onnx` (MobileFaceNet) turns 5-point aligned `112x112` crops into 512-D vectors. |
| **Cluster** | `GalleryDb.kt` (`clusterFromDb`) groups faces by cosine distance (`threshold = 0.65`) using average linkage. |
| **Label** | `expr_v1.onnx`, `pet_det_v1.onnx`, `scene_doc_v1.onnx`, and ML Kit OCR tag expressions, pets, objects, scenes, and text. |

Running SCRFD at two scales (`128x128` and `640x640`) matches InsightFace's default behavior so small and distant faces are not missed.

---

## Running Locally

```bash
npm install

# Android (connected device or emulator)
npm run android

# Web preview (http://localhost:3000)
npx vite
```

Grant photo access when prompted on Android. Background indexing starts automatically and pauses while you scroll or view a photo.

---

## Code Layout

```text
app/
├── App.tsx                   # Main app shell and indexing flow
├── src/
│   ├── components/           # Reusable UI components
│   ├── ui/                   # Screens and views
│   ├── theme/                # Design tokens
│   ├── ml/                   # scrfd.ts, recognize.ts, cluster.ts, ort.ts, ort.web.ts
│   ├── index/                # galleryIndex.ts
│   ├── native/               # gallery.ts, gallery.web.ts
│   └── updater/              # Signed APK update checker
└── android/app/src/main/
    ├── assets/models/        # Bundled .onnx models
    └── java/com/app/gallery/ # GalleryModule.kt, GalleryDb.kt
```

`src/ml/` avoids React Native UI imports where possible so core math and clustering stay easy to test in Node.

---

## Bundled Models

Stored in `android/app/src/main/assets/models/`:

- `det_500m.onnx`: SCRFD-500M face detector
- `w600k_mbf.onnx`: MobileFaceNet 512-D face embedder
- `expr_v1.onnx`: FER+ facial expression classifier
- `pet_det_v1.onnx`: YOLOv10n pet and COCO object detector
- `scene_doc_v1.onnx`: MobileNetV2 scene classifier
