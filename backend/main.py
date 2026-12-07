"""Block Island Coastal Risk & Bluff Explorer — FastAPI backend.

Run from the backend/ folder:
    uvicorn main:app --reload --port 8000
"""
from __future__ import annotations

import logging
from contextlib import asynccontextmanager
from datetime import datetime, timezone
from pathlib import Path

from fastapi import FastAPI, File, Form, HTTPException, Query, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.cors import CORSMiddleware
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.staticfiles import StaticFiles

import risk
from config import settings
from models import LAT_RANGE, LON_RANGE, IssueType, Observation, ObservationRecord, RiskSummary
from services import noaa
from storage import ObservationStore, build_store, new_id

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
log = logging.getLogger("coastal")

ALLOWED_PHOTO_EXT = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".heic", ".heif"}
MAX_NOTES = 2000

store: ObservationStore


@asynccontextmanager
async def lifespan(_: FastAPI):
    global store
    settings.uploads_dir.mkdir(parents=True, exist_ok=True)
    store = build_store()
    yield
    await noaa.close_client()


app = FastAPI(
    title="Block Island Coastal Risk & Bluff Explorer API",
    version="1.0.0",
    description="Live tide, surge and swell for Block Island plus chokepoint risk and community observations.",
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_methods=["GET", "POST", "DELETE"],
    allow_headers=["*"],
)
app.add_middleware(GZipMiddleware, minimum_size=1024)
settings.uploads_dir.mkdir(parents=True, exist_ok=True)
app.mount("/uploads", StaticFiles(directory=settings.uploads_dir), name="uploads")


# --------------------------------------------------------------------------- health / live data
@app.get("/api/health")
async def health() -> dict:
    return {
        "status": "ok",
        "storage": store.backend,
        "offline_mode": settings.offline_mode,
        "cache_ttl_seconds": settings.cache_ttl_seconds,
        "gis_data_dir": str(settings.gis_data_dir),
    }


@app.get("/api/conditions")
async def conditions() -> dict:
    """Telemetry bar: status badge, tide now, surge residual, swell, next high tide."""
    return await noaa.get_conditions()


@app.get("/api/tides")
async def tides() -> dict:
    """Hourly predicted tide + surge residual for the past 12 h and next 72 h at Old Harbor."""
    return await noaa.get_tides()


@app.get("/api/surge")
async def surge() -> dict:
    return await noaa.get_surge()


@app.get("/api/marine")
async def marine() -> dict:
    return await noaa.get_marine()


@app.post("/api/cache/clear")
async def clear_cache() -> dict:
    noaa.clear_cache()
    return {"cleared": True}


# --------------------------------------------------------------------------- locations / risk
@app.get("/api/locations")
async def locations() -> list[dict]:
    return risk.chokepoints()


@app.get("/api/risk/{location_id}", response_model=RiskSummary)
async def risk_summary(
    location_id: str,
    water_level: float = Query(..., ge=-5, le=30, description="Still-water level in ft MLLW"),
    scenario: str = Query("current conditions", max_length=80),
    swell_ft: float | None = Query(None, ge=0, le=60),
) -> RiskSummary:
    result = risk.summarize(location_id, water_level, scenario, swell_ft)
    if result is None:
        raise HTTPException(404, f"Unknown location '{location_id}'")
    return result


# --------------------------------------------------------------------------- observations
@app.get("/api/observations")
async def list_observations() -> dict:
    records = await run_in_threadpool(store.list)
    return {
        "type": "FeatureCollection",
        "features": [Observation.from_record(r).to_feature() for r in records],
    }


async def _save_photo(photo: UploadFile) -> str:
    ext = Path(photo.filename or "").suffix.lower()
    if ext not in ALLOWED_PHOTO_EXT:
        raise HTTPException(415, f"Unsupported photo type '{ext or 'none'}'. Use JPG, PNG, WEBP, GIF or HEIC.")
    if photo.content_type and not (
        photo.content_type.startswith("image/") or photo.content_type == "application/octet-stream"
    ):
        raise HTTPException(415, "Uploaded file is not an image.")
    name = f"{new_id()}{ext}"
    dest = settings.uploads_dir / name
    limit = settings.max_upload_mb * 1024 * 1024
    size = 0
    try:
        with dest.open("wb") as f:
            while chunk := await photo.read(1024 * 1024):
                size += len(chunk)
                if size > limit:
                    raise HTTPException(413, f"Photo exceeds {settings.max_upload_mb} MB.")
                f.write(chunk)
    except HTTPException:
        dest.unlink(missing_ok=True)
        raise
    return name


@app.post("/api/observations", status_code=201)
async def create_observation(
    lat: float = Form(...),
    lon: float = Form(...),
    issue_type: IssueType = Form(...),
    notes: str = Form(""),
    reporter: str = Form(""),
    photo: UploadFile | None = File(None),
) -> dict:
    if not (LAT_RANGE[0] <= lat <= LAT_RANGE[1] and LON_RANGE[0] <= lon <= LON_RANGE[1]):
        raise HTTPException(422, "Pin must be on or near Block Island.")
    if len(notes) > MAX_NOTES:
        raise HTTPException(422, f"Notes are limited to {MAX_NOTES} characters.")
    photo_file = await _save_photo(photo) if photo is not None and photo.filename else None
    rec = ObservationRecord(
        id=new_id(),
        lat=round(lat, 6),
        lon=round(lon, 6),
        issue_type=issue_type,
        notes=notes.strip(),
        photo_file=photo_file,
        reporter=reporter.strip()[:80] or None,
        created_at=datetime.now(timezone.utc),
    )
    await run_in_threadpool(store.create, rec)
    log.info("Observation %s logged (%s)", rec.id, rec.issue_type.value)
    return Observation.from_record(rec).to_feature()


@app.delete("/api/observations/{obs_id}", status_code=204)
async def delete_observation(obs_id: str) -> None:
    rec = await run_in_threadpool(store.get, obs_id)
    if rec is None:
        raise HTTPException(404, "Observation not found")
    await run_in_threadpool(store.delete, obs_id)
    if rec.photo_file:
        (settings.uploads_dir / rec.photo_file).unlink(missing_ok=True)
