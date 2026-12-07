import type { Feature, FeatureCollection, LineString, Point } from "geojson";
import { slrSinceBaseline, type SlrCurve } from "./scenarios";
import type { TransectProps } from "./types";

const R = 6_371_000;
export const FT_TO_M = 0.3048;

/** Destination point from (lon, lat) along a compass bearing (degrees) for `distM` metres. */
export function offsetLonLat(lon: number, lat: number, bearingDeg: number, distM: number): [number, number] {
  const b = (bearingDeg * Math.PI) / 180;
  const latR = (lat * Math.PI) / 180;
  const dLat = (distM * Math.cos(b)) / R;
  const dLon = (distM * Math.sin(b)) / (R * Math.cos(latR));
  return [lon + (dLon * 180) / Math.PI, lat + (dLat * 180) / Math.PI];
}

/** How strongly SLR accelerates historical retreat (planning heuristic: +35% per ft of SLR). */
export const SLR_ACCEL_PER_FT = 0.35;

export interface CrestProjection {
  years: number;
  linearShiftFt: number; // + = landward retreat, - = seaward accretion
  acceleratedShiftFt: number;
  slrFt: number;
  linearPoint: [number, number];
  acceleratedPoint: [number, number];
}

export function projectCrest(t: TransectProps, year: number, curve: SlrCurve): CrestProjection {
  const years = Math.max(0, year - (t.baseline_year || 2024));
  const rate = Number(t.retreat_rate_ft_yr) || 0;
  const slrFt = slrSinceBaseline(curve, year);
  const linearShiftFt = -rate * years;
  // Only erosion accelerates with SLR; accretion is held at its historical rate.
  const acceleratedShiftFt = rate < 0 ? linearShiftFt * (1 + SLR_ACCEL_PER_FT * slrFt) : linearShiftFt;
  const bearing = Number(t.landward_bearing_deg) || 0;
  const move = (shiftFt: number) =>
    offsetLonLat(t.crest_lon, t.crest_lat, shiftFt >= 0 ? bearing : bearing + 180, Math.abs(shiftFt) * FT_TO_M);
  return {
    years,
    linearShiftFt,
    acceleratedShiftFt,
    slrFt,
    linearPoint: move(linearShiftFt),
    acceleratedPoint: move(acceleratedShiftFt),
  };
}

export type CrestFeature = Feature<Point | LineString, { id: string; kind: "current" | "projected" | "link"; rate: number }>;

/** Current crest points, projected crest points and connectors for every transect. */
export function buildCrestCollection(
  transects: TransectProps[],
  year: number,
  curve: SlrCurve,
): FeatureCollection<Point | LineString, CrestFeature["properties"]> {
  const features: CrestFeature[] = [];
  for (const t of transects) {
    if (t.crest_lon == null || t.crest_lat == null) continue;
    const p = projectCrest(t, year, curve);
    const rate = Number(t.retreat_rate_ft_yr) || 0;
    const current: [number, number] = [t.crest_lon, t.crest_lat];
    features.push({ type: "Feature", geometry: { type: "Point", coordinates: current }, properties: { id: t.id, kind: "current", rate } });
    if (p.years > 0) {
      features.push({
        type: "Feature",
        geometry: { type: "Point", coordinates: p.acceleratedPoint },
        properties: { id: t.id, kind: "projected", rate },
      });
      features.push({
        type: "Feature",
        geometry: { type: "LineString", coordinates: [current, p.acceleratedPoint] },
        properties: { id: t.id, kind: "link", rate },
      });
    }
  }
  return { type: "FeatureCollection", features };
}

const COMPASS = ["N", "NNE", "NE", "ENE", "E", "ESE", "SE", "SSE", "S", "SSW", "SW", "WSW", "W", "WNW", "NW", "NNW"];

export function compass(deg: number | null | undefined): string {
  if (deg == null || Number.isNaN(deg)) return "--";
  return COMPASS[Math.round((((deg % 360) + 360) % 360) / 22.5) % 16];
}
