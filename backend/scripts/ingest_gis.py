"""GIS ingestion & clipping pipeline for Block Island.

Drop RI STORMTOOLS, NOAA Sea Level Rise Viewer or ECSU/URI shoreline-transect data into
``raw_gis/`` (GeoJSON, Shapefile, GeoPackage, KML, zipped shapefile or CSV) and run:

    python scripts/ingest_gis.py                 # process everything new or changed, once
    python scripts/ingest_gis.py --watch         # keep watching raw_gis/ and process new drops
    python scripts/ingest_gis.py --force         # reprocess everything
    python scripts/ingest_gis.py --fetch "<ArcGIS FeatureServer/MapServer layer URL>" \\
        --name stormtools_3ft_slr --category stormtools

Every layer is reprojected to EPSG:4326, clipped to Block Island
(minx=-71.62, miny=41.14, maxx=-71.53, maxy=41.24), repaired, simplified in metres for fast
mobile rendering and written to ``frontend/public/data/imported/``. ``manifest.json`` in that
folder is what the web app reads to show the layers under "Imported GIS Layers".

Category comes from the sub-folder (raw_gis/stormtools, raw_gis/slr, raw_gis/transects) or,
failing that, from keywords in the file name.
"""
from __future__ import annotations

import argparse
import json
import logging
import math
import re
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable

import geopandas as gpd
import httpx
import pandas as pd
import pyogrio
import shapely
from shapely.geometry import LineString, MultiPolygon, Point, Polygon, box, shape

REPO_ROOT = Path(__file__).resolve().parents[2]
RAW_DIR = REPO_ROOT / "raw_gis"
OUT_DIR = REPO_ROOT / "frontend" / "public" / "data" / "imported"
MANIFEST = OUT_DIR / "manifest.json"
STATE_FILE = RAW_DIR / ".ingest_state.json"

BBOX = (-71.62, 41.14, -71.53, 41.24)  # minx, miny, maxx, maxy
BBOX_PARAM = ",".join(str(v) for v in BBOX)
METRIC_CRS = "EPSG:32619"  # UTM 19N: metres, covers Block Island
MHHW_FT = 3.22  # Old Harbor MHHW above MLLW
STORM_100YR_FT = 9.5
M_TO_FT = 3.28084

CATEGORIES = ("stormtools", "slr", "transects", "other")
SUPPORTED = {".geojson", ".json", ".shp", ".gpkg", ".kml", ".zip", ".csv"}
KEYWORDS = {
    "stormtools": ("stormtools", "inundation", "flood", "surge", "cerr", "fema"),
    "slr": ("slr", "sea_level", "sealevel", "sea-level", "noaa_slr", "slr_viewer"),
    "transects": ("transect", "dsas", "shoreline", "ecsu", "uri_", "bluff", "erosion"),
}
DEFAULT_TOLERANCE_M = {"stormtools": 3.0, "slr": 3.0, "transects": 0.5, "other": 2.0}

log = logging.getLogger("ingest_gis")


