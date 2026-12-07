"""Live NOAA CO-OPS tide + surge and Open-Meteo marine service.

* Old Harbor (8459338) tide predictions, MLLW, feet, local time.
* Storm-surge residual = observed - predicted at Newport, RI (8452660) and Montauk, NY (8510560),
  averaged across whichever stations respond. Forecast residual decays exponentially from the
  latest observed value (simple persistence model, documented in the API response).
* Open-Meteo Marine hourly wave height / direction / period at 41.17 N, -71.58 W.

Every upstream call is cached for CACHE_TTL_SECONDS (default 15 min). If an upstream is down
the last good value is served as ``source="stale"``; with no prior value a synthetic but
physically plausible feed is served as ``source="mock"`` so the UI always renders.
"""
from __future__ import annotations

import asyncio
import logging
import math
from datetime import datetime, timedelta
from statistics import mean
from typing import Any
from zoneinfo import ZoneInfo

import httpx

from config import settings
from services.cache import TTLCache

log = logging.getLogger(__name__)

TZ = ZoneInfo("America/New_York")
COOPS_URL = "https://api.tidesandcurrents.noaa.gov/api/prod/datagetter"
MARINE_URL = "https://marine-api.open-meteo.com/v1/marine"
APP_NAME = "BlockIslandCoastalExplorer"

OLD_HARBOR = {"id": "8459338", "name": "Block Island, Old Harbor"}
SURGE_STATIONS = [
    {"id": "8452660", "name": "Newport, RI"},
    {"id": "8510560", "name": "Montauk, NY"},
]
MARINE_POINT = {"lat": 41.17, "lon": -71.58}

# Tidal datums for 8459338 (NOAA CO-OPS, epoch 1983-2001), feet above MLLW.
MHHW_FT = 3.22
MSL_FT = 1.46
# Road / pier thresholds used for the status badge and chart reference lines.
THRESHOLDS = [
    {"id": "corn-neck-crescent", "label": "Corn Neck Rd", "ft_mllw": 5.2},
    {"id": "old-harbor-ferry", "label": "Old Harbor Pier", "ft_mllw": 6.0},
]
CORN_NECK_FT = 5.2

PAST_HOURS = 12
FORECAST_HOURS = 72
RESIDUAL_DECAY_HOURS = 18.0
M_TO_FT = 3.28084

_cache = TTLCache(settings.cache_ttl_seconds)
_client: httpx.AsyncClient | None = None


# --------------------------------------------------------------------------- helpers
def get_client() -> httpx.AsyncClient:
    global _client
    if _client is None or _client.is_closed:
        _client = httpx.AsyncClient(
            timeout=settings.http_timeout,
            headers={"User-Agent": f"{APP_NAME}/1.0"},
            follow_redirects=True,
        )
    return _client


async def close_client() -> None:
    global _client
    if _client is not None and not _client.is_closed:
        await _client.aclose()
    _client = None


def clear_cache() -> None:
    _cache.clear()


def now_local() -> datetime:
    return datetime.now(TZ)


def _fmt_coops(dt: datetime) -> str:
    return dt.astimezone(TZ).strftime("%Y%m%d %H:%M")


def _parse_coops(t: str) -> datetime:
    return datetime.strptime(t, "%Y-%m-%d %H:%M").replace(tzinfo=TZ)


def _iso(dt: datetime) -> str:
    return dt.astimezone(TZ).isoformat(timespec="minutes")


def _from_iso(s: str) -> datetime:
    return datetime.fromisoformat(s).astimezone(TZ)


def _interp(points: list[tuple[datetime, float]], t: datetime) -> float:
    """Linear interpolation over a time-sorted series (clamped at the ends)."""
    if not points:
        raise ValueError("empty series")
    if t <= points[0][0]:
        return points[0][1]
    for (t0, v0), (t1, v1) in zip(points, points[1:]):
        if t0 <= t <= t1:
            span = (t1 - t0).total_seconds() or 1.0
            return v0 + (v1 - v0) * (t - t0).total_seconds() / span
    return points[-1][1]


