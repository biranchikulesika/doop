# Doop (Face Gallery) — On-Device AI & ML Architecture Guide

This document explains how every AI/ML component in **Doop** works under the hood, written as a clear study & viva reference for your ML/AI class project.

---

## 1. Core Design Philosophy

- **100% On-Device & Privacy-First**: Zero photos, video frames, or biometric embeddings ever leave the phone. All neural networks run locally via **ONNX Runtime** (`onnxruntime-react-native` on Android, `onnxruntime-node` for CLI golden tests) and **ML Kit Text Recognition** (for on-device OCR).
- **Resource Governance**: ONNX sessions are pinned to `intraOpNumThreads = 1` and `interOpNumThreads = 1` with `executionMode = 'sequential'` so background indexing never causes UI jank, scroll stutter, or thermal throttling. Indexing automatically pauses when scrolling, viewing a photo fullscreen, backgrounding the app, or when battery < 15% (unplugged).
- **Single Source of Truth**: All media metadata, face bounding boxes, `Float32` embeddings (`BLOB`), person clusters, and AI observations are persisted in SQLite (`gallery_intel.db`) in WAL mode.

---

## 2. Face Detection — SCRFD (`det_500m.onnx`)

**Where it lives**: [`app/src/ml/scrfd.ts`](../app/src/ml/scrfd.ts), [`app/src/ml/ort.ts`](../app/src/ml/ort.ts)

1. **Preprocessing**:
   - The decoded RGBA image is resized & letterbox-padded (aspect-ratio preserving) to the detector's input size (`128×128` / `640×640`).
   - Pixel values are normalized using `(px - 127.5) / 128.0` into an `NCHW` `Float32` tensor.
2. **Inference & Post-processing**:
   - **SCRFD** (Sample and Computation Redistribution for Efficient Face Detection) predicts candidate bounding boxes, confidence scores, and **5 facial landmarks** (left eye, right eye, nose tip, left mouth corner, right mouth corner) across multi-scale feature strides.
   - Detections below `DEFAULT_DET_THRESH = 0.5` are discarded.
   - **Non-Maximum Suppression (NMS)** with IoU threshold `DEFAULT_NMS_THRESH = 0.4` removes overlapping duplicate boxes for the same face.

---

## 3. Face Alignment & Embedding — MobileFaceNet / ArcFace (`w600k_mbf.onnx`)

**Where it lives**: [`app/src/ml/recognize.ts`](../app/src/ml/recognize.ts)

1. **5-Point Similarity Alignment (`alignCrop`)**:
   - Raw face crops vary in head tilt, scale, and position. Using the 5 SCRFD landmarks, we compute a 2D similarity transform (rotation + scale + translation, no shear) that warps the face onto the standard **112×112 ArcFace reference template**.
   - Pixels are normalized with `(px - 127.5) / 127.5`.
2. **Feature Extraction**:
   - `w600k_mbf.onnx` (MobileFaceNet trained on WebFace600K with ArcFace loss) outputs a **512-dimensional** feature vector.
   - **L2 Normalization**: The 512-D vector is divided by its L2 norm (`||v||₂ = 1`) so it lies on the unit hypersphere.

---

## 4. Person Clustering & Identity Matching (`clusterFromDb`)

**Where it lives**: [`app/src/ml/cluster.ts`](../app/src/ml/cluster.ts), [`GalleryDb.kt`](../app/android/app/src/main/java/com/app/gallery/GalleryDb.kt)

1. **Similarity Metric (Cosine Distance)**:
   - Because every embedding is L2-normalized, cosine similarity is simply the dot product `dot(a, b)`, and cosine distance is `1 - dot(a, b)`.
   - Two faces are considered the same person when their distance is within **`THRESHOLD = 0.65`**.
2. **Clustering Algorithm**:
   - Uses **average-linkage agglomerative clustering** in native Kotlin (`clusterFromDb`) over `Float32` `BLOB` embeddings stored in `face_embeddings`.
   - **Quality Gating & Prototypes**: High-quality faces form person prototypes (`person_prototypes`), while manual user renames/merges/splits are stored as locked assignments and `person_verdicts` so future background scans never overwrite user corrections.

---

## 5. Video Face Detection & Person Grouping

**Where it lives**: [`GalleryModule.kt`](../app/android/app/src/main/java/com/app/gallery/GalleryModule.kt) (`extractVideoFrames`), [`app/App.tsx`](../app/App.tsx)

1. **Keyframe Sampling (`1 FPS`)**:
   - Loading an entire video into memory or decoding every frame (30/60 FPS) is too slow and battery-heavy.
   - `extractVideoFrames` uses Android's `MediaMetadataRetriever.getFrameAtTime(timeUs, OPTION_CLOSEST_SYNC)` at **1 FPS** (capped at 60 frames, scaled to `<= 640px`), which automatically respects video rotation metadata and immediately `.recycle()`s bitmaps.
