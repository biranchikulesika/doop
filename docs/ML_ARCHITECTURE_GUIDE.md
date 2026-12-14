# Doop: Face-gallery ML Pipeline — On-Device AI & ML Architecture

Doop runs all computer vision, clustering, OCR, and search indexing locally on the device. No media, face crops, or embeddings are transmitted to external servers.

---

## 1. Execution Model & Storage

- **Inference Runtime**: ONNX Runtime (`onnxruntime-react-native` on Android, `onnxruntime-node` for Node parity verification). Each session is configured with `intraOpNumThreads = 1`, `interOpNumThreads = 1`, and `executionMode = 'sequential'` to prevent CPU saturation and thermal throttling.
- **Lifecycle Governance**: Background indexing (`startGentleIndexing` in [`app/App.tsx`](../app/App.tsx)) yields during list scrolling, pauses when the fullscreen media viewer is open or the app moves to the background, and halts if battery drops below 15% while unplugged.
- **Persistence**: SQLite (`gallery_intel.db`) in WAL mode (`PRAGMA synchronous = NORMAL`, `PRAGMA temp_store = MEMORY`, 8 MB page cache) managed by [`GalleryDb.kt`](../app/android/app/src/main/java/com/app/gallery/GalleryDb.kt) and [`GalleryModule.kt`](../app/android/app/src/main/java/com/app/gallery/GalleryModule.kt).

---

## 2. Face Detection — SCRFD (`det_500m.onnx`)

**Implementation**: [`app/src/ml/scrfd.ts`](../app/src/ml/scrfd.ts), [`app/src/ml/ort.ts`](../app/src/ml/ort.ts)

1. **Preprocessing**: Decoded RGBA frames are letterbox-resized (preserving aspect ratio) to `128×128` / `640×640` and normalized with `(px - 127.5) / 128.0` into an `NCHW` `Float32` tensor.
2. **Detection & Landmarks**: SCRFD predicts bounding boxes, confidence scores, and 5 facial keypoints (left eye, right eye, nose tip, left mouth corner, right mouth corner) across multi-scale anchor strides.
3. **Filtering**: Detections are filtered at `DEFAULT_DET_THRESH = 0.5` and deduplicated using Non-Maximum Suppression (NMS) with `DEFAULT_NMS_THRESH = 0.4`.

---

## 3. Face Alignment & Embeddings — MobileFaceNet (`w600k_mbf.onnx`)

**Implementation**: [`app/src/ml/recognize.ts`](../app/src/ml/recognize.ts)

1. **5-Point Similarity Alignment (`alignCrop`)**: Using the 5 SCRFD landmarks, a 2D similarity transform (rotation, uniform scale, translation) warps each detected face onto the canonical `112×112` ArcFace reference template, normalized with `(px - 127.5) / 127.5`.
2. **Embedding Extraction**: `w600k_mbf.onnx` produces a 512-dimensional `Float32` vector, which is L2-normalized (`||v||₂ = 1`) so all embeddings lie on the unit hypersphere.

---

## 4. Identity Clustering (`clusterFromDb`)

**Implementation**: [`app/src/ml/cluster.ts`](../app/src/ml/cluster.ts), [`GalleryDb.kt`](../app/android/app/src/main/java/com/app/gallery/GalleryDb.kt)

- **Distance Metric**: Because embeddings are L2-normalized, cosine distance is computed as `1 - dot(a, b)`.
- **Clustering**: Native Kotlin (`clusterFromDb`) performs quality-gated average-linkage agglomerative clustering at `THRESHOLD = 0.65` over `Float32` `BLOB` vectors in `face_embeddings`.
- **Identity Stability**: High-quality faces serve as multi-prototype anchors (`person_prototypes`). Manual renames, merges, and splits are recorded as locked assignments and `person_verdicts` so incremental background scans preserve user edits.

---

## 5. Video Face Detection & Grouping

**Implementation**: [`GalleryModule.kt`](../app/android/app/src/main/java/com/app/gallery/GalleryModule.kt) (`extractVideoFrames`), [`app/App.tsx`](../app/App.tsx)

