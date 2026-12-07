"""Plain-English risk summaries for chokepoints, driven by the GeoJSON in GIS_DATA_DIR."""
from __future__ import annotations

import json
import math
from functools import lru_cache
from pathlib import Path
from typing import Any

from config import settings
from models import RiskSummary

WATCH_MARGIN_FT = 0.75
NEARBY_TRANSECT_M = 900.0


def _load(path: Path) -> dict[str, Any]:
    if not path.exists():
        return {"type": "FeatureCollection", "features": []}
    with path.open() as f:
        return json.load(f)


@lru_cache(maxsize=1)
def _chokepoints_cached(mtime: float) -> list[dict[str, Any]]:
    data = _load(settings.gis_data_dir / "chokepoints.geojson")
    out = []
    for feat in data["features"]:
        lon, lat = feat["geometry"]["coordinates"][:2]
        out.append({**feat["properties"], "lon": lon, "lat": lat})
    return out


@lru_cache(maxsize=1)
def _transects_cached(mtime: float) -> list[dict[str, Any]]:
    data = _load(settings.gis_data_dir / "ecsu_uri_transects.geojson")
    return [f["properties"] for f in data["features"]]


def _mtime(name: str) -> float:
    p = settings.gis_data_dir / name
    return p.stat().st_mtime if p.exists() else 0.0


def chokepoints() -> list[dict[str, Any]]:
    return _chokepoints_cached(_mtime("chokepoints.geojson"))


def transects() -> list[dict[str, Any]]:
    return _transects_cached(_mtime("ecsu_uri_transects.geojson"))


def haversine_m(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    r = 6_371_000.0
    p1, p2 = math.radians(lat1), math.radians(lat2)
    dp, dl = p2 - p1, math.radians(lon2 - lon1)
    a = math.sin(dp / 2) ** 2 + math.cos(p1) * math.cos(p2) * math.sin(dl / 2) ** 2
    return 2 * r * math.asin(math.sqrt(a))


def _nearby_transects(lat: float, lon: float) -> list[dict[str, Any]]:
    near = []
    for t in transects():
        if "crest_lat" not in t:
            continue
        d = haversine_m(lat, lon, t["crest_lat"], t["crest_lon"])
        if d <= NEARBY_TRANSECT_M:
            near.append(
                {
                    "id": t["id"],
                    "name": t["name"],
                    "retreat_rate_ft_yr": t["retreat_rate_ft_yr"],
                    "distance_m": round(d),
                }
            )
    return sorted(near, key=lambda x: x["distance_m"])[:4]


def summarize(location_id: str, water_level_ft: float, scenario: str, swell_ft: float | None) -> RiskSummary | None:
    loc = next((c for c in chokepoints() if c["id"] == location_id), None)
    if loc is None:
        return None
    name = loc["name"]
    threshold = float(loc["threshold_ft_mllw"])
    margin = threshold - water_level_ft
    depth = max(0.0, -margin)
    wave_note = ""
    waves_trigger = bool(loc.get("wave_sensitive")) and swell_ft is not None and swell_ft >= float(
        loc.get("swell_trigger_ft", 99)
    )

    if depth > 0:
        level = "risk"
        headline = f"Flooded by about {depth:.1f} ft"
        body = (
            f"Under {scenario}, still water reaches {water_level_ft:.1f} ft MLLW, which is {depth:.1f} ft above the "
            f"{threshold:.1f} ft low point at {name}. {loc['consequence']}"
        )
    elif margin < WATCH_MARGIN_FT or waves_trigger:
        level = "watch"
        headline = f"Within {max(margin, 0):.1f} ft of flooding"
        body = (
            f"Under {scenario}, still water reaches {water_level_ft:.1f} ft MLLW, only {margin:.1f} ft below the "
            f"{threshold:.1f} ft low point at {name}. Wind setup or waves could close the gap."
        )
    else:
        level = "safe"
        headline = f"{margin:.1f} ft of freeboard"
        body = (
            f"Under {scenario}, still water reaches {water_level_ft:.1f} ft MLLW, leaving {margin:.1f} ft of "
            f"clearance below the {threshold:.1f} ft low point at {name}."
        )

    if waves_trigger:
        wave_note = (
            f" Swell of {swell_ft:.0f} ft adds wave runup on top of still water here, so expect waves to reach "
            f"higher than the tide alone suggests."
        )
        if level == "safe":
            level = "watch"
            headline = "Wave runup likely"

    near = _nearby_transects(loc["lat"], loc["lon"])
    erosion_note = ""
    eroding = [t for t in near if t["retreat_rate_ft_yr"] < 0]
    if eroding:
        rates = sorted(abs(t["retreat_rate_ft_yr"]) for t in eroding)
        span = f"{rates[0]:.1f}" if len(rates) == 1 else f"{rates[0]:.1f} to {rates[-1]:.1f}"
        erosion_note = f" Nearby monitoring transects show the shoreline retreating {span} ft per year."

    actions = list(loc.get("actions", []))
    if level == "risk" and loc.get("access_note"):
        actions.insert(0, loc["access_note"])

    return RiskSummary(
        location_id=location_id,
        name=name,
        level=level,
        headline=headline,
        summary=body + wave_note + erosion_note,
        water_level_ft=round(water_level_ft, 2),
        threshold_ft=threshold,
        margin_ft=round(margin, 2),
        depth_ft=round(depth, 2),
        scenario=scenario,
        actions=actions,
        nearby_transects=near,
    )
