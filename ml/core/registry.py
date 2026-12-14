"""Model registry for local-first media intelligence.

Enforces (model_id, version) isolation so embedding spaces are never mixed.
"""

from dataclasses import dataclass
from typing import Optional


@dataclass(frozen=True)
class ModelSpec:
    model_id: str
    version: str
    task: str
    embedding_dim: Optional[int] = None
    depends_on_task: Optional[str] = None
    priority: int = 50


MODEL_REGISTRY: dict[str, ModelSpec] = {
    "det_500m@v1": ModelSpec(
        model_id="det_500m",
        version="v1",
        task="face_detect",
        priority=10,
    ),
    "w600k_mbf@v1": ModelSpec(
        model_id="w600k_mbf",
        version="v1",
        task="face_embed",
        embedding_dim=512,
        depends_on_task="face_detect",
        priority=20,
    ),
    "pet_det_v1@v1": ModelSpec(
        model_id="pet_det_v1",
        version="v1",
        task="pet_detect",
        priority=30,
    ),
    "pet_reid_v1@v1": ModelSpec(
        model_id="pet_reid_v1",
        version="v1",
        task="pet_embed",
        embedding_dim=256,
        depends_on_task="pet_detect",
        priority=40,
    ),
    "expr_v1@v1": ModelSpec(
        model_id="expr_v1",
        version="v1",
        task="expression",
        depends_on_task="face_detect",
        priority=45,
    ),
    "outfit_v1@v1": ModelSpec(
        model_id="outfit_v1",
        version="v1",
        task="outfit",
        depends_on_task="face_detect",
        priority=50,
    ),
    "scene_doc_v1@v1": ModelSpec(
        model_id="scene_doc_v1",
        version="v1",
        task="scene_doc",
        priority=50,
    ),
    "mobileclip_v1@v1": ModelSpec(
        model_id="mobileclip_v1",
        version="v1",
        task="semantic_embed",
        embedding_dim=512,
        priority=60,
    ),
    "mlkit_ocr@v1": ModelSpec(
        model_id="mlkit_ocr",
        version="v1",
        task="ocr_block",
        priority=70,
    ),
}
