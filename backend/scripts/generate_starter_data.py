"""Regenerate the starter GeoJSON layers in frontend/public/data/.

    python scripts/generate_starter_data.py

The committed GeoJSON files were produced by this script, so you never need to run it unless you
want to adjust the starter geometry. Everything is snapped to the real shoreline in
``scripts/reference/block_island_osm.geojson`` (OpenStreetMap coastline, ODbL):

* flood tiers are bands of land measured inland from the actual coast / Great Salt Pond shore,
* transects are laid perpendicular to the actual coast at each monitoring site,
* chokepoints sit at a set distance inland from the shore so they fall in the right tier.

Elevations, rates and thresholds are planning-grade starter values for demonstration. Replace
them with surveyed / published data (see README) using ``scripts/ingest_gis.py``.
"""
from __future__ import annotations

import json
import math
from pathlib import Path

import numpy as np
import shapely
from pyproj import Transformer
from shapely.geometry import LineString, Point, Polygon, box, mapping, shape
from shapely.ops import nearest_points, unary_union

SCRIPTS = Path(__file__).resolve().parent
REPO_ROOT = SCRIPTS.parents[1]
OUT_DIR = REPO_ROOT / "frontend" / "public" / "data"
REFERENCE = SCRIPTS / "reference" / "block_island_osm.geojson"

MHHW = 3.22  # ft above MLLW at Old Harbor (NOAA 8459338)
TIERS = {
    "1ft": {"trigger": round(MHHW + 1, 2), "label": "+1 ft SLR (MHHW + 1 ft)"},
    "3ft": {"trigger": round(MHHW + 3, 2), "label": "+3 ft SLR (MHHW + 3 ft)"},
    "5ft": {"trigger": round(MHHW + 5, 2), "label": "+5 ft SLR (MHHW + 5 ft)"},
    "100yr": {"trigger": 9.5, "label": "100-year storm still-water (~9.5 ft MLLW)"},
}
STARTER_SOURCE = (
    "Starter approximation modelled on RI STORMTOOLS tiers, snapped to the OpenStreetMap shoreline. "
    "Replace with official layers via backend/scripts/ingest_gis.py."
)

_fwd = Transformer.from_crs("EPSG:4326", "EPSG:32619", always_xy=True).transform
_inv = Transformer.from_crs("EPSG:32619", "EPSG:4326", always_xy=True).transform


def _reproject(geom, fn):
    return shapely.transform(geom, lambda c: np.column_stack(fn(c[:, 0], c[:, 1])))


def utm(geom):
    return _reproject(geom, _fwd)


def wgs(geom):
    return _reproject(geom, _inv)


def utm_box(minx: float, miny: float, maxx: float, maxy: float) -> Polygon:
    return utm(box(minx, miny, maxx, maxy))


def rounded(geom) -> dict:
    return json.loads(json.dumps(mapping(shapely.set_precision(geom, 1e-6))))


def feature(geom, props: dict, fid: str) -> dict:
    return {"type": "Feature", "id": fid, "geometry": rounded(geom), "properties": props}


def write(name: str, features: list[dict], meta: dict) -> None:
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    fc = {"type": "FeatureCollection", "name": name.removesuffix(".geojson"), "metadata": meta, "features": features}
    path = OUT_DIR / name
    path.write_text(json.dumps(fc, indent=1) + "\n")
    print(f"wrote {path.relative_to(REPO_ROOT)} ({len(features)} features)")


# --------------------------------------------------------------------------- reference geometry (UTM metres)
_ref = {f["properties"]["id"]: shape(f["geometry"]) for f in json.loads(REFERENCE.read_text())["features"]}
LAND = utm(_ref["land"])
POND = utm(_ref["great_salt_pond"])
CORN_NECK_ROAD = utm(_ref["corn_neck_road"])
COAST = LAND.exterior  # ocean shoreline incl. the Great Salt Pond shore (the pond connects via the channel)


def shore_frame(lon: float, lat: float, shoreline=COAST) -> tuple[Point, float]:
    """Nearest shoreline point to (lon, lat) and the landward bearing (deg) perpendicular to the shore."""
    p = utm(Point(lon, lat))
    s = nearest_points(shoreline, p)[0]
    d = shoreline.project(s)
    a = shoreline.interpolate(max(d - 40, 0))
    b = shoreline.interpolate(min(d + 40, shoreline.length))
    tx, ty = b.x - a.x, b.y - a.y
    n = math.hypot(tx, ty) or 1.0
    for nx, ny in ((-ty / n, tx / n), (ty / n, -tx / n)):
        if LAND.contains(Point(s.x + nx * 25, s.y + ny * 25)):
            return s, (math.degrees(math.atan2(nx, ny)) + 360) % 360
    return s, (math.degrees(math.atan2(-ty / n, tx / n)) + 360) % 360


