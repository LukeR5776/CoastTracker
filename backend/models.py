"""Pydantic models shared by the API and storage layers."""
from __future__ import annotations

from datetime import datetime
from enum import Enum

from pydantic import BaseModel, Field


class IssueType(str, Enum):
    bluff_slump = "bluff_slump"
    dune_overwash = "dune_overwash"
    staircase_trail_damage = "staircase_trail_damage"
    road_flooding = "road_flooding"


ISSUE_LABELS: dict[IssueType, str] = {
    IssueType.bluff_slump: "Bluff Slump",
    IssueType.dune_overwash: "Dune Overwash",
    IssueType.staircase_trail_damage: "Staircase / Trail Damage",
    IssueType.road_flooding: "Road Flooding",
}

# Loose envelope around Block Island (wider than the clip box so offshore pins near the beach still pass).
LAT_RANGE = (41.10, 41.28)
LON_RANGE = (-71.68, -71.48)


class ObservationRecord(BaseModel):
    id: str
    lat: float
    lon: float
    issue_type: IssueType
    notes: str = ""
    photo_file: str | None = None
    reporter: str | None = None
    created_at: datetime
    is_seed: bool = False


class Observation(BaseModel):
    id: str
    lat: float
    lon: float
    issue_type: IssueType
    issue_label: str
    notes: str
    photo_url: str | None
    reporter: str | None
    created_at: datetime
    is_seed: bool

    @classmethod
    def from_record(cls, rec: ObservationRecord) -> "Observation":
        return cls(
            id=rec.id,
            lat=rec.lat,
            lon=rec.lon,
            issue_type=rec.issue_type,
            issue_label=ISSUE_LABELS[rec.issue_type],
            notes=rec.notes,
            photo_url=f"/uploads/{rec.photo_file}" if rec.photo_file else None,
            reporter=rec.reporter,
            created_at=rec.created_at,
            is_seed=rec.is_seed,
        )

    def to_feature(self) -> dict:
        props = self.model_dump(mode="json", exclude={"lat", "lon"})
        return {
            "type": "Feature",
            "id": self.id,
            "geometry": {"type": "Point", "coordinates": [self.lon, self.lat]},
            "properties": props,
        }


class RiskSummary(BaseModel):
    location_id: str
    name: str
    level: str = Field(description="safe | watch | risk")
    headline: str
    summary: str
    water_level_ft: float
    threshold_ft: float
    margin_ft: float
    depth_ft: float
    scenario: str
    actions: list[str]
    nearby_transects: list[dict]