2. **Intra-Video Deduplication**:
   - Each sampled frame runs through the exact same **SCRFD + MobileFaceNet** pipeline.
   - To avoid storing 60 nearly identical embeddings for one person in a 60s video, a face detection is only saved if its cosine similarity (`dot(a, b)`) with already-kept detections in that video is `< 0.85`.
   - Saved faces are clustered by `clusterFromDb` into the **same `persons` table** as photos—so a person in a video automatically groups with their photos.

---

## 6. Additional On-Device Intelligence

| Feature | Model / Engine | Input → Output | Storage (`observations.obs_type`) |
| :--- | :--- | :--- | :--- |
| **Animal & Pet Detection** | `pet_det_v1.onnx` (YOLOv10n, NMS-free) | `640×640` RGB → `[1, 300, 6]` (`bird`, `cat`, `dog`, `horse`, `sheep`, `cow`, `score ≥ 0.45`) | `'pet'` (surfaced in **Animals** album, kept separate from human `persons`) |
| **Facial Expression** | `expr_v1.onnx` (FER+) | `64×64` grayscale face crop → 8-class softmax (`neutral`, `smile`, `surprise`, `sad`, `anger`, `disgust`, `fear`, `contempt`, `conf ≥ 0.45`) | `'expression'` |
| **Scene & Activity** | `scene_doc_v1.onnx` (MobileNetV2) | `224×224` ImageNet-normalized RGB → 1000-class softmax mapped to `food`, `birthday`, `nature`, `dancing`, `marriage`, `documents` | `'scene'` / `'doc_type'` |
| **On-Device OCR** | ML Kit Text Recognition (`16.0.1`) | Decoded bitmap → extracted Latin text blocks | `'ocr_block'` |
| **Duplicate Detection** | Perceptual `dHash` (native Kotlin) | `9×8` grayscale adjacent-pixel comparison → 64-bit hex hash | `'dhash'` (surfaced in **Duplicates** album) |
| **Events & Memories** | Spatiotemporal clustering (`buildEventCollectionsDb`) | `media.date_taken_ms` gaps > 6 hours (`≥ 4` items) | `collections` + `collection_items` |

---

## 7. Intelligent Search (`smartSearch.ts`)

**Where it lives**: [`app/src/index/smartSearch.ts`](../app/src/index/smartSearch.ts)

1. **Natural-Language Date Parsing (`extractDateRange`)**:
   - Extracts phrases like `"today"`, `"yesterday"`, `"last week"`, `"this month"`, `"december 2025"`, `"december 23"`, `"2025"` into `[startMs, endMs]` bounds on `dateTaken`.
2. **Synonym Expansion (`expandTokenSynonyms`)**:
   - Expands user terms into equivalent stored labels (e.g., `"happy"` / `"smiling"` ↔ `"smile"`, `"crying"` ↔ `"sad"`, `"eating"` ↔ `"food"`, `"marriage"` ↔ `"wedding"`, `"birthday"` ↔ `"cake"`).
3. **Multi-Token `AND` Intersection (`parseSearchQuery`)**:
   - Strips stop words (`"and"`, `"with"`, `"in"`, etc.) and intersects every remaining token group across person names (`photoIdToNames`), locations, and SQLite `observations` (`searchObservationsDb`)—supporting queries like `"sad biranchi"`, `"biranchi and bhabani"`, and `"last week biranchi"`.

---

## 8. Common Viva / Invigilator Questions & Answers

- **Q: Why use L2-normalized embeddings and cosine distance instead of Euclidean distance?**
  - *A*: ArcFace (`w600k_mbf`) optimizes angular margin on a hypersphere. L2-normalizing embeddings makes cosine similarity equal to a fast dot product (`1 - dot(a, b)` for distance) and makes matching invariant to embedding magnitude.
- **Q: Why do you align faces using 5 landmarks before running MobileFaceNet?**
  - *A*: Recognition accuracy drops sharply with head roll/scale variation. The 5-point similarity warp puts eyes, nose, and mouth at fixed pixel coordinates (`112×112`), matching how MobileFaceNet was trained.
- **Q: How do you prevent video face detection from slowing down the phone or bloating the database?**
  - *A*: We sample at 1 FPS using keyframe-aligned `OPTION_CLOSEST_SYNC`, scale frames to `≤ 640px`, recycle bitmaps immediately, run ONNX single-threaded, pause on scroll/background/low-battery, and deduplicate consecutive frame embeddings (`dot ≥ 0.85`).
- **Q: How do you ensure pet embeddings never mix with human face identities?**
  - *A*: Face embeddings live in `face_embeddings` tagged with `w600k_mbf`, while pet detections are stored separately in `observations` (`obs_type = 'pet'`, `model_id = 'pet_det_v1'`) and surfaced in the **Animals** album rather than **People**.
- **Q: How do you verify your TypeScript ML port matches Python InsightFace?**
  - *A*: `ml/golden/make_golden.py` generates ground-truth detections, aligned crops, embeddings, and cluster sizes from Python InsightFace into `scrfd_golden.json`, and `app/src/ml/test_port.ts` runs the exact same `.onnx` files in Node to assert numerical parity.