def decayed_residual(r0: float, t: datetime, now: datetime) -> float:
    hours = max(0.0, (t - now).total_seconds() / 3600.0)
    return r0 * math.exp(-hours / RESIDUAL_DECAY_HOURS)


async def _coops(params: dict[str, Any]) -> dict[str, Any]:
    if settings.offline_mode:
        raise RuntimeError("OFFLINE_MODE is enabled")
    base = {
        "datum": "MLLW",
        "units": "english",
        "time_zone": "lst_ldt",
        "format": "json",
        "application": APP_NAME,
    }
    resp = await get_client().get(COOPS_URL, params={**base, **params})
    resp.raise_for_status()
    data = resp.json()
    if "error" in data:
        raise RuntimeError(data["error"].get("message", "CO-OPS returned an error"))
    return data


# --------------------------------------------------------------------------- tide predictions
async def _predictions(station: str, begin: datetime, hours: int, interval: str) -> list[tuple[datetime, float]]:
    data = await _coops(
        {
            "station": station,
            "product": "predictions",
            "begin_date": _fmt_coops(begin),
            "range": str(hours),
            "interval": interval,
        }
    )
    return [(_parse_coops(p["t"]), float(p["v"])) for p in data.get("predictions", [])]


async def _hilo(station: str, begin: datetime, hours: int) -> list[dict[str, Any]]:
    data = await _coops(
        {
            "station": station,
            "product": "predictions",
            "begin_date": _fmt_coops(begin),
            "range": str(hours),
            "interval": "hilo",
        }
    )
    return [{"t": _parse_coops(p["t"]), "type": p["type"], "v": float(p["v"])} for p in data.get("predictions", [])]


def _hourly_from_hilo(hilo: list[dict[str, Any]], start: datetime, hours: int) -> list[tuple[datetime, float]]:
    """Cosine interpolation between high/low waters (used if a station only offers hi/lo)."""
    out: list[tuple[datetime, float]] = []
    for h in range(hours + 1):
        t = start + timedelta(hours=h)
        for a, b in zip(hilo, hilo[1:]):
            if a["t"] <= t <= b["t"]:
                frac = (t - a["t"]).total_seconds() / max(1.0, (b["t"] - a["t"]).total_seconds())
                v = a["v"] + (b["v"] - a["v"]) * (1 - math.cos(math.pi * frac)) / 2
                out.append((t, v))
                break
    if len(out) < hours // 2:
        raise RuntimeError("not enough hi/lo predictions to interpolate")
    return out


def _tide_window() -> tuple[datetime, int]:
    start = now_local().replace(minute=0, second=0, microsecond=0) - timedelta(hours=PAST_HOURS)
    return start, PAST_HOURS + FORECAST_HOURS


async def _fetch_tide() -> dict[str, Any]:
    start, hours = _tide_window()
    hilo = await _hilo(OLD_HARBOR["id"], start - timedelta(hours=7), hours + 14)
    try:
        hourly = await _predictions(OLD_HARBOR["id"], start, hours, "h")
        method = "harmonic hourly predictions"
    except Exception as exc:
        log.info("Hourly predictions unavailable for %s (%s); interpolating hi/lo", OLD_HARBOR["id"], exc)
        hourly = _hourly_from_hilo(hilo, start, hours)
        method = "cosine-interpolated hi/lo predictions"
    return {
        "source": "live",
        "method": method,
        "hourly": [[_iso(t), round(v, 3)] for t, v in hourly],
        "hilo": [{"t": _iso(h["t"]), "type": h["type"], "v": round(h["v"], 2)} for h in hilo],
        "fetched_at": _iso(now_local()),
    }


def synthetic_tide(t: datetime) -> float:
    """Plausible Old Harbor tide: M2 + S2 + K1 around MSL (ft MLLW)."""
    hrs = t.timestamp() / 3600.0
    m2 = 1.42 * math.cos(2 * math.pi * (hrs - 3.1) / 12.4206)
    s2 = 0.28 * math.cos(2 * math.pi * (hrs - 1.0) / 12.0)
    k1 = 0.18 * math.cos(2 * math.pi * (hrs - 7.0) / 23.9345)
    return MSL_FT + m2 + s2 + k1


