/**
 * Scenario catalogue. Every scenario resolves to a still-water level in ft above MLLW at Old Harbor,
 * which drives flood-polygon visibility, chokepoint colours and risk summaries.
 *
 * Datums (NOAA CO-OPS 8459338, Block Island Old Harbor): MHHW = 3.22 ft MLLW.
 * STORMTOOLS "+N ft SLR" layers are nuisance-flood scenarios: MHHW + N ft.
 * 100-yr and 1938 levels are planning approximations; replace them with official values for your use.
 * NOAA SLR curves: 2022 Interagency Technical Report, approximate relative SLR near Newport, RI (ft above 2000).
 */

export const MHHW_FT = 3.22;
export const BASELINE_YEAR = 2024;

export type ScenarioGroup = "live" | "stormtools" | "noaa";
export type SlrCurve = "intermediate" | "high";

export interface Scenario {
  id: string;
  group: ScenarioGroup;
  label: string;
  short: string;
  waterLevelFt: number | null; // null = live
  slrFt?: number;
  year?: number;
  curve?: SlrCurve;
  description: string;
}

export const LIVE_SCENARIO: Scenario = {
  id: "live",
  group: "live",
  label: "Live Conditions",
  short: "Live",
  waterLevelFt: null,
  description: "Peak forecast still-water level (NOAA tide + live surge residual) over the next 72 hours.",
};

export const STORMTOOLS_SCENARIOS: Scenario[] = [
  ...[1, 2, 3, 5, 7].map((ft) => ({
    id: `slr-${ft}`,
    group: "stormtools" as const,
    label: `+${ft} ft Sea Level Rise`,
    short: `+${ft} ft`,
    waterLevelFt: round(MHHW_FT + ft),
    slrFt: ft,
    description: `RI STORMTOOLS nuisance-flood scenario: an ordinary high tide (MHHW) with ${ft} ft of sea level rise.`,
  })),
  {
    id: "storm-100yr",
    group: "stormtools",
    label: "100-Year Storm",
    short: "100-yr",
    waterLevelFt: 9.5,
    description: "1%-annual-chance storm still-water level (no SLR), before wave runup. Approximate.",
  },
  {
    id: "hurricane-1938",
    group: "stormtools",
    label: "1938 Hurricane",
    short: "1938",
    waterLevelFt: 11.0,
    description:
      "Approximate still-water level of the 1938 New England Hurricane at Block Island; waves ran far higher.",
  },
];

// Relative SLR (ft above year-2000 levels), approximate for Newport, RI.
export const SLR_CURVES: Record<SlrCurve, [number, number][]> = {
  intermediate: [
    [2000, 0], [2020, 0.3], [2030, 0.55], [2040, 0.85], [2050, 1.15], [2060, 1.5], [2075, 2.1], [2090, 2.9], [2100, 3.6],
  ],
  high: [
    [2000, 0], [2020, 0.35], [2030, 0.7], [2040, 1.15], [2050, 1.65], [2060, 2.3], [2075, 3.4], [2090, 5.0], [2100, 6.4],
  ],
};

export const NOAA_YEARS = [2030, 2050, 2075] as const;

export function slrAt(curve: SlrCurve, year: number): number {
  const pts = SLR_CURVES[curve];
  if (year <= pts[0][0]) return pts[0][1];
  for (let i = 1; i < pts.length; i++) {
    const [y0, v0] = pts[i - 1];
    const [y1, v1] = pts[i];
    if (year <= y1) return v0 + ((v1 - v0) * (year - y0)) / (y1 - y0);
  }
  return pts[pts.length - 1][1];
}

/** SLR between the transect baseline year and `year` (used to accelerate erosion). */
export function slrSinceBaseline(curve: SlrCurve, year: number): number {
  return Math.max(0, slrAt(curve, year) - slrAt(curve, BASELINE_YEAR));
}

export const NOAA_SCENARIOS: Scenario[] = NOAA_YEARS.flatMap((year) =>
  (["intermediate", "high"] as SlrCurve[]).map((curve) => {
    const slr = round(slrAt(curve, year));
    return {
      id: `noaa-${year}-${curve}`,
      group: "noaa" as const,
      label: `${year} · ${curve === "high" ? "High" : "Intermediate"}`,
      short: `${year} ${curve === "high" ? "Hi" : "Int"}`,
      waterLevelFt: round(MHHW_FT + slr),
      slrFt: slr,
      year,
      curve,
      description: `NOAA Sea Level Rise Viewer ${curve} curve: +${slr.toFixed(1)} ft by ${year}, shown at an ordinary high tide (MHHW).`,
    };
  }),
);

export const ALL_SCENARIOS: Scenario[] = [LIVE_SCENARIO, ...STORMTOOLS_SCENARIOS, ...NOAA_SCENARIOS];

export function getScenario(id: string): Scenario {
  return ALL_SCENARIOS.find((s) => s.id === id) ?? LIVE_SCENARIO;
}

export function riskLevel(waterLevelFt: number, thresholdFt: number): "safe" | "watch" | "risk" {
  if (waterLevelFt >= thresholdFt) return "risk";
  if (thresholdFt - waterLevelFt < 0.75) return "watch";
  return "safe";
}

function round(v: number): number {
  return Math.round(v * 100) / 100;
}
