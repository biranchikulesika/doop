# Future Plans & Media Intelligence Expansion

This document outlines the planned evolution of **Face Gallery** on top of the local-first SQLite intelligence foundation (`gallery_intel.db`) and shared `AIModel` / `analysis_jobs` architecture.

---

## 1. Architectural Foundation (Implemented)

- **Media Infrastructure (`media`, `media_metadata`, `media_assets`)**: Composite MediaStore identity `(volume_name, media_type, mediastore_id)` with `date_modified_s` and `file_size` replacement detection, WAL-mode SQLite persistence, and size-bounded thumbnail caching (`GalleryThumbnailProvider`).
- **AI Processing Infrastructure (`model_registry`, `analysis_jobs`, `AIModel<Input, Output>`)**: Decoupled model registration tagged by `(model_id, version)`, persistent priority job queue with dependency edges (`depends_on_task`), crash recovery, exponential retry backoff, and Android thermal/battery/scroll gates.
- **Face Intelligence (`faces`, `face_embeddings`, `persons`, `person_faces`, `person_prototypes`, `person_verdicts`)**: Quality-gated face clustering in native Kotlin (`clusterFromDb`) with `Float32` `BLOB` embeddings, multi-prototype matching, locked manual assignments, and persistent user merge/split verdicts.

---

## 2. Planned Expansion Roadmap

### 2.1 Facial Expressions & Moments
- **Model**: Lightweight expression classifier consuming aligned `112x112` face crops (`depends_on_task = 'face_detect'`).
- **Storage**: `observations` (`obs_type = 'expression'`, `subject_face_id = faces.id`, `label` in `['smile', 'laugh', 'neutral', ...]`).
- **Distinction**: Expressions are properties of a specific face observation in one photo, never merged into permanent `persons` identity. Enables searching *"smiling portraits"* or selecting the best cover photo for a person.

### 2.2 Clothing & Outfit Recognition
- **Model**: Upper-body / person attribute extractor conditioned on `faces.bbox` + full image.
- **Storage**: `observations` (`obs_type = 'outfit'`, `subject_face_id = faces.id`, `payload_json` with color/garment attributes).
- **Use Case**: Same-day event grouping and disambiguation when a face is partially occluded or turned away.

### 2.3 Animal & Pet Recognition
- **Model**: Pet detector + pet Re-ID embedding model (separate `model_id` / embedding space from `w600k_mbf`).
- **Storage**: Dedicated pet detections/embeddings or `entities` (`entity_type = 'pet'`) linked to `observations`, keeping human face embeddings and pet embeddings strictly isolated by `(model_id, model_version)`.

### 2.4 Scene, Object & Document Classification
- **Model**: MobileNet / EfficientNet multi-label classifier (`priority = 50`).
- **Storage**: `observations` (`obs_type = 'scene' | 'object' | 'doc_type'`, `label`, `confidence`).
- **Use Case**: Auto-populated smart categories (Documents, Receipts, Screenshots, Food, Nature, Night) and instant keyword search.

### 2.5 On-Device OCR & Text Extraction
- **Model**: Text detector + recognizer (`priority = 70`), triggered preferentially on images classified as documents/screenshots/notes.
- **Storage**: `observations` (`obs_type = 'ocr_block'`, `payload_json` with bounding quad and extracted text) plus SQLite FTS5 virtual table when full-text search is enabled.

### 2.6 Events, Trips & Memories (`collections`)
- **Logic**: Spatiotemporal clustering over `media.date_taken_ms` + `media_metadata.latitude/longitude` + `observations` (`priority = 90`).
- **Storage**: `collections` (`collection_type = 'event' | 'memory'`) and `collection_items`, keeping curated collections separate from per-image labels.

### 2.7 Similar Image & Duplicate Detection
- **Logic**: Perceptual hash (`pHash`/`dHash`) + global image embedding cosine similarity over bursts.
- **Use Case**: Storage cleanup suggestions and "Best Shot" selection using `faces.quality_score` + expression + sharpness.

### 2.8 Natural-Language Semantic Search
- **Model**: Compact vision-language dual encoder (e.g., MobileCLIP image encoder `priority = 60`, text encoder on-demand in Search).
- **Storage**: Dedicated normalized `Float32` image embedding `BLOB` table tagged by `(model_id, version)` for fast native cosine scoring over 10,000+ photos.

---

## 3. Non-Negotiable Expansion Rules

1. **No Embedding Space Mixing**: Every embedding and observation row must carry `(model_id, model_version)`.
2. **UI Independence**: Gallery browsing, scrolling, and section switching must remain 100% functional from `media` and `GalleryThumbnailProvider` even with zero completed AI jobs.
3. **Strict Resource Governance**: Keep ONNX inference single-threaded (`intraOpNumThreads = 1`), pause on scroll/viewer/background, and respect `PowerManager` thermal status and `BatteryManager` thresholds.
4. **No Legacy JSON Dual-Writes**: SQLite (`gallery_intel.db`) is the single source of truth on Android.