# --------------------------------------------------------------------------- helpers
def slugify(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_") or "layer"


def detect_category(path: Path) -> str:
    try:
        first = path.relative_to(RAW_DIR).parts[0].lower()
        if first in CATEGORIES:
            return first
    except ValueError:
        pass
    name = path.name.lower()
    for cat, words in KEYWORDS.items():
        if any(w in name for w in words):
            return cat
    return "other"


def trigger_from_name(name: str) -> float | None:
    """Infer the still-water level (ft MLLW) a flood layer represents from its name."""
    n = name.lower()
    if re.search(r"100\s*[-_ ]?\s*(yr|year)|1\s*pct|1_percent|1pct", n):
        return STORM_100YR_FT
    if re.search(r"1938", n):
        return 11.0
    m = re.search(r"(\d+(?:\.\d+)?)\s*[-_ ]?\s*(ft|feet|foot)", n)
    if m:
        return round(MHHW_FT + float(m.group(1)), 2)
    m = re.search(r"(\d+(?:\.\d+)?)\s*[-_ ]?\s*m(?![a-z])", n)
    if m:
        return round(MHHW_FT + float(m.group(1)) * M_TO_FT, 2)
    return None


def find_col(df: pd.DataFrame, candidates: Iterable[str]) -> str | None:
    lower = {c.lower(): c for c in df.columns}
    for cand in candidates:
        if cand in lower:
            return lower[cand]
    return None


# --------------------------------------------------------------------------- readers
def read_csv(path: Path) -> gpd.GeoDataFrame:
    df = pd.read_csv(path)
    wkt_col = find_col(df, ("wkt", "geometry", "geom", "the_geom"))
    if wkt_col:
        geoms = gpd.GeoSeries.from_wkt(df[wkt_col].astype(str), crs="EPSG:4326")
        return gpd.GeoDataFrame(df.drop(columns=[wkt_col]), geometry=geoms, crs="EPSG:4326")

    pairs = [
        (("start_lon", "x1", "lon1", "start_x"), ("start_lat", "y1", "lat1", "start_y"),
         ("end_lon", "x2", "lon2", "end_x"), ("end_lat", "y2", "lat2", "end_y")),
    ]
    for sx, sy, ex, ey in pairs:
        cols = [find_col(df, c) for c in (sx, sy, ex, ey)]
        if all(cols):
            geoms = [LineString([(r[cols[0]], r[cols[1]]), (r[cols[2]], r[cols[3]])]) for _, r in df.iterrows()]
            return gpd.GeoDataFrame(df.drop(columns=cols), geometry=geoms, crs="EPSG:4326")

    lon = find_col(df, ("lon", "longitude", "lng", "x"))
    lat = find_col(df, ("lat", "latitude", "y"))
    if lon and lat:
        geoms = gpd.points_from_xy(df[lon], df[lat])
        return gpd.GeoDataFrame(df.drop(columns=[lon, lat]), geometry=geoms, crs="EPSG:4326")
    raise ValueError(
        f"{path.name}: CSV needs a WKT 'geometry' column, start/end coordinate columns "
        "(start_lon,start_lat,end_lon,end_lat) or lat/lon columns."
    )


def read_any(path: Path) -> list[tuple[str, gpd.GeoDataFrame]]:
    """Return [(layer_name, gdf)]; GeoPackages may contain several layers."""
    suffix = path.suffix.lower()
    if suffix == ".csv":
        return [(path.stem, read_csv(path))]
    if suffix == ".gpkg":
        layers = [row[0] for row in pyogrio.list_layers(path)]
        return [(f"{path.stem}_{lyr}" if len(layers) > 1 else path.stem, gpd.read_file(path, layer=lyr)) for lyr in layers]
    if suffix == ".json":
        head = path.read_text(errors="ignore")[:4000]
        if '"geometryType"' in head and '"features"' in head and '"attributes"' in head:
            return [(path.stem, esri_json_to_gdf(json.loads(path.read_text())))]
    return [(path.stem, gpd.read_file(path))]


# --------------------------------------------------------------------------- Esri JSON (for old ArcGIS servers)
def _ring_area(ring: list[list[float]]) -> float:
    return sum(x1 * y2 - x2 * y1 for (x1, y1), (x2, y2) in zip(ring, ring[1:] + ring[:1])) / 2.0


def _esri_geometry(g: dict[str, Any]):
    if not g:
        return None
    if "x" in g and "y" in g:
        return Point(g["x"], g["y"])
    if "paths" in g:
        lines = [LineString(p) for p in g["paths"] if len(p) >= 2]
        return lines[0] if len(lines) == 1 else shapely.MultiLineString(lines)
    if "rings" in g:
        shells, holes = [], []
        for ring in g["rings"]:
            if len(ring) < 4:
                continue
            (shells if _ring_area(ring) < 0 else holes).append(ring)  # Esri: clockwise = exterior
        polys = []
        for shell in shells:
            sp = Polygon(shell)
            inner = [h for h in holes if sp.contains(Point(h[0]))]
            polys.append(Polygon(shell, inner))
        if not polys:
            polys = [Polygon(r) for r in holes]
        return polys[0] if len(polys) == 1 else MultiPolygon(polys)
    if "points" in g:
        return shapely.MultiPoint(g["points"])
    return None


def esri_json_to_gdf(data: dict[str, Any]) -> gpd.GeoDataFrame:
    wkid = (data.get("spatialReference") or {}).get("latestWkid") or (data.get("spatialReference") or {}).get("wkid") or 4326
    rows, geoms = [], []
    for f in data.get("features", []):
        rows.append(f.get("attributes", {}))
        geoms.append(_esri_geometry(f.get("geometry")))
    crs = f"EPSG:{3857 if wkid == 102100 else wkid}"
    return gpd.GeoDataFrame(pd.DataFrame(rows), geometry=geoms, crs=crs)


# --------------------------------------------------------------------------- processing
def _clean_columns(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    for col in gdf.columns:
        if col == gdf.geometry.name:
            continue
        if pd.api.types.is_datetime64_any_dtype(gdf[col]):
            gdf[col] = gdf[col].astype(str)
        elif gdf[col].dtype == object:
            gdf[col] = gdf[col].map(lambda v: v if v is None or isinstance(v, (str, int, float, bool)) else str(v))
    empty = [c for c in gdf.columns if c != gdf.geometry.name and gdf[c].isna().all()]
    return gdf.drop(columns=empty)


def _ensure_crs(gdf: gpd.GeoDataFrame, name: str) -> gpd.GeoDataFrame:
    if gdf.crs is not None:
        return gdf
    minx, miny, maxx, maxy = gdf.total_bounds
    if -180 <= minx <= 180 and -90 <= miny <= 90 and -180 <= maxx <= 180 and -90 <= maxy <= 90:
        log.warning("%s has no CRS; coordinates look like degrees, assuming EPSG:4326", name)
        return gdf.set_crs("EPSG:4326")
    raise ValueError(f"{name} has no CRS and is not in degrees; add a .prj file or reproject before ingesting.")


def _keep_family(gdf: gpd.GeoDataFrame) -> gpd.GeoDataFrame:
    """After clipping, split GeometryCollections and keep the dominant geometry family."""
    gdf = gdf.explode(index_parts=False, ignore_index=True)
    fam = gdf.geometry.geom_type.str.replace("Multi", "", regex=False)
    dominant = fam.value_counts().idxmax()
    return gdf[fam == dominant]


def normalize_transects(gdf: gpd.GeoDataFrame, rate_units: str, seaward_start: bool) -> gpd.GeoDataFrame:
    rate_col = find_col(
        gdf, ("retreat_rate_ft_yr", "rate_ft_yr", "lrr", "wlr", "epr", "rate", "erosion_rate", "shoreline_change_rate", "change_rate")
    )
    if rate_col:
        rates = pd.to_numeric(gdf[rate_col], errors="coerce")
        units = rate_units
        if units == "auto":
            units = "m" if rate_col.lower() in {"lrr", "wlr", "epr"} else "ft"
        gdf["retreat_rate_ft_yr"] = (rates * (M_TO_FT if units == "m" else 1.0)).round(2)
    id_col = find_col(gdf, ("id", "transect_id", "transectid", "transect", "tid", "objectid"))
    name_col = find_col(gdf, ("name", "label", "site", "location"))
    gdf["id"] = [f"IMP-{v}" for v in (gdf[id_col] if id_col else range(1, len(gdf) + 1))]
    gdf["name"] = gdf[name_col].astype(str) if name_col else gdf["id"]

    crest_lon, crest_lat, bearing = [], [], []
    metric = gdf.to_crs(METRIC_CRS)
    for geom, geom_m in zip(gdf.geometry, metric.geometry):
        line = geom if geom.geom_type == "LineString" else max(getattr(geom, "geoms", [geom]), key=lambda g: g.length)
        line_m = geom_m if geom_m.geom_type == "LineString" else max(getattr(geom_m, "geoms", [geom_m]), key=lambda g: g.length)
        if line.geom_type != "LineString":
            crest_lon.append(None), crest_lat.append(None), bearing.append(None)
            continue
        coords = list(line.coords)
        coords_m = list(line_m.coords)
        if seaward_start:
            coords, coords_m = coords[::-1], coords_m[::-1]
        # landward end = first vertex (DSAS baselines are usually onshore); crest ~25% along.
        crest = line.interpolate(0.25 if not seaward_start else 0.75, normalized=True)
        crest_lon.append(round(crest.x, 6))
        crest_lat.append(round(crest.y, 6))
        (x0, y0), (x1, y1) = coords_m[-1][:2], coords_m[0][:2]
        bearing.append(round((math.degrees(math.atan2(x1 - x0, y1 - y0)) + 360) % 360, 1))
    gdf["crest_lon"], gdf["crest_lat"], gdf["landward_bearing_deg"] = crest_lon, crest_lat, bearing
    gdf["baseline_year"] = gdf.get("baseline_year", datetime.now().year)
    return gdf


def process_layer(
    gdf: gpd.GeoDataFrame,
    layer_name: str,
    category: str,
    source: str,
    tolerance_m: float | None = None,
    rate_units: str = "auto",
    seaward_start: bool = False,
    trigger_ft: float | None = None,
) -> dict[str, Any] | None:
    gdf = _ensure_crs(gdf, layer_name)
    gdf = gdf[gdf.geometry.notna()]
    gdf = gdf[~gdf.geometry.is_empty]
    if gdf.empty:
        log.warning("%s: no geometries", layer_name)
        return None
    gdf = gdf.to_crs("EPSG:4326")
    invalid = ~gdf.geometry.is_valid
    if invalid.any():
        log.info("%s: repairing %d invalid geometries", layer_name, int(invalid.sum()))
        gdf.loc[invalid, gdf.geometry.name] = shapely.make_valid(gdf.loc[invalid].geometry.values)

    clipped = gpd.clip(gdf, box(*BBOX))
    clipped = clipped[~clipped.geometry.is_empty & clipped.geometry.notna()]
    if clipped.empty:
        log.warning("%s: nothing inside the Block Island bounding box %s; skipped", layer_name, BBOX)
        return None
    clipped = _keep_family(clipped)

    tol = DEFAULT_TOLERANCE_M[category] if tolerance_m is None else tolerance_m
    if tol > 0:
        metric = clipped.to_crs(METRIC_CRS)
        metric[metric.geometry.name] = metric.geometry.simplify(tol, preserve_topology=True)
        clipped = metric.to_crs("EPSG:4326")
        clipped = clipped[~clipped.geometry.is_empty]

    if category == "transects":
        clipped = normalize_transects(clipped, rate_units, seaward_start)
    elif category in ("stormtools", "slr"):
        trig = trigger_ft if trigger_ft is not None else trigger_from_name(layer_name)
        if trig is not None and "trigger_ft_mllw" not in clipped.columns:
            clipped["trigger_ft_mllw"] = trig

    clipped = _clean_columns(clipped.reset_index(drop=True))
    clipped["layer_category"] = category

    OUT_DIR.mkdir(parents=True, exist_ok=True)
    layer_id = f"{category}__{slugify(layer_name)}"
    out = OUT_DIR / f"{layer_id}.geojson"
    out.unlink(missing_ok=True)
    clipped.to_file(out, driver="GeoJSON", COORDINATE_PRECISION=6, RFC7946="YES")

    entry = {
        "id": layer_id,
        "name": layer_name.replace("_", " ").strip().title(),
        "category": category,
        "file": f"/data/imported/{out.name}",
        "geometry_type": clipped.geometry.geom_type.str.replace("Multi", "", regex=False).mode().iat[0],
        "feature_count": int(len(clipped)),
        "bbox": [round(v, 5) for v in clipped.total_bounds.tolist()],
        "fields": [c for c in clipped.columns if c != clipped.geometry.name][:40],
        "trigger_ft_mllw": float(clipped["trigger_ft_mllw"].iloc[0]) if "trigger_ft_mllw" in clipped.columns else None,
        "source": source,
        "simplify_tolerance_m": tol,
        "size_kb": round(out.stat().st_size / 1024, 1),
        "ingested_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
    }
    update_manifest(entry)
    log.info("✓ %s → %s (%d features, %.1f KB)", layer_name, out.relative_to(REPO_ROOT), entry["feature_count"], entry["size_kb"])
    return entry


def update_manifest(entry: dict[str, Any]) -> None:
    data = {"layers": []}
    if MANIFEST.exists():
        data = json.loads(MANIFEST.read_text())
    layers = [l for l in data.get("layers", []) if l["id"] != entry["id"]]
    layers.append(entry)
    layers.sort(key=lambda l: (l["category"], l["name"]))
    MANIFEST.write_text(json.dumps({"updated_at": entry["ingested_at"], "layers": layers}, indent=2) + "\n")


def ingest_file(path: Path, args: argparse.Namespace) -> list[dict[str, Any]]:
    category = args.category or detect_category(path)
    results = []
    for layer_name, gdf in read_any(path):
        entry = process_layer(
            gdf,
            layer_name,
            category,
            source=str(path.relative_to(REPO_ROOT)) if path.is_relative_to(REPO_ROOT) else str(path),
            tolerance_m=args.tolerance,
            rate_units=args.rate_units,
            seaward_start=args.seaward_start,
            trigger_ft=args.trigger_ft,
        )
        if entry:
            results.append(entry)
    return results


# --------------------------------------------------------------------------- ArcGIS REST fetcher
def arcgis_query_url(url: str) -> str:
    url = url.split("?")[0].rstrip("/")
    if url.endswith("/query"):
        return url
    if re.search(r"/(FeatureServer|MapServer)$", url, re.I):
        raise SystemExit(
            "That URL is a service root. Append the layer number, e.g. .../FeatureServer/0 "
            "(open the URL in a browser to see the layer list)."
        )
    return url + "/query"


def fetch_arcgis(url: str, where: str = "1=1", page_size: int = 1000, timeout: float = 60.0) -> gpd.GeoDataFrame:
    """Download every feature of an ArcGIS REST layer that intersects the Block Island bbox."""
    query_url = arcgis_query_url(url)
    base = {
        "where": where,
        "geometry": BBOX_PARAM,
        "geometryType": "esriGeometryEnvelope",
        "inSR": "4326",
        "spatialRel": "esriSpatialRelIntersects",
        "outFields": "*",
        "returnGeometry": "true",
        "outSR": "4326",
        "f": "geojson",
    }
    features: list[dict[str, Any]] = []
    offset = 0
    paginate = True
    with httpx.Client(timeout=timeout, follow_redirects=True, headers={"User-Agent": "BlockIslandCoastalExplorer-ingest/1.0"}) as client:
        while True:
            params = dict(base)
            if paginate:
                params.update(resultOffset=offset, resultRecordCount=page_size)
            resp = client.get(query_url, params=params)
            resp.raise_for_status()
            data = resp.json()
            if "error" in data:
                msg = json.dumps(data["error"])
                if paginate and ("pagination" in msg.lower() or "resultoffset" in msg.lower()):
                    log.info("Server does not support pagination; requesting in one call")
                    paginate = False
                    continue
                if base["f"] == "geojson":
                    log.info("Server cannot return GeoJSON; falling back to Esri JSON")
                    base["f"] = "json"
                    continue
                raise RuntimeError(f"ArcGIS error: {msg}")
            if base["f"] == "json":
                return esri_json_to_gdf(data).set_crs("EPSG:4326", allow_override=True)
            batch = data.get("features", [])
            features.extend(batch)
            exceeded = data.get("exceededTransferLimit") or (data.get("properties") or {}).get("exceededTransferLimit")
            log.info("  fetched %d features (total %d)", len(batch), len(features))
            if not paginate or not batch or (not exceeded and len(batch) < page_size):
                break
            offset += len(batch)
    if not features:
        raise RuntimeError("Layer returned no features inside the Block Island bounding box.")
    geoms = [shape(f["geometry"]) if f.get("geometry") else None for f in features]
    props = [f.get("properties") or {} for f in features]
    return gpd.GeoDataFrame(pd.DataFrame(props), geometry=geoms, crs="EPSG:4326")


def run_fetch(args: argparse.Namespace) -> None:
    category = args.category or "other"
    name = slugify(args.name or arcgis_query_url(args.fetch).split("/")[-3])
    log.info("Fetching %s", args.fetch)
    gdf = fetch_arcgis(args.fetch, where=args.where)
    raw_path = RAW_DIR / category / f"{name}.geojson"
    raw_path.parent.mkdir(parents=True, exist_ok=True)
    raw_path.unlink(missing_ok=True)
    gdf.to_file(raw_path, driver="GeoJSON")
    log.info("Saved raw download to %s", raw_path.relative_to(REPO_ROOT))
    args.category = category
    ingest_file(raw_path, args)
    state = load_state()
    state[str(raw_path)] = signature(raw_path)
    save_state(state)


# --------------------------------------------------------------------------- scanning / watching
def candidate_files() -> list[Path]:
    files = []
    for p in sorted(RAW_DIR.rglob("*")):
        if not p.is_file() or p.name.startswith(".") or p.suffix.lower() not in SUPPORTED:
            continue
        if p.name.lower() in {"readme.md"}:
            continue
        if p.suffix.lower() == ".shp" and not (p.with_suffix(".dbf").exists() and p.with_suffix(".shx").exists()):
            log.debug("Waiting for .dbf/.shx next to %s", p.name)
            continue
        if p.suffix.lower() == ".json" and p.name == STATE_FILE.name:
            continue
        files.append(p)
    return files


def signature(path: Path) -> list[float]:
    parts = [path] + ([path.with_suffix(s) for s in (".dbf", ".shx", ".prj")] if path.suffix.lower() == ".shp" else [])
    return [round(q.stat().st_mtime, 3) for q in parts if q.exists()] + [path.stat().st_size]


def load_state() -> dict[str, Any]:
    return json.loads(STATE_FILE.read_text()) if STATE_FILE.exists() else {}


def save_state(state: dict[str, Any]) -> None:
    STATE_FILE.write_text(json.dumps(state, indent=1))


def scan_once(args: argparse.Namespace, pending: dict[str, Any] | None = None) -> int:
    state = {} if args.force else load_state()
    processed = 0
    for path in candidate_files():
        key = str(path)
        sig = signature(path)
        if state.get(key) == sig:
            continue
        if pending is not None and pending.get(key) != sig:
            pending[key] = sig  # wait one more poll so half-downloaded files settle
            continue
        log.info("Ingesting %s [%s]", path.relative_to(REPO_ROOT), args.category or detect_category(path))
        try:
            ingest_file(path, args)
            processed += 1
        except Exception as exc:
            log.error("✗ %s: %s", path.name, exc)
        state[key] = sig
        save_state(state)
    return processed


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("--watch", action="store_true", help="keep watching raw_gis/ for new or changed files")
    ap.add_argument("--interval", type=float, default=5.0, help="seconds between scans in --watch mode")
    ap.add_argument("--force", action="store_true", help="reprocess files even if unchanged")
    ap.add_argument("--fetch", metavar="URL", help="ArcGIS REST FeatureServer/MapServer layer URL to download")
    ap.add_argument("--name", help="output layer name for --fetch")
    ap.add_argument("--where", default="1=1", help="ArcGIS where clause for --fetch (default 1=1)")
    ap.add_argument("--category", choices=CATEGORIES, help="override category detection")
    ap.add_argument("--tolerance", type=float, help="simplification tolerance in metres (0 disables)")
    ap.add_argument("--trigger-ft", type=float, help="still-water level (ft MLLW) a flood layer represents")
    ap.add_argument("--rate-units", choices=("auto", "m", "ft"), default="auto", help="units of transect rate fields")
    ap.add_argument("--seaward-start", action="store_true", help="transect lines start offshore (reverse them)")
    ap.add_argument("-v", "--verbose", action="store_true")
    args = ap.parse_args(argv)

    logging.basicConfig(level=logging.DEBUG if args.verbose else logging.INFO, format="%(message)s")
    logging.getLogger("httpx").setLevel(logging.WARNING)
    logging.getLogger("pyogrio").setLevel(logging.WARNING)
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    for cat in ("stormtools", "slr", "transects"):
        (RAW_DIR / cat).mkdir(exist_ok=True)

    if args.fetch:
        run_fetch(args)
        return 0

    if not args.watch:
        n = scan_once(args)
        log.info("Done: %d file(s) ingested. Output: %s", n, OUT_DIR.relative_to(REPO_ROOT))
        return 0

    log.info("Watching %s every %.0fs (Ctrl+C to stop)…", RAW_DIR.relative_to(REPO_ROOT), args.interval)
    scan_once(args)
    args.force = False
    pending: dict[str, Any] = {}
    try:
        while True:
            time.sleep(args.interval)
            scan_once(args, pending)
    except KeyboardInterrupt:
        log.info("Stopped.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
