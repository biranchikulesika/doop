"""Step 2: face embeddings with a pretrained recognition model (CPU only).

Model: InsightFace "buffalo_sc" package -> w600k_mbf.onnx (MobileFaceNet, 512-d).
Detection and recognition share one already-downloaded package. No training.

Writes one CSV row per detected face, and prints cosine distances so you can
sanity-check the embedding space before any clustering exists.
"""

import argparse
import csv
from pathlib import Path

import cv2
import numpy as np
from insightface.app import FaceAnalysis

ROOT = Path(__file__).resolve().parent.parent
MODEL_NAME = "buffalo_sc"
IMAGE_GLOBS = ("*.jpg", "*.jpeg", "*.png", "*.JPG", "*.PNG")


def cosine_distance(a, b):
    """1 - cosine similarity. Both inputs are already L2-normalised."""
    return 1.0 - float(np.dot(a, b))


PERCEPTUAL_DUP_DISTANCE = 4


def perceptual_hash(path):
    """64-bit dHash: robust to re-encoding, unlike a byte hash.

    Returns None for unreadable files so they are left for embed_files to report.
    """
    img = cv2.imread(str(path))
    if img is None:
        return None
    grey = cv2.cvtColor(cv2.resize(img, (9, 8), interpolation=cv2.INTER_AREA),
                        cv2.COLOR_BGR2GRAY)
    return (grey[:, 1:] > grey[:, :-1]).flatten()


def hamming(a, b):
    return int(np.count_nonzero(a != b))


def gather_images(paths, dedup=True, verbose=True):
    """Collect image files, dropping perceptually identical ones.

    WhatsApp and similar apps re-encode on every share, so the same photo ends up
    as several files that no byte hash can match. Comparing 64-bit dHashes catches
    those. Near-identical photos would cluster together anyway, so a false positive
    here costs only a skipped duplicate face.

    ponytail: compares every new file against every kept one, O(n^2) in the photo
    count. Fine into the tens of thousands; swap in an LSH bucket if it ever hurts.
    """
    files = []
    for p in paths:
        p = Path(p)
        if p.is_dir():
            files += [f for g in IMAGE_GLOBS for f in sorted(p.glob(g))]
        elif p.is_file():
            files.append(p)
    if not dedup:
        return files

    kept, hashes, dropped = [], [], []
    for f in files:
        h = perceptual_hash(f)
        match = next((k for k, kh in zip(kept, hashes)
                      if h is not None and kh is not None
                      and hamming(h, kh) <= PERCEPTUAL_DUP_DISTANCE), None)
        if match:
            dropped.append((f.name, match.name))
            continue
        kept.append(f)
        hashes.append(h)
    if verbose and dropped:
        print(f"dedup: skipped {len(dropped)} duplicate photo(s)")
        for dup, orig in dropped:
            print(f"  {dup}  ==  {orig}")
    return kept



def main():
    ap = argparse.ArgumentParser(description="Extract face embeddings from photos.")
    ap.add_argument("paths", nargs="*", default=[str(ROOT / "photos")],
                    help="image files or folders (default: photos/)")
    ap.add_argument("-o", "--out", default=str(ROOT / "output" / "embeddings.csv"))
    ap.add_argument("-t", "--det-thresh", type=float, default=0.5)
    args = ap.parse_args()

def load_app(det_thresh=0.5):
    """ctx_id=-1 -> CPU. No allowed_modules filter: we need the recognition model."""
    app = FaceAnalysis(name=MODEL_NAME)
    app.prepare(ctx_id=-1, det_thresh=det_thresh)
    return app


def embed_files(app, files, verbose=True):
    """Run detection + recognition over files, returning embedding rows."""
    rows = []
    for path in files:
        img = cv2.imread(str(path))
        if img is None:
            if verbose:
                print(f"  skipped (unreadable): {path}")
            continue
        faces = app.get(img)
        if verbose:
            print(f"{path.name}: {len(faces)} face(s)")
        for i, f in enumerate(faces):
            x1, y1, x2, y2 = (int(v) for v in f.bbox)
            rows.append({
                "image": path.name,
                "face_index": i,
                "x1": x1, "y1": y1, "x2": x2, "y2": y2,
                "det_score": round(float(f.det_score), 4),
                "embedding": " ".join(f"{v:.6f}" for v in f.normed_embedding),
            })
    return rows


FIELDS = ["image", "face_index", "x1", "y1", "x2", "y2", "det_score", "embedding"]


def write_rows(rows, out):
    out = Path(out)
    out.parent.mkdir(parents=True, exist_ok=True)
    with out.open("w", newline="") as fh:
        w = csv.DictWriter(fh, fieldnames=FIELDS)
        w.writeheader()
        w.writerows(rows)
    return out



def report(rows):
    """Print the sanity report: dimension, norm and pairwise distance spread."""
    vecs = [(r["image"], r["face_index"], np.fromstring(r["embedding"], sep=" ")) for r in rows]
    print(f"dimension: {vecs[0][2].shape[0]}  norm: {np.linalg.norm(vecs[0][2]):.4f} (1.0 = normalised)")

    # Different people should sit far apart; a broken embedding collapses to ~0.
    pairs = [(cosine_distance(a[2], b[2]), a, b)
             for i, a in enumerate(vecs) for b in vecs[i + 1:]]
    if not pairs:
        return
    pairs.sort(key=lambda p: p[0])
    print("\nclosest pairs (cosine distance, lower = more similar):")
    for d, a, b in pairs[:10]:
        print(f"  {d:.3f}  {a[0]}#{a[1]}  <->  {b[0]}#{b[1]}")
    near = sum(1 for p in pairs if p[0] < 0.2) / len(pairs)
    print(f"\ndistance range: {pairs[0][0]:.3f} .. {pairs[-1][0]:.3f}")
    # A few near-zero pairs are just the same photo saved twice, which is fine.
    # Real collapse means MOST pairs are near zero. Judge the bulk, not the min.
    if near > 0.5:
        print(f"WARNING: {near:.0%} of pairs are near-identical (<0.2) - the embedding "
              "space is degenerate. Do not cluster yet.")
    else:
        print(f"OK: {near:.0%} of pairs are near-duplicates (<0.2), embedding space "
              "looks discriminative.")


def main():
    ap = argparse.ArgumentParser(description="Extract face embeddings from photos.")
    ap.add_argument("paths", nargs="*", default=[str(ROOT / "photos")],
                    help="image files or folders (default: photos/)")
    ap.add_argument("-o", "--out", default=str(ROOT / "output" / "embeddings.csv"))
    ap.add_argument("-t", "--det-thresh", type=float, default=0.5)
    ap.add_argument("--keep-duplicates", action="store_true",
                    help="also embed byte-identical copies of the same photo")
    args = ap.parse_args()

    files = gather_images(args.paths, dedup=not args.keep_duplicates)

    if not files:
        raise SystemExit(f"No images found in: {args.paths}")

    rows = embed_files(load_app(args.det_thresh), files)
    print(f"\n{len(rows)} face embeddings -> {write_rows(rows, args.out)}")
    report(rows)


if __name__ == "__main__":
    main()