1. **Keyframe Sampling**: `MediaMetadataRetriever.getFrameAtTime(timeUs, OPTION_CLOSEST_SYNC)` samples frames at **1 FPS** (capped at 60 frames, scaled to `≤ 640px`), respecting video rotation metadata and recycling bitmaps immediately after RGBA extraction.
2. **Intra-Video Deduplication**: Each sampled frame is processed by SCRFD and MobileFaceNet. To avoid storing redundant embeddings across consecutive frames, a detection is retained only if its cosine similarity (`dot(a, b)`) with already-kept detections in that video is `< 0.85`.
3. **Cross-Media Grouping**: Retained video face observations are stored in `faces` / `face_embeddings` and clustered by `clusterFromDb` into the unified `persons` table alongside photos.

---

## 6. Auxiliary On-Device Models & Signals

All non-face signals are stored in `observations` tagged by `(model_id, model_version)` so embedding spaces and label types never mix:

| Task | Model / Engine | Input → Output | Storage (`observations.obs_type`) |
| :--- | :--- | :--- | :--- |
| **Animal & Pet Detection** | `pet_det_v1.onnx` (YOLOv10n, NMS-free) | `640×640` RGB → `[1, 300, 6]` (`bird`, `cat`, `dog`, `horse`, `sheep`, `cow`, `score ≥ 0.45`) | `'pet'` (surfaced in the **Animals** album, isolated from `persons`) |
| **Facial Expressions** | `expr_v1.onnx` (FER+) | `64×64` grayscale face crop → 8-class softmax (`neutral`, `smile`, `surprise`, `sad`, `anger`, `disgust`, `fear`, `contempt`, `conf ≥ 0.45`) | `'expression'` |
| **Scene & Activity** | `scene_doc_v1.onnx` (MobileNetV2) | `224×224` ImageNet-normalized RGB → 1000-class softmax mapped to `food`, `birthday`, `nature`, `dancing`, `marriage`, `documents` | `'scene'` / `'doc_type'` |
| **On-Device OCR** | ML Kit Text Recognition (`16.0.1`) | Decoded bitmap → extracted Latin text blocks | `'ocr_block'` |
| **Duplicate Detection** | Perceptual `dHash` (native Kotlin) | `9×8` grayscale adjacent-pixel comparison → 64-bit hex hash | `'dhash'` (surfaced in the **Duplicates** album) |
| **Events & Memories** | Spatiotemporal clustering (`buildEventCollectionsDb`) | `media.date_taken_ms` gaps > 6 hours (`≥ 4` items) | `collections` + `collection_items` |

---

## 7. Query Parsing & Multi-Signal Search

**Implementation**: [`app/src/index/smartSearch.ts`](../app/src/index/smartSearch.ts), [`GalleryModule.kt`](../app/android/app/src/main/java/com/app/gallery/GalleryModule.kt) (`searchObservationsDb`)

1. **Date Extraction (`extractDateRange`)**: Parses natural-language date expressions (`"today"`, `"yesterday"`, `"last week"`, `"this month"`, `"december 2025"`, `"december 23"`, `"2025"`) into `[startMs, endMs]` bounds applied to `media.date_taken_ms`.
2. **Synonym Expansion (`expandTokenSynonyms`)**: Maps user terms to stored observation labels (e.g., `"happy"` / `"smiling"` ↔ `"smile"`, `"crying"` ↔ `"sad"`, `"eating"` ↔ `"food"`, `"marriage"` ↔ `"wedding"`, `"birthday"` ↔ `"cake"`).
3. **Multi-Token Intersection (`parseSearchQuery`)**: Strips stop words (`"and"`, `"with"`, `"in"`, etc.) and intersects every token group across person names (`photoIdToNames`), locations, and SQLite `observations`.

---

## 8. Cross-Platform Parity Verification

The TypeScript ML port is verified against Python InsightFace outputs via [`ml/golden/make_golden.py`](../ml/golden/make_golden.py) (which generates `scrfd_golden.json`) and [`app/src/ml/test_port.ts`](../app/src/ml/test_port.ts), which executes the same `.onnx` models in Node and asserts bounding-box, landmark, embedding, and cluster-size parity.
