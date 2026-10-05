# Progress

## Completed

- **Step 1 — Face detection (verified working).** `ml/detect.py` loads the
  pretrained SCRFD-500M detector (`det_500m.onnx`) on CPU, prints face count,
  each bbox `(x1, y1, x2, y2)` and confidence, and saves an annotated copy.
  - User visually confirmed boxes land on the faces (6/6 on the group image).
  - Missing-file input fails with a clear message instead of a traceback.

- **Step 2 — Face embeddings (working, partially validated).** `ml/embed.py` loads
  the pretrained recognition model (`w600k_mbf.onnx`, MobileFaceNet, 512-d) and
  writes `output/embeddings.csv`, one row per face.
  - 7 faces across 2 images → 7 × 512 matrix, all norms exactly 1.0.
  - CSV round-trips through `np.fromstring` correctly.
  - Pairwise cosine distance 0.772 .. 1.038; no pair above 0.999 similarity, so
    the embeddings are not collapsed.
  - **Same-person check passed** without needing new photos: re-detected face #0
    from degraded copies of its own photo (blur, brightness, JPEG q35, 70% scale)
    and matched it back at cosine distance **0.021–0.077**, while the nearest
    different person sat at 0.811–0.863. Margin ≈ 0.78–0.83, so the space is
    stable and discriminative.
  - Caveat: that test reuses one photo, so pixels barely change. Real same-person
    matches across *different* photos will score higher (expect ≈0.2–0.5). The
    clustering threshold must still be tuned on real user photos.

- **Validated on 18 real user photos.** 30 faces across 20 images, full run in 4 s
  on CPU. Every detection is healthy (scores 0.70–0.91, crops 260×320 to
  1030×1300, no bad or tiny faces).
  - 435 pair distances: 43 pairs <0.3, 96 in 0.3–0.6, only 16 in 0.6–0.8, then a
    dense wall of 227 pairs at 0.8–1.0. The sparse 0.6–0.8 band is the natural
    split point, so `distance_threshold` should land around **0.6–0.7**, not the
    textbook 0.4–0.5.
  - The three near-zero pairs (0.004–0.020) are the same WhatsApp photo saved
    three times, verified by content not by hash. Fixed the `embed.py` sanity
    check, which was warning on the minimum pair distance and therefore
    misfired on legitimate duplicate images; it now judges the bulk of the
    distribution.

- **Step 3 — Clustering (working, threshold validated).** `ml/cluster.py` builds a
  cosine-distance matrix and runs `AgglomerativeClustering(metric="precomputed",
  linkage="average", distance_threshold=0.65)`. Writes `output/groups.json`, and
  `--organize` symlinks each group into `output/by_person/person_NN/` for eyeballing.
  - 30 faces → 10 people: 16 / 4 / 3 faces, plus 7 singletons.
  - **User verified every group by eye: all correct.** So 0.65 is confirmed on
    this library, and the 16-face "person 1" spread of 0.054–0.550 (mean 0.342) is
    genuinely one person under varied lighting, not two merged people. The group
    was also stable from threshold 0.45 to 0.80, so this was never chaining.
  - The 7 singletons are the 6 strangers + Tom Hanks from the sample images,
    correctly *not* merged with real people — the threshold does not over-merge.
  - Two photos containing two different people each were split correctly across
    `person_01` and `person_02`.
  - `ward` linkage is unusable here: it requires Euclidean, not `precomputed`.

Full pipeline runs clean on CPU: 20 images in ~4 s.

## Completed (stage 4)

- **One-shot entry point.** `ml/pipeline.py` = detect → embed → cluster in a single
  pass. `--organize`, `-t`, `-d`, `--rebuild` flags; the three stage scripts remain
  usable standalone and their logic was extracted into functions that `pipeline.py`
  imports, so there is one copy of the detection/embedding/clustering code.
- **Incremental re-runs.** Embeddings cached in `output/embeddings.csv`, keyed by
  each photo's mtime+size in `output/.processed.json`. A no-change re-run went from
  5.08 s to 1.05 s and never loads the model. New/edited photos are embedded,
  deleted photos have their faces pruned.
- **Sample images moved** from `photos/` to `samples/`, so the 7 strangers no longer
  appear as singleton groups. Library is now 19 photos → 23 faces → 3 people.
- **Three bugs found by testing the cache, all fixed:**
  1. Deleting a photo did not prune its faces — pruning was nested inside the
     "needs embedding" branch, so a pure deletion never rewrote the CSV.
  2. Edited photos double-counted faces: `r["image"] != stale_names` compared a
     string to a set (always true) instead of `not in stale_names`. `--rebuild`
     reported 32/8/6 instead of 16/4/3.
  3. A single face crashed `AgglomerativeClustering` (sklearn needs ≥2 samples).
     Realistic on mobile when someone adds their first photo; one face is now
     trivially its own person.
- `ml/test_cache.py` asserts the face count stays exact across rebuild, edit, add
  and delete. All green.
- **Duplicate photos skipped.** One photo saved three times now contributes one face.
  - First attempt used SHA-256 over the file bytes and **did not fire**: the three
    WhatsApp copies turned out to be *re-encodes* (94980 / 134419 / 143432 bytes,
    mean pixel difference 0.5–2.0 of 255), so no byte hash can match them.
  - Replaced with a 64-bit dHash perceptual comparison (cv2, 9×8 grayscale, no new
    dependency). The three copies score Hamming distance **0** from each other, and
    the closest genuinely-different pair in the library scores **8** — so the
    threshold of 4 sits in an empty gap. Audited: **0** of the 136 kept-pair
    distances fall at or below 4, so no false positives on this library.
  - A dropped duplicate would cluster with its twin anyway, so a false positive
    costs only a skipped face, never a wrong grouping.
  - `--keep-duplicates` on both `pipeline.py` and `embed.py` restores the old
    behaviour (23 faces) if you ever want it.
  - Cost is O(n²) dHash comparisons over the photo count, which is nothing at this
    scale; an LSH bucket is the upgrade if a library ever gets huge.
