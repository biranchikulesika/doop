"""Scene, object & document classification (FUTURE_PLANS.md 2.4)."""

from dataclasses import dataclass

SCENE_CATEGORIES = ("Documents", "Receipts", "Screenshots", "Food", "Nature", "Night")


@dataclass(frozen=True)
class SceneObservation:
    media_id: int
    obs_type: str  # 'scene' | 'object' | 'doc_type'
    label: str
    confidence: float
    model_id: str = "scene_doc_v1"
    model_version: str = "v1"
