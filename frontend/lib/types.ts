import type { Feature, FeatureCollection, LineString, Point } from "geojson";

export type StatusLevel = "normal" | "king_tide_watch" | "overwash_risk";
export type SourceKind = "live" | "stale" | "mock";
export type RiskLevel = "safe" | "watch" | "risk";

export interface Station {
  id: string;
  name: string;
}

export interface Conditions {
  updated_at: string;
  status: { level: StatusLevel; label: string; reasons: string[] };
  tide: {
    station: Station;
    predicted_ft: number;
    water_level_ft: number;
    trend: "rising" | "falling";
    mhhw_ft: number;
  };
  surge: {
    residual_ft: number;
    stations: (Station & { residual_ft: number | null; observed_at: string | null; error?: string })[];
  };
  swell: {
    height_ft: number;
    direction_deg: number | null;
    period_s: number | null;
    peak_72h_ft: number;
    peak_72h_t: string;
  };
  next_high: { t: string; predicted_ft: number; combined_ft: number } | null;
  peak_72h: { t: string; combined_ft: number };
  source: { tide: SourceKind; surge: SourceKind; marine: SourceKind };
}

export interface TidePoint {
  t: string;
  predicted: number;
  residual: number;
  combined: number;
  residual_kind: "observed" | "persisted" | "forecast";
}

export interface TideResponse {
  station: Station;
  datum: string;
  units: string;
  now: string;
  mhhw_ft: number;
  thresholds: { id: string; label: string; ft_mllw: number }[];
  series: TidePoint[];
  high_lows: { t: string; type: "H" | "L"; v: number }[];
  residual_model: string;
  source: { tide: SourceKind; surge: SourceKind };
  tide_method: string;
}

export interface ChokepointProps {
  id: string;
  name: string;
  short_name: string;
  kind: "road" | "bluff" | "pier" | "harbor" | "inlet";
  threshold_ft_mllw: number;
  zoom: number;
  wave_sensitive: boolean;
  swell_trigger_ft: number;
  threshold_basis: string;
  consequence: string;
  access_note: string;
  actions: string[];
  description: string;
  threshold_source: string;
}
export type ChokepointFeature = Feature<Point, ChokepointProps>;

export interface TransectProps {
  id: string;
  name: string;
  segment?: string;
  feature_type?: string;
  retreat_rate_ft_yr: number;
  rate_uncertainty_ft_yr?: number;
  trend?: string;
  bluff_height_ft?: number;
  beach_width_ft?: number;
  crest_lon: number;
  crest_lat: number;
  landward_bearing_deg: number;
  baseline_year: number;
  record_period?: string;
  sediment_direction?: string;
  sediment_direction_deg?: number;
  sediment_note?: string;
  source?: string;
}
export type TransectFeature = Feature<LineString, TransectProps>;

export type IssueType = "bluff_slump" | "dune_overwash" | "staircase_trail_damage" | "road_flooding";

export interface ObservationProps {
  id: string;
  issue_type: IssueType;
  issue_label: string;
  notes: string;
  photo_url: string | null;
  reporter: string | null;
  created_at: string;
  is_seed: boolean;
}
export type ObservationCollection = FeatureCollection<Point, ObservationProps>;

export interface RiskSummary {
  location_id: string;
  name: string;
  level: RiskLevel;
  headline: string;
  summary: string;
  water_level_ft: number;
  threshold_ft: number;
  margin_ft: number;
  depth_ft: number;
  scenario: string;
  actions: string[];
  nearby_transects: { id: string; name: string; retreat_rate_ft_yr: number; distance_m: number }[];
}

export type ImportedCategory = "stormtools" | "slr" | "transects" | "other";

export interface ImportedLayer {
  id: string;
  name: string;
  category: ImportedCategory;
  file: string;
  geometry_type: string;
  feature_count: number;
  bbox: number[];
  trigger_ft_mllw: number | null;
  size_kb: number;
}

export type Basemap = "dark" | "voyager" | "satellite";

export interface LayerVisibility {
  chokepoints: boolean;
  flood: boolean;
  transects: boolean;
  reports: boolean;
}

export interface FlyTarget {
  center: [number, number];
  zoom: number;
  key: number;
}
