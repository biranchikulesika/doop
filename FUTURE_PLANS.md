# Roadmap

Doop builds all media intelligence on top of a local SQLite database (`gallery_intel.db`) and a background job queue (`analysis_jobs`). Everything runs on the device.

---

## Live Today

- **Media Index**: Fast `MediaStore` sync with replacement detection and bounded thumbnail caching (`GalleryThumbnailProvider`).
- **People & Faces**: Two-scale face detection (`det_500m.onnx`), 512-D face embeddings (`w600k_mbf.onnx`), and native Kotlin clustering (`clusterFromDb`) with manual naming, merging, and splitting.
- **Expressions**: Smile and expression tagging (`expr_v1.onnx`) stored per face observation.
- **Pets & Objects**: Animal and everyday object detection (`pet_det_v1.onnx`).
- **Scenes & Documents**: Context tagging for food, nature, documents, and more (`scene_doc_v1.onnx`).
- **Text Search (OCR)**: On-device text extraction via Android ML Kit (`mlkit_ocr`).
- **Events & Duplicates**: Time-based event grouping (6-hour gaps) and perceptual `dHash` duplicate detection.
- **Thermal & Battery Care**: Single-threaded ONNX execution that pauses during scrolling, media viewing, low battery, or thermal warnings.

---

## Up Next

### 1. Outfit Recognition
Identify clothing attributes per person to help group same-day photos when faces are turned away or partly hidden.

### 2. Pet Profiles
Add dedicated pet Re-ID embeddings (`pet_reid_v1`) so you can group and name individual pets, kept strictly separate from human face embeddings.

### 3. Instant Full-Text OCR (SQLite FTS5)
Upgrade text search from substring matching to an indexed SQLite FTS5 table for instant results across thousands of screenshots and receipts.

### 4. Smart Memories & Best Shot
Combine GPS location metadata with time gaps to name trips automatically, and use face quality, sharpness, and expressions to highlight the best photo in a burst.

### 5. Natural-Language Search
Add a compact vision-language model (such as MobileCLIP) so you can search your library using everyday phrases.

---

## Design Principles

1. **Keep Models Isolated**: Every embedding and observation stores its `(model_id, model_version)` so different models never mix.
2. **Never Block the UI**: Browsing, scrolling, and opening photos must stay instant even before AI jobs finish.
3. **Stay Light on the Phone**: Run ONNX single-threaded and yield immediately to user interaction, heat, or low battery.
4. **One Source of Truth**: `gallery_intel.db` owns all Android index state.
