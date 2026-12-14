"""Spatiotemporal event & memory clustering (FUTURE_PLANS.md 2.6)."""

from dataclasses import dataclass
from typing import List


@dataclass(frozen=True)
class EventCollection:
    title: str
    collection_type: str  # 'event' | 'memory'
    start_ms: int
    end_ms: int
    media_ids: List[int]
