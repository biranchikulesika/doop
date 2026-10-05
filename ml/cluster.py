"""Step 3: group faces into people (CPU, no training).

Reads output/embeddings.csv, turns the 512-d embeddings into a cosine-distance
matrix, and merges faces whose distance is below --threshold into one group.
One group == one "person".

Threshold note: 0.65 comes from the gap in the distance histogram of the sample
photo set (sparse 0.6-0.8 band, dense above 0.8). Re-tune it for your own library.
"""

import argparse
import csv
import json
import shutil
from collections import Counter
from pathlib import Path

import numpy as np
from sklearn.cluster import AgglomerativeClustering

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_INPUT = ROOT / "output" / "embeddings.csv"


def load_rows(path):
    """Read embeddings.csv into (matrix, labels)."""
    with open(path, newline="") as fh:
        rows = list(csv.DictReader(fh))
    if not rows:
        raise SystemExit(f"No rows in {path} - run ml/embed.py first.")
    V = np.array([np.fromstring(r["embedding"], sep=" ") for r in rows])
    labels = [f"{r['image']}#{r['face_index']}" for r in rows]
    return rows, V, labels


def group_faces(V, labels, threshold):
    """Cluster embeddings by cosine distance. Returns a list of member-label lists."""
    # sklearn needs at least 2 samples; one face is trivially its own person.
    if len(V) < 2:
        return [[label] for label in labels]

    # Embeddings are L2-normalised, so the dot product is cosine similarity.
    distance = 1.0 - (V @ V.T)
    np.fill_diagonal(distance, 0.0)
    groups = AgglomerativeClustering(
        n_clusters=None,
        distance_threshold=threshold,
        metric="precomputed",
        linkage="average",
    ).fit_predict(distance)

    buckets = {}
    for i, g in enumerate(groups):
        buckets.setdefault(int(g), []).append(i)
    # Biggest group first; ties broken by name so the output is reproducible.
    return sorted(([labels[i] for i in idx] for idx in buckets.values()),
                  key=lambda members: (-len(members), min(members)))



def organize(groups, dest, photos_dir):
    """Symlink each face into output/by_person/person_NN/ so a group is one folder.

    Originals are never touched, and symlinks cost no disk space. A photo holding
    two faces from different people appears in two folders, distinguished by a
    face-index suffix.
    """
    dest = Path(dest)
    for old in dest.glob("person_*"):
        shutil.rmtree(old)
    for i, members in enumerate(groups, 1):
        folder = dest / f"person_{i:02d}"
        folder.mkdir(parents=True, exist_ok=True)
        for j, m in enumerate(members, 1):
            src = Path(photos_dir) / m.split("#")[0]
            link = folder / f"{j:02d}_{src.name}"
            if not link.exists():
                link.symlink_to(src.resolve())
    return dest


def main():
    ap = argparse.ArgumentParser(description="Cluster face embeddings into people.")
    ap.add_argument("-i", "--input", default=str(DEFAULT_INPUT))
    ap.add_argument("-o", "--out", default=str(ROOT / "output" / "groups.json"))
    ap.add_argument("-t", "--threshold", type=float, default=0.65,
                    help="max cosine distance for two faces to be the same person")
    ap.add_argument("--organize", metavar="DIR", nargs="?", const=str(ROOT / "output" / "by_person"),
                    help="also symlink faces into DIR/person_NN/ for eyeball checking")
    args = ap.parse_args()

    _, V, labels = load_rows(args.input)
    ordered = group_faces(V, labels, args.threshold)

    print(f"{len(V)} faces -> {len(ordered)} people "
          f"(threshold {args.threshold}, average linkage)\n")
    for i, members in enumerate(ordered, 1):
        photos = Counter(m.split("#")[0] for m in members)
        print(f"person {i}: {len(members)} face(s) across {len(photos)} photo(s)")
        for m in members:
            print(f"    {m}")

    singletons = sum(1 for g in ordered if len(g) == 1)
    print(f"\nsingletons (seen once, may just be a rare photo): {singletons}")

    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        "threshold": args.threshold,
        "face_count": int(len(V)),
        "people": [
            {"person_id": i,
             "faces": members,
             "photos": sorted({m.split("#")[0] for m in members})}
            for i, members in enumerate(ordered, 1)
        ],
    }
    out.write_text(json.dumps(payload, indent=2))
    print(f"saved: {out}")

    if args.organize:
        d = organize(ordered, args.organize, ROOT / "photos")
        print(f"\norganized: {d}")
        print("Open a folder and flip through it: every photo in it should be the "
              "same person. Biggest folder first is the one worth checking.")


if __name__ == "__main__":
    main()