def _mock_tide() -> dict[str, Any]:
    start, hours = _tide_window()
    hourly = [(start + timedelta(hours=h), synthetic_tide(start + timedelta(hours=h))) for h in range(hours + 1)]
    hilo: list[dict[str, Any]] = []
    fine_start = start - timedelta(hours=7)
    fine = [(fine_start + timedelta(minutes=6 * i), 0.0) for i in range((hours + 14) * 10)]
    fine = [(t, synthetic_tide(t)) for t, _ in fine]
    for (_, a), (t, b), (_, c) in zip(fine, fine[1:], fine[2:]):
        if b > a and b >= c:
            hilo.append({"t": _iso(t), "type": "H", "v": round(b, 2)})
        elif b < a and b <= c:
            hilo.append({"t": _iso(t), "type": "L", "v": round(b, 2)})
    return {
        "source": "mock",
        "method": "synthetic M2+S2+K1 harmonics (offline fallback)",
        "hourly": [[_iso(t), round(v, 3)] for t, v in hourly],
        "hilo": hilo,
        "fetched_at": _iso(now_local()),
    }


async def get_tide_raw() -> dict[str, Any]:
    return await _cache.get_or_fetch("tide", _fetch_tide, _mock_tide)


# --------------------------------------------------------------------------- surge residual
async def _station_residuals(station: str) -> list[tuple[datetime, float]]:
    end = now_local()
    begin = end - timedelta(hours=PAST_HOURS + 1)
    window = {"station": station, "begin_date": _fmt_coops(begin), "end_date": _fmt_coops(end)}
    obs, pred = await asyncio.gather(
        _coops({**window, "product": "water_level"}),
        _coops({**window, "product": "predictions", "interval": "6"}),
    )
    predicted = {p["t"]: float(p["v"]) for p in pred.get("predictions", [])}
    out: list[tuple[datetime, float]] = []
    for o in obs.get("data", []):
        v = o.get("v")
        if v in (None, "") or o["t"] not in predicted:
            continue
        out.append((_parse_coops(o["t"]), float(v) - predicted[o["t"]]))
    if not out:
        raise RuntimeError(f"no observed water levels overlap predictions at {station}")
    return out


async def _fetch_surge() -> dict[str, Any]:
    results = await asyncio.gather(*(_station_residuals(s["id"]) for s in SURGE_STATIONS), return_exceptions=True)
    stations: list[dict[str, Any]] = []
    good: list[list[tuple[datetime, float]]] = []
    for meta, res in zip(SURGE_STATIONS, results):
        if isinstance(res, BaseException):
            stations.append({**meta, "residual_ft": None, "observed_at": None, "error": str(res)})
            continue
        stations.append(
            {**meta, "residual_ft": round(mean(v for _, v in res[-5:]), 2), "observed_at": _iso(res[-1][0])}
        )
        good.append(res)
    if not good:
        raise RuntimeError("no surge station returned data")
    current = mean(s["residual_ft"] for s in stations if s["residual_ft"] is not None)
    bins: dict[datetime, list[float]] = {}
    for res in good:
        for t, v in res:
            bins.setdefault(t.replace(minute=0, second=0, microsecond=0), []).append(v)
    history = [{"t": _iso(k), "residual_ft": round(mean(v), 3)} for k, v in sorted(bins.items())]
    return {
        "source": "live",
        "residual_ft": round(current, 2),
        "stations": stations,
        "history": history,
        "model": f"observed - predicted, averaged across stations; forecast decays with e-folding {RESIDUAL_DECAY_HOURS:.0f} h",
        "fetched_at": _iso(now_local()),
    }


