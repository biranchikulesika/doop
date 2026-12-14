"""On-device OCR text extraction contract (FUTURE_PLANS.md 2.5)."""

from dataclasses import dataclass


@dataclass(frozen=True)
class OcrObservation:
    media_id: int
    text: str
    model_id: str = "mlkit_ocr"
    model_version: str = "v1"