def offset(pt: Point, bearing: float, dist: float) -> Point:
    b = math.radians(bearing)
    return Point(pt.x + math.sin(b) * dist, pt.y + math.cos(b) * dist)


def inland(lon: float, lat: float, dist_m: float, shoreline=COAST) -> Point:
    s, bearing = shore_frame(lon, lat, shoreline)
    return offset(s, bearing, dist_m)


# --------------------------------------------------------------------------- flood zones
def coast_band(region: Polygon, width_m: float, shoreline=COAST) -> Polygon:
    """Land within width_m of the part of `shoreline` inside `region`."""
    seg = shoreline.intersection(region)
    if seg.is_empty:
        return Polygon()
    return LAND.intersection(seg.buffer(width_m, cap_style="flat")).intersection(region.buffer(width_m))


# Crescent Beach east shore, split so the low Scotch Beach dune gap floods first.
CRESCENT_NORTH = utm_box(-71.5680, 41.1925, -71.5550, 41.2060)
CRESCENT_SCOTCH = utm_box(-71.5690, 41.1850, -71.5600, 41.1925)
CRESCENT_SOUTH = utm_box(-71.5680, 41.1775, -71.5600, 41.1850)
OLD_HARBOR = utm_box(-71.5600, 41.1700, -71.5525, 41.1775)
COONEYMUS = utm_box(-71.6140, 41.1610, -71.6060, 41.1670)
NECK_BREACH = utm_box(-71.5720, 41.1868, -71.5630, 41.1912)  # 100-yr overwash across the neck to the pond

WIDTHS = {  # metres inland from the shoreline
    "crescent_north": {"1ft": 25, "3ft": 70, "5ft": 120, "100yr": 190},
    "crescent_scotch": {"1ft": 40, "3ft": None, "5ft": None, "100yr": 330},  # 3ft/5ft set from the road position
    "crescent_south": {"1ft": 30, "3ft": 80, "5ft": 140, "100yr": 220},
    "oldharbor": {"1ft": 12, "3ft": 55, "5ft": 100, "100yr": 170},
    "gsp": {"1ft": 20, "3ft": 60, "5ft": 110, "100yr": 180},
    "cooneymus": {"5ft": 130, "100yr": 200},
}

AREA_NOTES = {
    "crescent": "Crescent Beach dune line and the low Scotch Beach section of Corn Neck Road.",
    "gsp": "Great Salt Pond fringe: New Harbor docks, Ocean Ave, the marinas and the Coast Guard channel.",
    "oldharbor": "Old Harbor waterfront: ferry landing, Water Street and the Ballard's Beach frontage.",
    "cooneymus": "Cooneymus Beach swale on the exposed west shore.",
}


def corn_neck_low_point() -> tuple[Point, float]:
    """Point on Corn Neck Rd closest to the Scotch Beach shore, and its distance from the shore (m)."""
    shore = COAST.intersection(CRESCENT_SCOTCH)
    road = CORN_NECK_ROAD.intersection(CRESCENT_SCOTCH.buffer(-25))
    road_pt, shore_pt = nearest_points(road, shore)
    return road_pt, road_pt.distance(shore_pt)


