"""Facial expression classification on 112x112 aligned face crops (FUTURE_PLANS.md 2.1)."""

from dataclasses import dataclass

EXPRESSION_LABELS = ("smile", "laugh", "neutral", "surprise", "sad")


@dataclass(frozen=True)
class ExpressionObservation:
    face_id: int
    label: str
    confidence: float
    model_id: str = "expr_v1"
    model_version: str = "v1"
