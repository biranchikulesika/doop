# Doop: Face-gallery ML Pipeline

Pretrained models only, nothing is trained. All stages run on CPU via ONNX Runtime
(`ctx_id=-1`, no CUDA required).

## Run everything (this is the normal way)

```bash
PYTHONPATH=ml python ml/pipelines/face_pipeline.py                    # photos/ -> output/groups.json
PYTHONPATH=ml python ml/pipelines/face_pipeline.py --organize         # ...and symlink groups for eyeballing
PYTHONPATH=ml python ml/pipelines/face_pipeline.py -t 0.55            # stricter merging
PYTHONPATH=ml python ml/pipelines/face_pipeline.py some/other/folder  # a different folder
PYTHONPATH=ml python ml/pipelines/face_pipeline.py --rebuild          # ignore the cache, redo all inference
```

Detects, embeds and clusters in one pass. Embeddings are cached in
`output/embeddings.csv`, keyed by each photo's mtime+size in `output/.processed.json`,
so re-runs only pay for new or edited photos — a no-change re-run drops from ~5 s to
~1 s and never loads the model. Deleting a photo drops its faces on the next run.

**Duplicate photos are skipped automatically.** Apps like WhatsApp re-encode on every
share, so one photo lands on disk several times and no byte hash can tell them apart.
Files are compared by 64-bit dHash instead, and anything within Hamming distance 4 of
an already-kept photo is dropped. `--keep-duplicates` turns this off. The skipped files
are reported, never deleted.

Individual stages are still runnable on their own:

```bash
PYTHONPATH=ml python ml/tasks/face_detect.py   # step 1, annotated images
PYTHONPATH=ml python ml/tasks/face_embed.py    # step 2, embeddings.csv
PYTHONPATH=ml python ml/core/similarity.py     # step 3, groups.json
PYTHONPATH=ml python ml/tests/test_cache.py    # checks the incremental cache
```

Shared model package, **InsightFace `buffalo_sc`**:

| File in the package | Model | Used by |
|---|---|---|
| `det_500m.onnx` | SCRFD-500M detector | detect, embed, pipeline |
| `w600k_mbf.onnx` | MobileFaceNet recognition, 512-d | embed, pipeline |

(Minor version note: insightface 2.1's `buffalo_sc` ships `_500m`/`_mbf` weights,
not the older `det_10g`/`w600k_r50`. Check `~/.insightface/models/buffalo_sc/` for
what you actually have.)

## Step 1 — detection

```bash
PYTHONPATH=ml python ml/tasks/face_detect.py                          # defaults to photos/sample_group.jpg
PYTHONPATH=ml python ml/tasks/face_detect.py photos/my_photo.jpg      # any image you supply
PYTHONPATH=ml python ml/tasks/face_detect.py photos/my_photo.jpg -o output/mine.jpg
PYTHONPATH=ml python ml/tasks/face_detect.py photos/my_photo.jpg -t 0.6   # stricter confidence threshold
```

Output goes to `output/<input-name>_detected.jpg` unless you pass `-o`.

## Step 2 — embeddings

```bash
PYTHONPATH=ml python ml/tasks/face_embed.py                                  # every image in photos/
PYTHONPATH=ml python ml/tasks/face_embed.py photos/my_photo.jpg              # one file
PYTHONPATH=ml python ml/tasks/face_embed.py photos/other_folder -o output/x.csv
```

Writes `output/embeddings.csv`, one row per detected face:

```
image, face_index, x1, y1, x2, y2, det_score, embedding
sample_group.jpg, 0, 745, 342, 847, 480, 0.8787, "0.012 -0.033 ... (512 floats)"
```

`embedding` is a space-separated string of 512 L2-normalised floats. Load it back:

```python
import csv, numpy as np
rows = list(csv.DictReader(open("output/embeddings.csv")))
V = np.array([np.fromstring(r["embedding"], sep=" ") for r in rows])   # (n_faces, 512)
```

The script also prints the closest face pairs by **cosine distance** (`1 - cos`,
lower = more similar) so you can check the embedding space is sane before any
clustering. `face_index` is 0-based in the CSV, 1-based in `detect.py`'s printout.

## Step 3 — clustering (faces → people)

```bash
python ml/cluster.py                 # reads output/embeddings.csv
python ml/cluster.py -t 0.6          # stricter: fewer merges
python ml/cluster.py -o output/g.json
```

Turns the 512-d embeddings into a cosine-distance matrix and runs
`AgglomerativeClustering(metric="precomputed", linkage="average", n_clusters=None)`.
Two faces join the same person when their cosine distance is below `--threshold`.

**Default threshold is 0.65, tuned from this photo set's distance histogram** (sparse
0.6–0.8 band, dense above 0.8) — not the 0.4–0.5 you'd find in generic ArcFace advice.
Re-tune it when your library changes; `-t` is the only knob.

Prints the groups and writes `output/groups.json`:

```json
{"threshold": 0.65, "face_count": 30,
 "people": [{"person_id": 1, "faces": ["a.jpg#0"], "photos": ["a.jpg"]}]}
```

### Checking the result by eye

```bash
python ml/cluster.py --organize
```

Creates `output/by_person/person_NN/`, one folder per person, each holding that
person's photos as **symlinks** numbered `01_`, `02_`, … so alphabetical order is
stable. Open a folder and flip through it — every photo in it should be the same
person. Re-running rebuilds the folders from scratch.

Your files in `photos/` are never renamed, moved or copied; the links resolve to
them in place and cost no disk space. A photo containing two faces that landed in
different groups appears in both folders.

## Where to put your own test images

Drop any `.jpg` / `.png` into **`photos/`** and pass the filename as above:

```
photos/          your photos - the pipeline reads this by default
└── your_photo.jpg

samples/         InsightFace's own bundled test images, kept OUT of photos/
├── sample_group.jpg      # 6 faces
└── sample_single.jpg     # 1 face
```

The two `samples/` files were copied out of the installed `insightface` package
(its `data/images/` folder) - no dataset was downloaded. They live outside
`photos/` on purpose: they are strangers, so running them would add 7 bogus
single-person groups. `python ml/detect.py` with no argument uses
`samples/sample_group.jpg` as its demo.

## First run downloads the model

The weights are fetched once (~16 MB) into `~/.insightface/models/buffalo_sc`
and reused after that. No other download happens.

## Output format from `detect.py`

```
image      : photos/sample_group.jpg  (1280x886)
detector   : buffalo_sc / SCRFD-500M on CPU
faces found: 6
  face 1: bbox=(745, 342, 847, 480)  size=102x138  score=0.879
  ...
saved      : output/sample_group_detected.jpg
```

`bbox` is `(x1, y1, x2, y2)` in pixels, origin at the image's top-left corner.
`score` is the detector's confidence (threshold `-t`, default 0.5).

## Notes

- `detect.py` passes `allowed_modules=["detection"]`, so it loads only the detector.
  `embed.py` omits that filter and also loads the recognition model.
- CPU inference on a 1280x886 image takes well under a second. If you ever need
  more accuracy on very small faces, switch to `buffalo_l` — same code, bigger
  download, slower on CPU.
- You will see a `FutureWarning` about `estimate` being deprecated. It comes from
  inside insightface's `face_align.py`, not from this code, and is harmless.
