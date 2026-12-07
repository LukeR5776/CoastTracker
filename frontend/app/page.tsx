"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import dynamic from "next/dynamic";
import { CheckCircle2, MapPin, Plus, X } from "lucide-react";
import type { Feature, Point } from "geojson";
import TelemetryBar from "@/components/TelemetryBar";
import ControlDock from "@/components/ControlDock";
import ScenarioPanel from "@/components/ScenarioPanel";
import LayerPanel from "@/components/LayerPanel";
import QuickJump from "@/components/QuickJump";
import RiskCard from "@/components/RiskCard";
import AnalyticsDrawer, { type DrawerTab } from "@/components/AnalyticsDrawer";
import ObservationModal from "@/components/ObservationModal";
import { api } from "@/lib/api";
import { buildCrestCollection } from "@/lib/geo";
import { MHHW_FT, getScenario, riskLevel, type SlrCurve } from "@/lib/scenarios";
import type {
  Basemap,
  ChokepointFeature,
  ChokepointProps,
  Conditions,
  FlyTarget,
  ImportedLayer,
  LayerVisibility,
  ObservationCollection,
  ObservationProps,
  RiskSummary,
  TideResponse,
  TransectFeature,
  TransectProps,
} from "@/lib/types";

const MapView = dynamic(() => import("@/components/MapView"), {
  ssr: false,
  loading: () => (
    <div className="absolute inset-0 flex items-center justify-center bg-atlantic-900 text-sm text-slate-400">Loading map…</div>
  ),
});

const ISLAND_CENTER: [number, number] = [-71.577, 41.172];
const ISLAND_ZOOM = 12.6;
const REFRESH_MS = 5 * 60_000;
const EMPTY_OBS: ObservationCollection = { type: "FeatureCollection", features: [] };

// Representative swell for storm scenarios (ft) so wave-sensitive sites account for runup.
const SCENARIO_SWELL: Record<string, number> = { "storm-100yr": 15, "hurricane-1938": 25 };