def flood_zones() -> list[dict]:
    _, road_d = corn_neck_low_point()
    scotch = dict(WIDTHS["crescent_scotch"])
    scotch["3ft"] = round(road_d + 35)  # Corn Neck Rd (5.2 ft) floods in the +3 ft tier (6.22 ft)...
    scotch["5ft"] = round(road_d + 110)
    scotch["1ft"] = min(scotch["1ft"], round(road_d * 0.5))  # ...but not in the +1 ft tier (4.22 ft)

    feats: list[dict] = []
    for tier, meta in TIERS.items():
        areas = {
            "crescent": unary_union(
                [
                    coast_band(CRESCENT_NORTH, WIDTHS["crescent_north"][tier]),
                    coast_band(CRESCENT_SCOTCH, scotch[tier]),
                    coast_band(CRESCENT_SOUTH, WIDTHS["crescent_south"][tier]),
                ]
                + ([LAND.intersection(NECK_BREACH)] if tier == "100yr" else [])
            ),
            "oldharbor": coast_band(OLD_HARBOR, WIDTHS["oldharbor"][tier]),
            "gsp": LAND.intersection(POND.buffer(WIDTHS["gsp"][tier])),
        }
        if tier in WIDTHS["cooneymus"]:
            areas["cooneymus"] = coast_band(COONEYMUS, WIDTHS["cooneymus"][tier])
        for area, geom in areas.items():
            geom = geom.buffer(6).buffer(-6).simplify(2.0)
            if geom.is_empty:
                continue
            fid = f"{area}-{tier}"
            feats.append(
                feature(
                    wgs(geom),
                    {
                        "id": fid,
                        "area": area,
                        "tier": tier,
                        "tier_label": meta["label"],
                        "trigger_ft_mllw": meta["trigger"],
                        "description": AREA_NOTES[area],
                        "source": STARTER_SOURCE,
                    },
                    fid,
                )
            )
    return feats


# --------------------------------------------------------------------------- chokepoints
def near_pond(lon: float, lat: float, dist_m: float) -> Point:
    """Land point `dist_m` from the Great Salt Pond shore, closest to (lon, lat)."""
    ring = LAND.intersection(POND.buffer(dist_m).exterior)
    return nearest_points(ring, utm(Point(lon, lat)))[0]


def chokepoint_locations() -> dict[str, Point]:
    road_pt, _ = corn_neck_low_point()
    return {
        "corn-neck-crescent": road_pt,
        "mohegan-bluffs-staircase": inland(-71.5597, 41.1512, 12),  # foot of the stairs on the beach
        "old-harbor-ferry": inland(-71.5558, 41.1729, 30),
        "new-harbor-gsp": near_pond(-71.5775, 41.1810, 38),
        "gsp-entrance": near_pond(-71.5870, 41.1985, 85),
        "cooneymus-road": inland(-71.6108, 41.1640, 95),
    }