- Library is now **19 photos → 17 after dedup → 21 faces → 3 people** (16 / 4 / 1).



## Current architecture

```
Photos (photos/*.jpg)
   ↓  cv2.imread
Face Detection   — SCRFD-500M (det_500m.onnx), ONNX Runtime, CPU (ctx_id=-1)
   ↓  list[Face]: .bbox, .kps (5 landmarks), .det_score
Face Embedding   — MobileFaceNet (w600k_mbf.onnx), 512-d, L2-normalised
   ↓  output/embeddings.csv (one row per face) + output/.processed.json cache
Clustering       — AgglomerativeClustering, precomputed cosine distance,
                    average linkage, distance_threshold=0.65
   ↓  output/groups.json  (one "person" per cluster, with its photo paths)
```

`ml/pipeline.py` runs all three in one pass and is the normal entry point. The
three stage scripts stay runnable on their own; their logic now lives in reusable
functions that `pipeline.py` imports rather than being duplicated.

No model training at any point. Detection and recognition come from one shared
download (InsightFace `buffalo_sc`, ~16 MB into `~/.insightface/models/`).

- `detect.py` uses `allowed_modules=["detection"]`; embed/pipeline omit it to also
  load recognition. Same package, no second download.
- Similarity is cosine distance `1 - dot(a, b)`, valid directly on the normalised
  vectors. `ward` linkage is unusable here — it needs Euclidean, not `precomputed`.
- `samples/` holds InsightFace's own test images, deliberately outside `photos/`
  so the 7 strangers never enter the real library.

## How to run

```bash
python ml/pipeline.py                     # photos/ -> output/groups.json
python ml/pipeline.py --organize          # symlink groups into output/by_person/
python ml/pipeline.py -t 0.55             # stricter merge
python ml/pipeline.py other/folder --rebuild

python ml/detect.py                       # samples/sample_group.jpg
python ml/embed.py                        # photos/ -> embeddings.csv
python ml/cluster.py                      # embeddings.csv -> groups.json
python ml/test_cache.py                   # checks the incremental cache
```

See `README.md` for details and file formats.

## Next step

1. Run the app on a real device. The inference port is verified against
   InsightFace (`cd app && npm run test:port`), and the APK builds, but nothing
   has run on hardware yet. Expect the first pass over a large gallery to be
   slow and to want a progress indicator that survives backgrounding.
2. Android only. The iOS side needs the gallery module rewritten in Swift/ObjC.
3. Known limits, if they ever bite: dHash dedup is O(n²) and tuned for
   re-encoded duplicates, not for crops or edits of the same shot. The 0.65
   clustering threshold has only been validated against one library of 3 people.
   In the app, a person is anchored to its single largest face, so re-indexing
   that photo can move the anchor and drop the name.

## On-device app (`app/`)

React Native + ONNX Runtime, no server. Gallery comes from a small Kotlin module
(`GalleryModule.kt`) that queries MediaStore and hands JS raw RGBA, because React
Native cannot decode images itself.

The ML core is a direct port of the Python pipeline, kept free of React Native
imports so it runs under Node:

- `app/src/ml/scrfd.ts` — resize/pad, anchors, distance decode, NMS
- `app/src/ml/recognize.ts` — ArcFace similarity alignment
- `app/src/ml/cluster.ts` — average-linkage clustering
- `app/src/index/galleryIndex.ts` — incremental index, people, name persistence

`ml/make_golden.py` regenerates `ml/golden/scrfd_golden.json` from InsightFace
(both detection scales, plus the real library's clustering), and
`app/npm run test:port` checks the port against it. Current agreement: boxes and
keypoints within ~0.1 px, embeddings cosine 0.995+, clustering reproduces the
validated 16/4/1 split.

Three bugs worth remembering, because the golden data is what caught them:

1. The similarity transform divided by `sxx² + sxy²` instead of `Σ|s|²`, giving a
   scale ~2600× too small.
2. The resize sampled at `nh/height` instead of its inverse, so downscaled
   images were read from a 4× too-small region and the detector saw garbage.
3. SCRFD here is **not** fixed-size. InsightFace runs 128×128 and 640×640 and
   stacks the candidates before one global NMS; the single-face sample is found
   only by the 128 pass. A fixed-640 port silently misses small faces.

## Consumer UI & On-Device Validation (Samsung One UI)

- **Samsung Gallery Design Language**:
  - Pure AMOLED black theme (`#000000`) with Samsung One UI bottom navigation bar (*Pictures*, *People*, *Albums*, *Menu*).
  - Clean vector SVG iconography (`Icons.tsx`), strictly zero emojis.
  - Eliminated all artificial filter pills, technical debug badges, model jargon, and raw photo count numbers.
  - Pixel-perfect Android notch/status bar inset alignment (`StatusBar.currentHeight`).

- **Real-Time On-Device Indexing**:
  - Automatic silent background indexing with immediate file persistence (`face_index.json`).
  - Pictures and Camera albums stream photos instantly from MediaStore on launch.
  - Real-time incremental face thumbnail caching (`thumbsRef`) ensuring face avatars populate cleanly as faces are grouped.
  - Live verified on connected Samsung Galaxy device (`SM-A266B`): SCRFD + MobileFaceNet ONNX runtime running locally on device hardware.


