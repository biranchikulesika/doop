"""One-shot pipeline: photos in, people out.

    detect -> embed -> cluster, in a single pass.

Embeddings are cached in output/embeddings.csv and keyed by each photo's
mtime+size in output/.processed.json, so re-runs only pay for new or edited
photos. The model is not even loaded when nothing changed.

No training anywhere: SCRFD-500M + MobileFaceNet, both pretrained, CPU only.
"""

import argparse
import csv
import json
from pathlib import Path

from tasks import face_embed as embed
from core import similarity as clustering

ROOT = Path(__file__).resolve().parent.parent
CSV_PATH = ROOT / "output" / "embeddings.csv"
CACHE_PATH = ROOT / "output" / ".processed.json"


def main():
    ap = argparse.ArgumentParser(description="Group a folder of photos into people.")
    ap.add_argument("paths", nargs="*", default=[str(ROOT / "photos")],
                    help="image files or folders (default: photos/)")
    ap.add_argument("-t", "--threshold", type=float, default=0.65,
                    help="max cosine distance for two faces to be the same person")
    ap.add_argument("-d", "--det-thresh", type=float, default=0.5)
    ap.add_argument("--organize", metavar="DIR", nargs="?",
                    const=str(ROOT / "output" / "by_person"),
                    help="also symlink faces into DIR/person_NN/ for eyeball checking")
    ap.add_argument("--rebuild", action="store_true", help="ignore the cache")
    ap.add_argument("--keep-duplicates", action="store_true",
                    help="also embed byte-identical copies of the same photo")
    args = ap.parse_args()

    files = embed.gather_images(args.paths, dedup=not args.keep_duplicates)

    if not files:
        raise SystemExit(f"No images found in: {args.paths}")

    # Anything whose mtime+size moved gets re-embedded, everything else is reused.
    stamps = {p.name: [round(p.stat().st_mtime), p.stat().st_size] for p in files}
    cache = {} if args.rebuild else (
        json.loads(CACHE_PATH.read_text()) if CACHE_PATH.exists() else {})
    stale = [p for p in files if cache.get(p.name) != stamps[p.name]]

    prev = []
    if CSV_PATH.exists():
        with CSV_PATH.open(newline="") as fh:
            prev = list(csv.DictReader(fh))
    # Photos deleted since the last run must also drop their faces, so a pure
    # deletion still has to rewrite the CSV even though nothing needs embedding.
    dropped = {r["image"] for r in prev} - set(stamps)
    stale_names = {p.name for p in stale}
    print(f"{len(files)} photo(s): {len(files) - len(stale)} cached, "
          f"{len(stale)} to process, {len(dropped)} removed")

    if stale or dropped:
        rows = [r for r in prev
                if r["image"] in stamps and r["image"] not in stale_names]

        if stale:
            fresh = embed.embed_files(embed.load_app(args.det_thresh), stale)
            rows += fresh
            print(f"{len(fresh)} new face(s) embedded")
        rows.sort(key=lambda r: (r["image"], int(r["face_index"])))
        if not rows:
            raise SystemExit("No faces found in any photo - nothing to cluster.")
        embed.write_rows(rows, CSV_PATH)
        CACHE_PATH.write_text(json.dumps(stamps, indent=2))
        print(f"wrote {len(rows)} face(s) -> {CSV_PATH}")
    else:
        print("nothing changed, skipping inference")


    _, V, labels = clustering.load_rows(CSV_PATH)
    ordered = clustering.group_faces(V, labels, args.threshold)

    print(f"\n{len(V)} face(s) -> {len(ordered)} person/people "
          f"(threshold {args.threshold})")
    for i, members in enumerate(ordered, 1):
        photos = {m.split("#")[0] for m in members}
        print(f"  person {i}: {len(members)} face(s) across {len(photos)} photo(s)")

    out = ROOT / "output" / "groups.json"
    out.write_text(json.dumps({
        "threshold": args.threshold,
        "face_count": int(len(V)),
        "people": [{"person_id": i, "faces": members, "photos": sorted(photos)}
                   for i, (members, photos) in enumerate(
                       ((m, {x.split("#")[0] for x in m}) for m in ordered), 1)],
    }, indent=2))
    print(f"saved: {out}")

    if args.organize:
        print(f"organized: {clustering.organize(ordered, args.organize, ROOT / 'photos')}")


if __name__ == "__main__":
    main()