def _mock_surge() -> dict[str, Any]:
    now = now_local().replace(minute=0, second=0, microsecond=0)
    history = [
        {"t": _iso(now - timedelta(hours=h)), "residual_ft": round(0.22 + 0.06 * math.sin(h / 3.0), 3)}
        for h in range(PAST_HOURS, -1, -1)
    ]
    return {
        "source": "mock",
        "residual_ft": 0.22,
        "stations": [{**s, "residual_ft": 0.22, "observed_at": _iso(now)} for s in SURGE_STATIONS],
        "history": history,
        "model": "synthetic residual (offline fallback)",
        "fetched_at": _iso(now_local()),
    }


async def get_surge() -> dict[str, Any]:
    return await _cache.get_or_fetch("surge", _fetch_surge, _mock_surge)


# --------------------------------------------------------------------------- marine / swell
async def _fetch_marine() -> dict[str, Any]:
    if settings.offline_mode:
        raise RuntimeError("OFFLINE_MODE is enabled")
    params = {
        "latitude": MARINE_POINT["lat"],
        "longitude": MARINE_POINT["lon"],
        "hourly": "wave_height,wave_direction,wave_period",
        "timezone": "America/New_York",
        "past_days": 1,
        "forecast_days": 4,
    }
    resp = await get_client().get(MARINE_URL, params=params)
    resp.raise_for_status()
    data = resp.json()
    hourly = data.get("hourly") or {}
    series: list[dict[str, Any]] = []
    for t, h, d, p in zip(
        hourly.get("time", []),
        hourly.get("wave_height", []),
        hourly.get("wave_direction", []),
        hourly.get("wave_period", []),
    ):
        if h is None:
            continue
        series.append(
            {
                "t": _iso(datetime.fromisoformat(t).replace(tzinfo=TZ)),
                "height_ft": round(h * M_TO_FT, 2),
                "direction_deg": None if d is None else round(d),
                "period_s": None if p is None else round(p, 1),
            }
        )
    if not series:
        raise RuntimeError("Open-Meteo returned no wave data for this point")
    return {
        "source": "live",
        "grid_point": {"lat": data.get("latitude"), "lon": data.get("longitude")},
        "series": series,
        "fetched_at": _iso(now_local()),
    }


def _mock_marine() -> dict[str, Any]:
    start = now_local().replace(minute=0, second=0, microsecond=0) - timedelta(hours=24)
    series = []
    for h in range(24 * 5):
        t = start + timedelta(hours=h)
        series.append(
            {
                "t": _iso(t),
                "height_ft": round(3.6 + 1.1 * math.sin(h / 9.0), 2),
                "direction_deg": round(160 + 20 * math.sin(h / 14.0)),
                "period_s": round(8.0 + 1.5 * math.sin(h / 11.0), 1),
            }
        )
    return {
        "source": "mock",
        "grid_point": MARINE_POINT,
        "series": series,
        "fetched_at": _iso(now_local()),
    }


async def get_marine() -> dict[str, Any]:
    return await _cache.get_or_fetch("marine", _fetch_marine, _mock_marine)


def _marine_at(marine: dict[str, Any], t: datetime) -> dict[str, Any]:
    return min(marine["series"], key=lambda s: abs((_from_iso(s["t"]) - t).total_seconds()))


# --------------------------------------------------------------------------- composed products
async def get_tides() -> dict[str, Any]:
    """72-hour chart series: predicted tide + surge residual (observed past, decaying forecast)."""
    tide, surge = await asyncio.gather(get_tide_raw(), get_surge())
    now = now_local()
    history = {_from_iso(h["t"]): h["residual_ft"] for h in surge["history"]}
    r0 = surge["residual_ft"]
    series = []
    for t_iso, predicted in tide["hourly"]:
        t = _from_iso(t_iso)
        if t <= now:
            residual = history.get(t)
            kind = "observed"
            if residual is None:
                residual, kind = r0, "persisted"
        else:
            residual, kind = decayed_residual(r0, t, now), "forecast"
        series.append(
            {
                "t": t_iso,
                "predicted": round(predicted, 2),
                "residual": round(residual, 2),
                "combined": round(predicted + residual, 2),
                "residual_kind": kind,
            }
        )
    return {
        "station": OLD_HARBOR,
        "datum": "MLLW",
        "units": "ft",
        "now": _iso(now),
        "mhhw_ft": MHHW_FT,
        "thresholds": THRESHOLDS,
        "series": series,
        "high_lows": [h for h in tide["hilo"] if _from_iso(h["t"]) >= now - timedelta(hours=PAST_HOURS)],
        "residual_model": surge["model"],
        "source": {"tide": tide["source"], "surge": surge["source"]},
        "tide_method": tide["method"],
    }


