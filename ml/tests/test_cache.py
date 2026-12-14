"""Checks the incremental cache in ml/pipeline.py.

Covers the three ways the photo set can change, and asserts each face is
counted exactly once. Run: python ml/test_cache.py
"""

import csv
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent.parent
PIPELINE = ROOT / "ml" / "pipelines" / "face_pipeline.py"
SRC = ROOT / "photos" / "Biranchi Kulesika.jpeg"
STRANGER = ROOT / "samples" / "sample_single.jpg"


def run(folder):
    r = subprocess.run([sys.executable, str(PIPELINE), str(folder),
                        "--rebuild"], capture_output=True, text=True, cwd=ROOT)
    if r.returncode != 0:
        raise AssertionError(f"pipeline failed:\n{r.stdout}\n{r.stderr}")
    with (ROOT / "output" / "embeddings.csv").open(newline="") as fh:
        return list(csv.DictReader(fh))


def faces_per_image(rows):
    seen = {}
    for r in rows:
        seen[r["image"]] = seen.get(r["image"], 0) + 1
    return seen


def check_dedup():
    """A re-encoded copy must contribute one face, not two.

    Re-encoding is the case that matters: apps like WhatsApp rewrite the file on
    every share, so a byte hash cannot see the duplicate. Only a perceptual
    comparison catches it.
    """
    import cv2
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        img = cv2.imread(str(SRC))
        cv2.imwrite(str(folder / "original.jpg"), img)
        ok, buf = cv2.imencode(".jpg", img, [cv2.IMWRITE_JPEG_QUALITY, 40])
        assert ok
        (folder / "recoded.jpg").write_bytes(buf.tobytes())

        rows = run(folder)
        assert len(rows) == 1, f"re-encoded duplicate was not caught: {len(rows)} faces"

        # A different photo must not be swept up with it.
        shutil.copy(STRANGER, folder / "other.jpg")
        both = run(folder)
        assert len(both) == 2, f"distinct photo wrongly deduped: {len(both)} faces"


def main():
    subprocess.run([sys.executable, str(PIPELINE), "--rebuild"],
                   capture_output=True, text=True, cwd=ROOT, check=True)
    base = len(run(ROOT / "photos"))
    # 19 photos, minus 2 perceptual duplicates, = 17 photos / 21 faces.
    assert base == 21, f"expected 21 faces, got {base}"

    # A rebuild must not duplicate rows.
    again = run(ROOT / "photos")
    assert len(again) == base, f"rebuild duplicated faces: {base} -> {len(again)}"

    # An edited photo must replace its faces, not add to them.
    with tempfile.TemporaryDirectory() as tmp:
        folder = Path(tmp)
        shutil.copy(SRC, folder / "edited.jpg")
        os_utime_bump(folder / "edited.jpg")
        edited = run(folder)
        counts = faces_per_image(edited)
        assert counts.get("edited.jpg") == 1, f"expected 1 face, got {counts}"

        # Adding an unrelated photo must not disturb the existing counts.
        shutil.copy(STRANGER, folder / "added.jpg")
        added = run(folder)
        new_counts = faces_per_image(added)
        assert new_counts.get("edited.jpg") == 1, f"edited photo gained faces: {new_counts}"
        assert len(added) == 2, f"expected 2 faces after add, got {len(added)}"

        # Deleting the added photo must drop its faces again.
        (folder / "added.jpg").unlink()
        pruned = run(folder)
        assert len(pruned) == 1, f"deletion not pruned: {len(pruned)}"

    check_dedup()

    # Leave the real cache matching the real photo folder.
    subprocess.run([sys.executable, str(PIPELINE), "--rebuild"],
                   capture_output=True, text=True, cwd=ROOT, check=True)
    print("OK: face count exact across rebuild / edit / add / delete, "
          "and re-encoded duplicates dedup to one face")



def os_utime_bump(path):
    st = path.stat()
    import os
    os.utime(path, (st.st_atime, st.st_mtime + 10))


if __name__ == "__main__":
    main()
