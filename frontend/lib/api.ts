import type {
  ChokepointFeature,
  Conditions,
  ImportedLayer,
  ObservationCollection,
  RiskSummary,
  TideResponse,
  TransectFeature,
} from "./types";
import type { Feature, FeatureCollection, LineString, Point } from "geojson";
import type { ObservationProps } from "./types";

export class ApiError extends Error {
  constructor(
    message: string,
    public status?: number,
  ) {
    super(message);
  }
}

async function request<T>(url: string, init: RequestInit = {}, timeoutMs = 20_000): Promise<T> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, cache: "no-store" });
    if (!res.ok) {
      let detail = `${res.status} ${res.statusText}`;
      try {
        const body = await res.json();
        if (body?.detail) detail = typeof body.detail === "string" ? body.detail : JSON.stringify(body.detail);
      } catch {
        /* non-JSON error body */
      }
      throw new ApiError(detail, res.status);
    }
    if (res.status === 204) return undefined as T;
    return (await res.json()) as T;
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if ((err as Error).name === "AbortError") throw new ApiError("Request timed out");
    throw new ApiError("Backend unreachable. Is the FastAPI server running on port 8000?");
  } finally {
    clearTimeout(timer);
  }
}

export const api = {
  conditions: () => request<Conditions>("/api/conditions"),
  tides: () => request<TideResponse>("/api/tides"),
  observations: () => request<ObservationCollection>("/api/observations"),
  risk: (locationId: string, waterLevel: number, scenario: string, swellFt?: number | null) => {
    const q = new URLSearchParams({ water_level: waterLevel.toFixed(2), scenario });
    if (swellFt != null) q.set("swell_ft", swellFt.toFixed(1));
    return request<RiskSummary>(`/api/risk/${encodeURIComponent(locationId)}?${q}`);
  },
  createObservation: (form: FormData) =>
    request<Feature<Point, ObservationProps>>("/api/observations", { method: "POST", body: form }, 60_000),

  // Static GeoJSON served by Next.js from /public/data
  chokepoints: async () =>
    (await request<FeatureCollection<Point>>("/data/chokepoints.geojson")).features as ChokepointFeature[],
  transects: async () =>
    (await request<FeatureCollection<LineString>>("/data/ecsu_uri_transects.geojson")).features as TransectFeature[],
  importedManifest: async (): Promise<ImportedLayer[]> => {
    try {
      const m = await request<{ layers: ImportedLayer[] }>("/data/imported/manifest.json");
      return m.layers ?? [];
    } catch {
      return []; // no layers ingested yet
    }
  },
};