def classify_status(peak_ft: float, swell_ft: float, residual_ft: float) -> dict[str, Any]:
    reasons: list[str] = []
    if peak_ft >= CORN_NECK_FT:
        reasons.append(
            f"72-hour peak water level {peak_ft:.1f} ft MLLW reaches the Corn Neck Rd low point ({CORN_NECK_FT} ft)."
        )
    if swell_ft >= 8 and peak_ft >= CORN_NECK_FT - 1.0:
        reasons.append(
            f"{swell_ft:.0f} ft swell on a {peak_ft:.1f} ft high tide can drive runup over the Crescent Beach dunes."
        )
    if reasons:
        return {"level": "overwash_risk", "label": "Overwash Risk", "reasons": reasons}
    if peak_ft >= MHHW_FT + 0.6:
        reasons.append(f"Peak tide {peak_ft:.1f} ft is {peak_ft - MHHW_FT:.1f} ft above average high water.")
    if residual_ft >= 1.0:
        reasons.append(f"Storm surge running +{residual_ft:.1f} ft above predictions.")
    if swell_ft >= 6:
        reasons.append(f"{swell_ft:.0f} ft swell: expect wave runup at the base of Mohegan Bluffs.")
    if reasons:
        return {"level": "king_tide_watch", "label": "King Tide Watch", "reasons": reasons}
    return {
        "level": "normal",
        "label": "Normal",
        "reasons": ["Tides, surge and swell are within their typical range for the next 72 hours."],
    }


async def get_conditions() -> dict[str, Any]:
    tides, marine, surge = await asyncio.gather(get_tides(), get_marine(), get_surge())
    now = now_local()
    pred_points = [(_from_iso(p["t"]), p["predicted"]) for p in tides["series"]]
    predicted_now = _interp(pred_points, now)
    trend = "rising" if _interp(pred_points, now + timedelta(minutes=20)) >= predicted_now else "falling"
    residual = surge["residual_ft"]

    future = [p for p in tides["series"] if _from_iso(p["t"]) > now] or tides["series"]
    peak = max(future, key=lambda p: p["combined"])

    next_high = None
    for h in tides["high_lows"]:
        t = _from_iso(h["t"])
        if h["type"] == "H" and t > now:
            next_high = {
                "t": h["t"],
                "predicted_ft": h["v"],
                "combined_ft": round(h["v"] + decayed_residual(residual, t, now), 2),
            }
            break

    swell = _marine_at(marine, now)
    swell_window = [s for s in marine["series"] if now <= _from_iso(s["t"]) <= now + timedelta(hours=72)]
    peak_swell = max(swell_window or [swell], key=lambda s: s["height_ft"])

    status = classify_status(peak["combined"], max(swell["height_ft"], peak_swell["height_ft"]), residual)
    return {
        "updated_at": _iso(now),
        "status": status,
        "tide": {
            "station": OLD_HARBOR,
            "predicted_ft": round(predicted_now, 2),
            "water_level_ft": round(predicted_now + residual, 2),
            "trend": trend,
            "mhhw_ft": MHHW_FT,
        },
        "surge": {
            "residual_ft": residual,
            "stations": surge["stations"],
        },
        "swell": {
            "height_ft": swell["height_ft"],
            "direction_deg": swell["direction_deg"],
            "period_s": swell["period_s"],
            "peak_72h_ft": peak_swell["height_ft"],
            "peak_72h_t": peak_swell["t"],
        },
        "next_high": next_high,
        "peak_72h": {"t": peak["t"], "combined_ft": peak["combined"]},
        "source": {"tide": tides["source"]["tide"], "surge": surge["source"], "marine": marine["source"]},
    }
