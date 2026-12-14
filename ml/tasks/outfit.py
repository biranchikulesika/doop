"""Clothing & outfit attribute extraction (FUTURE_PLANS.md 2.2)."""

from dataclasses import dataclass
from typing import Dict


@dataclass(frozen=True)
class OutfitObservation:
    face_id: int
    attributes: Dict[str, str]
    confidence: float
    model_id: str = "outfit_v1"
    model_version: str = "v1"
