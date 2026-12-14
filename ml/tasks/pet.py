"""Animal & Pet detection and Re-ID reference task (FUTURE_PLANS.md 2.3).

Pet embeddings are strictly isolated from human face embeddings (`w600k_mbf`)
by `(model_id, model_version)` in `core/registry.py`.
"""

from dataclasses import dataclass
from typing import List, Tuple


@dataclass(frozen=True)
class PetDetection:
    bbox: Tuple[int, int, int, int]
    species: str  # e.g. 'dog', 'cat'
    score: float


@dataclass(frozen=True)
class PetObservation:
    detection: PetDetection
    embedding: List[float]
    model_id: str = "pet_reid_v1"
    model_version: str = "v1"