CHOKEPOINTS = [
    {
        "id": "corn-neck-crescent", "name": "Corn Neck Road at Crescent Beach", "short_name": "Corn Neck Rd",
        "kind": "road", "threshold_ft_mllw": 5.2, "zoom": 15.6,
        "wave_sensitive": True, "swell_trigger_ft": 8,
        "threshold_basis": "Lowest crown of Corn Neck Rd at the Scotch Beach dune gap.",
        "consequence": "Corn Neck Road becomes impassable, cutting the north end of the island (Sandy Point, North Light, Clay Head) off from town.",
        "access_note": "There is no alternate road to the Neck: travel before high tide or plan to stay north of the flooded section.",
        "actions": ["Check the 72-hour chart for the next high tide above 5.2 ft.", "Do not drive through standing salt water; it hides washouts."],
        "description": "Single road linking the Neck to Old Harbor, running just behind the Crescent Beach dunes.",
    },
    {
        "id": "mohegan-bluffs-staircase", "name": "Mohegan Bluffs Overlook & Staircase", "short_name": "Mohegan Bluffs",
        "kind": "bluff", "threshold_ft_mllw": 6.5, "zoom": 16.2,
        "wave_sensitive": True, "swell_trigger_ft": 6,
        "threshold_basis": "Bottom landing of the staircase where it meets the cobble beach.",
        "consequence": "Waves reach the base of the ~150 ft clay-and-till bluff, undercutting the toe, triggering slumps and damaging the lower staircase.",
        "access_note": "Stay off the staircase and beach; slumps can follow hours after the storm.",
        "actions": ["Stay back from the bluff edge: undercut crests fail without warning.", "Log slumps or stair damage with the + button."],
        "description": "Iconic south-shore bluffs west of Southeast Light; the island's fastest-retreating shoreline.",
    },
    {
        "id": "old-harbor-ferry", "name": "Old Harbor Ferry Landing", "short_name": "Old Harbor Pier",
        "kind": "pier", "threshold_ft_mllw": 6.0, "zoom": 16.4,
        "wave_sensitive": False, "swell_trigger_ft": 99,
        "threshold_basis": "Deck / apron level at the ferry slip.",
        "consequence": "Ferry operations from Point Judith and Newport are likely suspended and Water Street floods.",
        "access_note": "Check ferry service alerts before travelling.",
        "actions": ["Expect ferry cancellations near peak water level.", "Move vehicles off Water Street before high tide."],
        "description": "Main ferry terminal and commercial waterfront of New Shoreham.",
    },
    {
        "id": "new-harbor-gsp", "name": "New Harbor / Great Salt Pond", "short_name": "New Harbor",
        "kind": "harbor", "threshold_ft_mllw": 5.6, "zoom": 15.4,
        "wave_sensitive": False, "swell_trigger_ft": 99,
        "threshold_basis": "Ocean Ave at the New Harbor marina bulkheads.",
        "consequence": "Ocean Ave and the marina parking areas flood; the seasonal ferry dock may be unusable.",
        "access_note": "Use Beach Ave / Corn Neck Rd to reach Old Harbor if Ocean Ave is closed.",
        "actions": ["Double-check mooring lines and fenders before the peak.", "Avoid parking along Ocean Ave."],
        "description": "Protected harbor on the Great Salt Pond: marinas, the seasonal ferry and town moorings.",
    },
    {
        "id": "gsp-entrance", "name": "Great Salt Pond Entrance", "short_name": "GSP Channel",
        "kind": "inlet", "threshold_ft_mllw": 6.3, "zoom": 15.4,
        "wave_sensitive": True, "swell_trigger_ft": 7,
        "threshold_basis": "Coast Guard Rd low point near the channel.",
        "consequence": "Waves break over the jetties, Coast Guard Rd floods and the channel becomes dangerous to transit.",
        "access_note": "Mariners: delay transits of the channel until after peak water and swell.",
        "actions": ["Avoid the jetties in large swell.", "Check the swell arrow: NW swell drives into the channel."],
        "description": "Dredged channel between Block Island Sound and the Great Salt Pond.",
    },
    {
        "id": "cooneymus-road", "name": "Cooneymus Road", "short_name": "Cooneymus Rd",
        "kind": "road", "threshold_ft_mllw": 7.4, "zoom": 15.6,
        "wave_sensitive": True, "swell_trigger_ft": 7,
        "threshold_basis": "Road end at the Cooneymus Beach swale.",
        "consequence": "The west end of Cooneymus Rd and beach access flood; the bluff path at the beach erodes.",
        "access_note": "Turn around before the swale; there is no through route at the beach end.",
        "actions": ["West-facing: most exposed in westerly and southwesterly storms."],
        "description": "Rural road ending at the exposed west-shore Cooneymus Beach.",
    },
]


def chokepoints() -> list[dict]:
    locs = chokepoint_locations()
    feats = []
    for c in CHOKEPOINTS:
        props = dict(c)
        props["threshold_source"] = "Starter estimate: verify against town survey or RI LiDAR (see README)."
        feats.append(feature(wgs(locs[c["id"]]), props, c["id"]))
    return feats


# --------------------------------------------------------------------------- transects
DRIFT = {
    "mohegan": ("East along the south shore, then north", 80,
                "Bluff sediment is carried east around Southeast Light, then north by longshore drift past "
                "Ballard's toward Crescent Beach. The bluffs are the main sand source for the east-shore beaches."),
    "ballards": ("North", 0,
                 "Sits in the northward drift path between the bluffs and Old Harbor; the Old Harbor breakwater "
                 "interrupts the supply to Crescent Beach."),
    "crescent": ("North", 5,
                 "Northward longshore drift moves sand from the Old Harbor end toward Clay Head and Sandy Point."),
    "north": ("North / northwest", 340,
              "Terminus of the northward drift cell: sand accumulates at the Sandy Point spit, so this reach accretes."),
}

