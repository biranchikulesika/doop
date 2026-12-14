"""Regenerate the on-device port's reference data from InsightFace.

SCRFD runs at both default detection scales (128 and 640). We record the raw
tensors at each scale plus the authoritative final detections, then compute
recognition embeddings with InsightFace's own alignment (skimage similarity
transform + cv2.warpAffine). The TypeScript port in app/src/ml is checked
against the resulting ml/golden/scrfd_golden.json.

    .venv/bin/python ml/make_golden.py
"""

import json
import pathlib
import sys
import warnings

import cv2
import numpy as np
import onnxruntime as ort
from skimage.transform import SimilarityTransform

warnings.filterwarnings("ignore", category=FutureWarning)

ROOT = pathlib.Path(__file__).resolve().parent
GOLDEN = ROOT / "golden"
SCALES = [(128, 128), (640, 640)]
DET_THRESH = 0.5
NMS_THRESH = 0.4
ARCFACE_DST = np.array(
    [
        [38.2946, 51.6963],
        [73.5318, 51.5014],
        [56.0252, 71.7366],
        [41.5493, 92.3655],
        [70.7299, 92.2041],
    ],
    dtype=np.float32,
)

INPUTS = {
    "group": ROOT.parent / "samples" / "sample_group.jpg",
    "single": ROOT.parent / "samples" / "sample_single.jpg",
}


def norm_crop(bgr: np.ndarray, kps: np.ndarray) -> np.ndarray:
    """InsightFace's ArcFaceONNX alignment, reproduced verbatim."""
    ratio = 112 / 112
    diff_x = 0
    M = SimilarityTransform()
    M.estimate(kps, ARCFACE_DST * ratio + np.array([diff_x, diff_x], dtype=np.float32))
    # skimage >= 0.26 dropped __getitem__, so read the 2x3 matrix off params.
    M = np.asarray(M.params[:2], dtype=np.float32)
    crop = cv2.warpAffine(bgr, M, (112, 112), borderValue=0.0)
    blob = (crop[:, :, ::-1] - 127.5) / 127.5
    return np.transpose(blob, (2, 0, 1)).astype(np.float32)


def main() -> None:
    det = ort.InferenceSession(
        str(GOLDEN / "det_500m.onnx"), providers=["CPUExecutionProvider"]
    )
    rec = ort.InferenceSession(
        str(GOLDEN / "w600k_mbf.onnx"), providers=["CPUExecutionProvider"]
    )
    det_in, rec_in = det.get_inputs()[0].name, rec.get_inputs()[0].name

    # The detector instance InsightFace itself builds: no static input_size, so
    # it defaults to both DEFAULT_DET_SIZES, exactly as ml/detect.py gets via
    # FaceAnalysis.prepare.
    from insightface.model_zoo import get_model

    ref = get_model(str(GOLDEN / "det_500m.onnx"), providers=["CPUExecutionProvider"])

    out = {}
    for key, path in INPUTS.items():
        bgr = cv2.imread(str(path))
        if bgr is None:
            raise SystemExit(f"could not read {path}")
        h, w = bgr.shape[:2]
        (GOLDEN / f"rgba_{key}.bin").write_bytes(
            cv2.cvtColor(bgr, cv2.COLOR_BGR2RGBA).tobytes()
        )

        per_scale = {}
        for iw, ih in SCALES:
            im_ratio = h / w
            if im_ratio > ih / iw:
                nh, nw = ih, int(ih / im_ratio)
            else:
                nw, nh = iw, int(iw * im_ratio)
            scale = float(nh) / h
            canvas = np.zeros((ih, iw, 3), dtype=np.uint8)
            canvas[:nh, :nw] = cv2.resize(bgr, (nw, nh))

            blob = (canvas[:, :, ::-1].transpose(2, 0, 1).astype(np.float32) - 127.5) / 128.0
            preds = det.run(None, {det_in: blob[None]})
            per_scale[f"{iw}x{ih}"] = {
                "scale": scale,
                "new_size": [nw, nh],
                "raw_scores": [p[0].ravel().tolist() for p in preds[0:3]],
                "raw_bbox": [p[0].ravel().tolist() for p in preds[3:6]],
                "raw_kps": [p[0].ravel().tolist() for p in preds[6:9]],
            }
            best = max(float(p.max()) for p in preds[0:3])
            print(f"{key} @ {iw}x{ih}: {nw}x{nh} scale={scale:.4f} best={best:.4f}")

        # Authoritative multi-scale result, straight from InsightFace.
        dets, kpss = ref.detect(bgr, det_thresh=DET_THRESH)
        if kpss is None or len(dets) == 0:
            raise SystemExit(f"{key}: no faces found")

        embeddings = []
        for i in range(len(dets)):
            blob = norm_crop(bgr, np.asarray(kpss[i], dtype=np.float32))
            e = rec.run(None, {rec_in: blob[None]})[0].ravel()
            embeddings.append(e / np.linalg.norm(e))

        # Reference clustering, using the same code path as ml/cluster.py.
        sys.path.insert(0, str(ROOT))
        from cluster import group_faces

        groups = group_faces(np.stack(embeddings), [f"{key}:{i}" for i in range(len(dets))], 0.65)

        out[key] = {
            "width": w,
            "height": h,
            "det_thresh": DET_THRESH,
            "nms_thresh": NMS_THRESH,
            "scales": per_scale,
            "bboxes": np.asarray(dets, dtype=np.float64).tolist(),
            "kpss": [[list(map(float, p)) for p in k] for k in kpss],
            "embeddings": [e.tolist() for e in embeddings],
            "cluster_sizes": [len(g) for g in groups],
        }
        print(f"{key}: {len(dets)} faces -> {np.round(dets[:, 4], 4).tolist()}")
        print(f"{key}: clusters {sorted([len(g) for g in groups], reverse=True)}")

    dst = GOLDEN / "scrfd_golden.json"

    # The real photo library, so the TypeScript clustering is checked against the
    # grouping the user already validated visually (16 / 4 / 1).
    csv_path = ROOT.parent / "output" / "embeddings.csv"
    if csv_path.exists():
        sys.path.insert(0, str(ROOT))
        from cluster import group_faces, load_rows

        rows, vecs, labels = load_rows(csv_path)
        real_groups = group_faces(vecs, labels, 0.65)
        out["real_library"] = {
            "threshold": 0.65,
            "embeddings": vecs.tolist(),
            "labels": labels,
            "cluster_sizes": sorted((len(g) for g in real_groups), reverse=True),
        }
        print(f"real_library: {len(rows)} faces -> clusters {out['real_library']['cluster_sizes']}")

    dst.write_text(json.dumps(out))
    print(f"wrote {dst} ({dst.stat().st_size / 1e6:.1f} MB)")


if __name__ == "__main__":
    main()