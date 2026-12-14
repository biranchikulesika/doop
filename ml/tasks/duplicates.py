"""Perceptual dHash & duplicate detection (FUTURE_PLANS.md 2.7)."""

from dataclasses import dataclass
from typing import List


@dataclass(frozen=True)
class DuplicateGroup:
    dhash: str
    media_ids: List[int]
