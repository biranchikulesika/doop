"""Vision-language semantic search contract (FUTURE_PLANS.md 2.8)."""

from dataclasses import dataclass
from typing import List


@dataclass(frozen=True)
class SemanticEmbedding:
    media_id: int
    embedding: List[float]
    model_id: str = "mobileclip_v1"
    model_version: str = "v1"
