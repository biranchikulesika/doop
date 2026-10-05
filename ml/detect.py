"""Step 1: face detection with a pretrained model (CPU only).

Model: InsightFace "buffalo_sc" package -> SCRFD-500M detector (det_500m.onnx).
Downloaded automatically on first run into ~/.insightface/models/buffalo_sc.
No training happens anywhere in this pipeline.
"""

import argparse
from pathlib import Path

import cv2
from insightface.app import FaceAnalysis

ROOT = Path(__file__).resolve().parent.parent
DEFAULT_IMAGE = ROOT / "samples" / "sample_group.jpg"
MODEL_NAME = "buffalo_sc"


def main():
    ap = argparse.ArgumentParser(description="Detect faces in an image.")
    ap.add_argument("image", nargs="?", default=str(DEFAULT_IMAGE),
                    help="input image (default: photos/sample_group.jpg)")
    ap.add_argument("-o", "--out", default=None, help="output image path")
    ap.add_argument("-t", "--det-thresh", type=float, default=0.5,
                    help="min detection confidence (default: 0.5)")
    args = ap.parse_args()

    # ctx_id=-1 forces the CPU execution provider, so this never needs a GPU.
    app = FaceAnalysis(name=MODEL_NAME, allowed_modules=["detection"])
    app.prepare(ctx_id=-1, det_thresh=args.det_thresh)

    img = cv2.imread(args.image)
    if img is None:
        raise SystemExit(f"Could not read image: {args.image}")

    faces = app.get(img)

    print(f"image      : {args.image}  ({img.shape[1]}x{img.shape[0]})")
    print(f"detector   : {MODEL_NAME} / SCRFD-500M on CPU")
    print(f"faces found: {len(faces)}")
    for i, f in enumerate(faces, 1):
        x1, y1, x2, y2 = (int(v) for v in f.bbox)
        print(f"  face {i}: bbox=({x1}, {y1}, {x2}, {y2})  "
              f"size={x2 - x1}x{y2 - y1}  score={f.det_score:.3f}")

    for f in faces:
        x1, y1, x2, y2 = (int(v) for v in f.bbox)
        cv2.rectangle(img, (x1, y1), (x2, y2), (0, 255, 0), 2)
        cv2.putText(img, f"{f.det_score:.2f}", (x1, max(y1 - 6, 12)),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.5, (0, 255, 0), 1, cv2.LINE_AA)

    out = Path(args.out) if args.out else ROOT / "output" / f"{Path(args.image).stem}_detected.jpg"
    out.parent.mkdir(parents=True, exist_ok=True)
    cv2.imwrite(str(out), img)
    print(f"saved      : {out}")


if __name__ == "__main__":
    main()