TRANSECTS = [
    # id, name, segment, approximate shore (lon, lat), rate ft/yr, height ft, beach width ft, type
    ("MB-01", "Southeast Light East", "mohegan", (-71.5535, 41.1520), -2.1, 150, 25, "bluff"),
    ("MB-02", "Southeast Light West", "mohegan", (-71.5565, 41.1516), -2.6, 165, 20, "bluff"),
    ("MB-03", "Mohegan Staircase", "mohegan", (-71.5597, 41.1511), -3.2, 185, 15, "bluff"),
    ("MB-04", "Mohegan Central", "mohegan", (-71.5625, 41.1505), -2.9, 170, 18, "bluff"),
    ("MB-05", "Mohegan West", "mohegan", (-71.5660, 41.1494), -2.4, 145, 25, "bluff"),
    ("MB-06", "Black Rock Approach", "mohegan", (-71.5710, 41.1492), -1.8, 120, 35, "bluff"),
    ("BB-01", "Ballard's South", "ballards", (-71.5507, 41.1665), -1.4, 14, 60, "beach"),
    ("BB-02", "Ballard's North", "ballards", (-71.5524, 41.1685), -1.1, 12, 75, "beach"),
    ("CB-01", "Crescent Beach South", "crescent", (-71.5650, 41.1805), -0.6, 12, 110, "dune"),
    ("CB-02", "Fred Benson Town Beach", "crescent", (-71.5663, 41.1845), -0.9, 14, 120, "dune"),
    ("CB-03", "Scotch Beach", "crescent", (-71.5664, 41.1885), -1.2, 10, 85, "dune"),
    ("CB-04", "Crescent Beach North", "crescent", (-71.5652, 41.1930), -0.4, 16, 95, "dune"),
    ("CB-05", "Mansion Beach", "crescent", (-71.5610, 41.2010), 0.2, 18, 130, "dune"),
    ("NL-01", "Sandy Point / North Light", "north", (-71.5767, 41.2262), 0.8, 8, 160, "dune"),
    ("NL-02", "Sandy Point East", "north", (-71.5717, 41.2262), 0.5, 10, 140, "dune"),
]
CREST_OFFSET_M = {"bluff": 45, "beach": 30, "dune": 35}
LANDWARD_M = {"bluff": 200, "beach": 130, "dune": 150}
SEAWARD_M = 70


def transects() -> list[dict]:
    feats = []
    for tid, name, seg, (lon, lat), rate, height, width, ftype in TRANSECTS:
        shore, bearing = shore_frame(lon, lat)
        land_end = offset(shore, bearing, LANDWARD_M[ftype])
        sea_end = offset(shore, bearing + 180, SEAWARD_M)
        crest = wgs(offset(shore, bearing, CREST_OFFSET_M[ftype]))
        drift_dir, drift_deg, drift_note = DRIFT[seg]
        feats.append(
            feature(
                wgs(LineString([land_end, sea_end])),
                {
                    "id": tid,
                    "name": name,
                    "segment": seg,
                    "feature_type": ftype,
                    "retreat_rate_ft_yr": rate,
                    "rate_uncertainty_ft_yr": 0.4 if ftype == "bluff" else 0.3,
                    "trend": "accretion" if rate > 0 else "erosion",
                    "bluff_height_ft": height,
                    "beach_width_ft": width,
                    "crest_lon": round(crest.x, 6),
                    "crest_lat": round(crest.y, 6),
                    "landward_bearing_deg": round(bearing, 1),
                    "baseline_year": 2024,
                    "record_period": "1939-2024",
                    "sediment_direction": drift_dir,
                    "sediment_direction_deg": drift_deg,
                    "sediment_note": drift_note,
                    "source": "Starter transect modelled on ECSU/URI bluff-to-beach monitoring. Replace via ingest_gis.py.",
                },
                tid,
            )
        )
    return feats


def check_consistency(zones: list[dict], points: list[dict]) -> None:
    """Every chokepoint should first flood in the tier matching its threshold."""
    for p in points:
        pt = shape(p["geometry"])
        thr = p["properties"]["threshold_ft_mllw"]
        hits = sorted({z["properties"]["trigger_ft_mllw"] for z in zones if shape(z["geometry"]).contains(pt)})
        first = hits[0] if hits else None
        ok = first is None or first >= thr
        print(f"  {p['id']:<26} threshold {thr:>4} ft  first flooded by tier {first}  {'ok' if ok else 'CHECK'}")


def main() -> None:
    meta = {
        "crs": "EPSG:4326",
        "generator": "backend/scripts/generate_starter_data.py",
        "starter": True,
        "shoreline": "OpenStreetMap contributors (ODbL)",
    }
    zones = flood_zones()
    points = chokepoints()
    write("chokepoints.geojson", points, {**meta, "datum": "MLLW", "units": "ft"})
    write("stormtools_zones.geojson", zones, {**meta, "datum": "MLLW", "mhhw_ft": MHHW})
    write("ecsu_uri_transects.geojson", transects(), {**meta, "rate_units": "ft/yr (negative = retreat)"})
    check_consistency(zones, points)


if __name__ == "__main__":
    main()