export default function Home() {
  // ------------------------------------------------------------ live data
  const [conditions, setConditions] = useState<Conditions | null>(null);
  const [tides, setTides] = useState<TideResponse | null>(null);
  const [apiError, setApiError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  // ------------------------------------------------------------ GIS
  const [chokepoints, setChokepoints] = useState<ChokepointFeature[]>([]);
  const [transects, setTransects] = useState<TransectFeature[]>([]);
  const [observations, setObservations] = useState<ObservationCollection>(EMPTY_OBS);
  const [imported, setImported] = useState<ImportedLayer[]>([]);
  const [importedVis, setImportedVis] = useState<Record<string, boolean>>({});

  // ------------------------------------------------------------ UI state
  const [scenarioId, setScenarioId] = useState("live");
  const [layers, setLayers] = useState<LayerVisibility>({ chokepoints: true, flood: true, transects: true, reports: true });
  const [basemap, setBasemap] = useState<Basemap>("dark");
  const [isDesktop, setIsDesktop] = useState(true);
  const [dockOpen, setDockOpen] = useState(true);
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [drawerTab, setDrawerTab] = useState<DrawerTab>("tide");
  const [flyTarget, setFlyTarget] = useState<FlyTarget | null>(null);

  const [selectedLocationId, setSelectedLocationId] = useState<string | null>(null);
  const [risk, setRisk] = useState<RiskSummary | null>(null);
  const [riskLoading, setRiskLoading] = useState(false);

  const [selectedTransect, setSelectedTransect] = useState<TransectProps | null>(null);
  const [projectionYear, setProjectionYear] = useState(2050);
  const [curve, setCurve] = useState<SlrCurve>("intermediate");

  const [pinMode, setPinMode] = useState(false);
  const [pendingPin, setPendingPin] = useState<[number, number] | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [toast, setToast] = useState<string | null>(null);

  // ------------------------------------------------------------ responsive defaults
  useEffect(() => {
    const mq = window.matchMedia("(min-width: 768px)");
    const apply = () => {
      setIsDesktop(mq.matches);
      if (!mq.matches) {
        setDockOpen(false);
        setDrawerOpen(false);
      }
    };
    apply();
    mq.addEventListener("change", apply);
    return () => mq.removeEventListener("change", apply);
  }, []);

  // ------------------------------------------------------------ loading
  const loadLive = useCallback(async () => {
    setRefreshing(true);
    const [c, t] = await Promise.allSettled([api.conditions(), api.tides()]);
    if (c.status === "fulfilled") setConditions(c.value);
    if (t.status === "fulfilled") setTides(t.value);
    const failure = [c, t].find((r) => r.status === "rejected") as PromiseRejectedResult | undefined;
    setApiError(failure ? (failure.reason as Error).message : null);
    setRefreshing(false);
  }, []);

  useEffect(() => {
    loadLive();
    const id = setInterval(loadLive, REFRESH_MS);
    return () => clearInterval(id);
  }, [loadLive]);

  useEffect(() => {
    api.chokepoints().then(setChokepoints).catch(() => setChokepoints([]));
    api.transects().then(setTransects).catch(() => setTransects([]));
    api.observations().then(setObservations).catch(() => setObservations(EMPTY_OBS));
    api.importedManifest().then((layers) => {
      setImported(layers);
      setImportedVis(Object.fromEntries(layers.map((l) => [l.id, true])));
    });
  }, []);

  // ------------------------------------------------------------ scenario → water level
  const scenario = getScenario(scenarioId);
  const liveLevel = conditions?.peak_72h.combined_ft ?? (tides ? Math.max(...tides.series.map((s) => s.combined)) : MHHW_FT);
  const waterLevelFt = scenario.waterLevelFt ?? liveLevel;
  const scenarioPhrase = scenario.group === "live" ? "the 72-hour forecast peak" : scenario.label;
  const scenarioSwell = scenario.group === "live" ? (conditions?.swell.peak_72h_ft ?? null) : (SCENARIO_SWELL[scenario.id] ?? null);

  const changeScenario = (id: string) => {
    setScenarioId(id);
    const s = getScenario(id);
    if (s.group === "noaa" && s.year && s.curve) {
      setProjectionYear(s.year);
      setCurve(s.curve);
    }
  };

  // ------------------------------------------------------------ risk summary
  const selectedLocation: ChokepointProps | null = useMemo(
    () => chokepoints.find((c) => c.properties.id === selectedLocationId)?.properties ?? null,
    [chokepoints, selectedLocationId],
  );

  useEffect(() => {
    if (!selectedLocation) {
      setRisk(null);
      return;
    }
    let cancelled = false;
    setRiskLoading(true);
    const timer = setTimeout(() => {
      api
        .risk(selectedLocation.id, waterLevelFt, scenarioPhrase, scenarioSwell)
        .then((r) => !cancelled && setRisk(r))
        .catch(() => !cancelled && setRisk(localRisk(selectedLocation, waterLevelFt, scenarioPhrase)))
        .finally(() => !cancelled && setRiskLoading(false));
    }, 120);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [selectedLocation, waterLevelFt, scenarioPhrase, scenarioSwell]);

  // ------------------------------------------------------------ transects / crests
  const transectProps = useMemo(() => transects.map((t) => t.properties), [transects]);
  const crests = useMemo(() => buildCrestCollection(transectProps, projectionYear, curve), [transectProps, projectionYear, curve]);

  // ------------------------------------------------------------ map padding (keeps targets clear of the HUD)
  const padding = useMemo(
    () =>
      isDesktop
        ? { top: 90, bottom: 40, left: dockOpen ? 380 : 40, right: drawerOpen ? 440 : 40 }
        : { top: 110, bottom: 80, left: 20, right: 20 },
    [isDesktop, dockOpen, drawerOpen],
  );

  const fly = (center: [number, number], zoom: number) => setFlyTarget({ center, zoom, key: Date.now() });

  // ------------------------------------------------------------ handlers
  const selectLocation = (id: string) => {
    const f = chokepoints.find((c) => c.properties.id === id);
    if (!f) return;
    setSelectedLocationId(id);
    if (!dockOpen) {
      setDockOpen(true);
      if (!isDesktop) setDrawerOpen(false);
    }
    fly(f.geometry.coordinates as [number, number], f.properties.zoom ?? 15.5);
  };

  const openTransect = (t: TransectProps, flyTo = false) => {
    setSelectedTransect(t);
    setDrawerTab("transect");
    if (!drawerOpen) {
      setDrawerOpen(true);
      if (!isDesktop) setDockOpen(false);
    }
    if (flyTo && t.crest_lon != null) fly([t.crest_lon, t.crest_lat], 16);
  };

  const selectTransectById = (id: string) => {
    const t = transectProps.find((x) => x.id === id);
    if (t) openTransect(t, true);
  };

  const startObservation = () => {
    setModalOpen(false);
    setPinMode(true);
  };

  const cancelObservation = useCallback(() => {
    setPinMode(false);
    setModalOpen(false);
    setPendingPin(null);
  }, []);

  const onMapPick = (ll: [number, number]) => {
    setPendingPin(ll);
    setPinMode(false);
    setModalOpen(true);
  };

  const onSubmitted = (f: Feature<Point, ObservationProps>) => {
    setObservations((prev) => ({ ...prev, features: [f, ...prev.features] }));
    setLayers((l) => ({ ...l, reports: true }));
    cancelObservation();
    setToast(`${f.properties.issue_label} logged. Thank you!`);
  };

  useEffect(() => {
    if (!toast) return;
    const id = setTimeout(() => setToast(null), 4000);
    return () => clearTimeout(id);
  }, [toast]);

  useEffect(() => {
    if (!pinMode) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && cancelObservation();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [pinMode, cancelObservation]);

  // ------------------------------------------------------------ render
  return (
    <main className="relative h-[100dvh] w-screen overflow-hidden bg-atlantic-900">
      <MapView
        basemap={basemap}
        layers={layers}
        waterLevelFt={waterLevelFt}
        chokepoints={chokepoints}
        observations={observations}
        crests={crests}
        selectedTransectId={selectedTransect?.id ?? null}
        selectedLocationId={selectedLocationId}
        flyTarget={flyTarget}
        padding={padding}
        pinMode={pinMode}
        pendingPin={pendingPin}
        importedLayers={imported}
        importedVisibility={importedVis}
        onTransectClick={(t) => openTransect(t)}
        onChokepointClick={selectLocation}
        onMapPick={onMapPick}
        onPinMove={setPendingPin}
      />

      <div className="pointer-events-none absolute inset-0 flex flex-col gap-3 p-3">
        <TelemetryBar
          conditions={conditions}
          error={apiError}
          scenario={scenario}
          scenarioLevelFt={waterLevelFt}
          refreshing={refreshing}
          onRefresh={loadLive}
        />

        <div className="flex min-h-0 flex-1 items-start justify-between gap-3">
          <div className={`flex max-h-full min-h-0 ${dockOpen && !isDesktop ? "w-full" : ""}`}>
            <ControlDock
              open={dockOpen}
              onToggle={() => {
                setDockOpen((o) => !o);
                if (!isDesktop) setDrawerOpen(false);
              }}
            >
              <ScenarioPanel scenarioId={scenarioId} waterLevelFt={waterLevelFt} onChange={changeScenario} />
              <LayerPanel
                layers={layers}
                onToggle={(k) => setLayers((l) => ({ ...l, [k]: !l[k] }))}
                basemap={basemap}
                onBasemap={setBasemap}
                imported={imported}
                importedVisibility={importedVis}
                onToggleImported={(id) => setImportedVis((v) => ({ ...v, [id]: !v[id] }))}
                reportCount={observations.features.length}
              />
              <QuickJump
                chokepoints={chokepoints}
                waterLevelFt={waterLevelFt}
                selectedId={selectedLocationId}
                onSelect={selectLocation}
                onIsland={() => {
                  setSelectedLocationId(null);
                  fly(ISLAND_CENTER, ISLAND_ZOOM);
                }}
              >
                {selectedLocation && (
                  <RiskCard
                    location={selectedLocation}
                    summary={risk}
                    loading={riskLoading}
                    onClose={() => setSelectedLocationId(null)}
                    onSelectTransect={selectTransectById}
                  />
                )}
              </QuickJump>
            </ControlDock>
          </div>

          <div
            className={`flex max-h-[calc(100%-64px)] min-h-0 justify-end ${
              dockOpen && !isDesktop ? "hidden" : ""
            } ${drawerOpen && !isDesktop ? "w-full" : ""}`}
          >
            <AnalyticsDrawer
              open={drawerOpen}
              onToggle={() => {
                setDrawerOpen((o) => !o);
                if (!isDesktop) setDockOpen(false);
              }}
              tab={drawerTab}
              onTab={setDrawerTab}
              tides={tides}
              conditions={conditions}
              error={apiError}
              scenarioLevelFt={scenario.waterLevelFt}
              scenarioLabel={scenario.short}
              transect={selectedTransect}
              transects={transectProps}
              year={projectionYear}
              curve={curve}
              onYear={setProjectionYear}
              onCurve={setCurve}
              onSelectTransect={selectTransectById}
              onClearTransect={() => setSelectedTransect(null)}
            />
          </div>
        </div>
      </div>

      {/* Pin-drop banner */}
      {pinMode && (
        <div className="pointer-events-auto absolute left-1/2 top-24 z-30 flex -translate-x-1/2 animate-slide-up items-center gap-3 rounded-full border border-coral/60 bg-slate-900/90 py-2 pl-4 pr-2 text-[13px] text-white shadow-glass backdrop-blur-md">
          <MapPin className="h-4 w-4 text-coral" />
          Click the map where you made the observation
          <button type="button" onClick={cancelObservation} className="rounded-full p-1 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Cancel">
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Floating action button */}
      {!modalOpen && !pinMode && (
        <button
          type="button"
          onClick={startObservation}
          className="pointer-events-auto absolute bottom-5 right-5 z-20 flex items-center gap-2 rounded-full bg-coral px-5 py-3 text-[13.5px] font-semibold text-white shadow-[0_10px_30px_-8px_rgba(239,68,68,0.7)] ring-1 ring-white/20 transition hover:scale-[1.03] hover:bg-red-500 active:scale-[0.98]"
        >
          <Plus className="h-5 w-5" /> Log Storm Observation
        </button>
      )}

      {modalOpen && (
        <ObservationModal
          pin={pendingPin}
          onClose={cancelObservation}
          onRepick={() => {
            setModalOpen(false);
            setPinMode(true);
          }}
          onPinSet={(p) => {
            setPendingPin(p);
            fly(p, 16);
          }}
          onSubmitted={onSubmitted}
        />
      )}

      {toast && (
        <div className="pointer-events-none absolute bottom-24 left-1/2 z-50 flex -translate-x-1/2 animate-slide-up items-center gap-2 rounded-full border border-seafoam/50 bg-slate-900/95 px-4 py-2 text-[13px] text-white shadow-glass">
          <CheckCircle2 className="h-4 w-4 text-seafoam" /> {toast}
        </div>
      )}
    </main>
  );
}

/** Used only if the backend is unreachable, so the card still says something useful. */
function localRisk(loc: ChokepointProps, wl: number, scenario: string): RiskSummary {
  const level = riskLevel(wl, loc.threshold_ft_mllw);
  const margin = loc.threshold_ft_mllw - wl;
  const depth = Math.max(0, -margin);
  return {
    location_id: loc.id,
    name: loc.name,
    level,
    headline: depth > 0 ? `Flooded by about ${depth.toFixed(1)} ft` : `${margin.toFixed(1)} ft of freeboard`,
    summary: `Under ${scenario}, still water reaches ${wl.toFixed(1)} ft MLLW against a ${loc.threshold_ft_mllw.toFixed(1)} ft low point. ${
      depth > 0 ? loc.consequence : ""
    } (Offline estimate: backend unavailable.)`,
    water_level_ft: wl,
    threshold_ft: loc.threshold_ft_mllw,
    margin_ft: margin,
    depth_ft: depth,
    scenario,
    actions: loc.actions ?? [],
    nearby_transects: [],
  };
}
