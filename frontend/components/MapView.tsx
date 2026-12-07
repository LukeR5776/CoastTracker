"use client";

import { useEffect, useRef, useState } from "react";
import maplibregl from "maplibre-gl";
import type {
  ExpressionSpecification,
  FilterSpecification,
  GeoJSONSource,
  Map as MLMap,
  MapLayerMouseEvent,
  PaddingOptions,
  StyleSpecification,
} from "maplibre-gl";
import type { FeatureCollection, LineString, Point } from "geojson";
import type {
  Basemap,
  ChokepointFeature,
  FlyTarget,
  ImportedCategory,
  ImportedLayer,
  LayerVisibility,
  ObservationCollection,
  TransectProps,
} from "@/lib/types";
import { riskLevel } from "@/lib/scenarios";
import { ISSUE_COLORS, escapeHtml, relativeAge } from "@/lib/format";

export const ISLAND_CENTER: [number, number] = [-71.577, 41.172];
export const ISLAND_ZOOM = 12.6;

// CARTO's keyless basemaps are the GL (vector) styles. Their raster endpoints now return watermarked tiles.
const CARTO_DARK_MATTER = "https://basemaps.cartocdn.com/gl/dark-matter-gl-style/style.json";
const CARTO_VOYAGER = "https://basemaps.cartocdn.com/gl/voyager-gl-style/style.json";
const ESRI_IMAGERY = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}";

const BASEMAP_STYLE: Record<Basemap, string> = {
  dark: CARTO_DARK_MATTER,
  voyager: CARTO_VOYAGER,
  satellite: CARTO_DARK_MATTER, // labels only, laid over Esri imagery (see hybridize)
};

/** Our own sources; everything else in a style belongs to the basemap. */
const OVERLAY_SOURCE = /^(stormtools|transects|crests|reports|imp-.+)$/;
/** Overlay layers drawn beneath basemap labels so place names stay legible. */
const UNDER_LABELS = (id: string) => id.startsWith("flood-") || id.endsWith("-fill");

function hybridize(style: StyleSpecification): StyleSpecification {
  const labels = style.layers.filter((l) => l.type === "symbol");
  return {
    ...style,
    sources: {
      ...style.sources,
      "esri-imagery": {
        type: "raster",
        tiles: [ESRI_IMAGERY],
        tileSize: 256,
        maxzoom: 19,
        attribution: "Imagery &copy; Esri, Maxar, Earthstar Geographics",
      },
    },
    layers: [
      { id: "hybrid-background", type: "background", paint: { "background-color": "#0B132B" } },
      {
        id: "hybrid-imagery",
        type: "raster",
        source: "esri-imagery",
        paint: { "raster-saturation": -0.2, "raster-brightness-max": 0.85 },
      },
      ...labels,
    ],
  };
}

/** Carry our overlay sources/layers from the previous style into the next basemap style. */
function carryOverlays(prev: StyleSpecification | undefined, next: StyleSpecification): StyleSpecification {
  if (!prev) return next;
  const sources = { ...next.sources };
  Object.entries(prev.sources).forEach(([id, src]) => {
    if (OVERLAY_SOURCE.test(id)) sources[id] = src;
  });
  const overlay = prev.layers.filter((l) => "source" in l && typeof l.source === "string" && OVERLAY_SOURCE.test(l.source));
  const under = overlay.filter((l) => UNDER_LABELS(l.id));
  const over = overlay.filter((l) => !UNDER_LABELS(l.id));
  const firstSymbol = next.layers.findIndex((l) => l.type === "symbol");
  const cut = firstSymbol === -1 ? next.layers.length : firstSymbol;
  return {
    ...next,
    sources,
    layers: [...next.layers.slice(0, cut), ...under, ...next.layers.slice(cut), ...over],
  };
}

function firstSymbolId(map: MLMap): string | undefined {
  return map.getStyle().layers.find((l) => l.type === "symbol")?.id;
}

const GROUP_LAYERS: Record<Exclude<keyof LayerVisibility, "chokepoints">, string[]> = {
  flood: ["flood-fill", "flood-line-on", "flood-line-off"],
  transects: ["transects-casing", "transects-selected", "transects-line", "transects-hit", "crest-links", "crest-current", "crest-projected"],
  reports: ["reports-halo", "reports-circle"],
};

const TIER_COLOR: ExpressionSpecification = [
  "match",
  ["get", "tier"],
  "1ft", "#FCD34D",
  "3ft", "#F59E0B",
  "5ft", "#F97316",
  "100yr", "#EF4444",
  "#EF4444",
];

const RATE_COLOR: ExpressionSpecification = [
  "interpolate",
  ["linear"],
  ["to-number", ["get", "retreat_rate_ft_yr"], 0],
  -3.2, "#EF4444",
  -2.0, "#F97316",
  -0.8, "#F59E0B",
  0, "#94A3B8",
  0.8, "#2EC4B6",
];

const ISSUE_COLOR: ExpressionSpecification = [
  "match",
  ["get", "issue_type"],
  "bluff_slump", ISSUE_COLORS.bluff_slump,
  "dune_overwash", ISSUE_COLORS.dune_overwash,
  "staircase_trail_damage", ISSUE_COLORS.staircase_trail_damage,
  "road_flooding", ISSUE_COLORS.road_flooding,
  "#E2E8F0",
];

const IMPORTED_COLOR: Record<ImportedCategory, string> = {
  stormtools: "#F97316",
  slr: "#38BDF8",
  transects: "#A78BFA",
  other: "#E2E8F0",
};

const trigger = (): ExpressionSpecification => ["to-number", ["get", "trigger_ft_mllw"], 99];
const reached = (level: number): FilterSpecification => ["<=", trigger(), level];
const notReached = (level: number): FilterSpecification => [">", trigger(), level];

interface Props {
  basemap: Basemap;
  layers: LayerVisibility;
  waterLevelFt: number;
  chokepoints: ChokepointFeature[];
  observations: ObservationCollection;
  crests: FeatureCollection<Point | LineString>;
  selectedTransectId: string | null;
  selectedLocationId: string | null;
  flyTarget: FlyTarget | null;
  padding: PaddingOptions;
  pinMode: boolean;
  pendingPin: [number, number] | null;
  importedLayers: ImportedLayer[];
  importedVisibility: Record<string, boolean>;
  onTransectClick: (t: TransectProps) => void;
  onChokepointClick: (id: string) => void;
  onMapPick: (lngLat: [number, number]) => void;
  onPinMove: (lngLat: [number, number]) => void;
}

export default function MapView(props: Props) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MLMap | null>(null);
  const [ready, setReady] = useState(false);
  const markersRef = useRef<Map<string, { marker: maplibregl.Marker; el: HTMLButtonElement; threshold: number }>>(new Map());
  const pinRef = useRef<maplibregl.Marker | null>(null);
  const importedRef = useRef<Map<string, string[]>>(new Map());
  const popupRef = useRef<maplibregl.Popup | null>(null);

  // Keep latest callbacks / modes in refs so map handlers registered once always see fresh values.
  const cb = useRef(props);
  cb.current = props;

  // ---------------------------------------------------------------- init
  useEffect(() => {
    if (!containerRef.current) return;
    const map = new maplibregl.Map({
      container: containerRef.current,
      style: CARTO_DARK_MATTER,
      center: ISLAND_CENTER,
      zoom: ISLAND_ZOOM,
      minZoom: 9,
      maxZoom: 19,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    mapRef.current = map;
    map.touchZoomRotate.disableRotation();
    const markers = markersRef.current;
    const imported = importedRef.current;

    map.on("load", () => {
      const labels = firstSymbolId(map);
      map.addSource("stormtools", { type: "geojson", data: "/data/stormtools_zones.geojson" });
      map.addSource("transects", { type: "geojson", data: "/data/ecsu_uri_transects.geojson", promoteId: "id" });
      map.addSource("crests", { type: "geojson", data: { type: "FeatureCollection", features: [] } });
      map.addSource("reports", { type: "geojson", data: { type: "FeatureCollection", features: [] }, promoteId: "id" });

      map.addLayer({
        id: "flood-fill",
        type: "fill",
        source: "stormtools",
        layout: { "fill-sort-key": ["-", 0, trigger()] },
        paint: { "fill-color": TIER_COLOR, "fill-opacity": 0.03 },
      }, labels);
      map.addLayer({
        id: "flood-line-off",
        type: "line",
        source: "stormtools",
        filter: notReached(-99),
        paint: { "line-color": TIER_COLOR, "line-width": 1, "line-opacity": 0.45, "line-dasharray": [2, 2] },
      }, labels);
      map.addLayer({
        id: "flood-line-on",
        type: "line",
        source: "stormtools",
        filter: reached(-99),
        paint: { "line-color": TIER_COLOR, "line-width": 1.6, "line-opacity": 0.95 },
      }, labels);

      map.addLayer({
        id: "transects-casing",
        type: "line",
        source: "transects",
        layout: { "line-cap": "round" },
        paint: { "line-color": "#020617", "line-width": 6, "line-opacity": 0.55 },
      });
      map.addLayer({
        id: "transects-selected",
        type: "line",
        source: "transects",
        filter: ["==", ["get", "id"], ""],
        layout: { "line-cap": "round" },
        paint: { "line-color": "#F8FAFC", "line-width": 9, "line-opacity": 0.85, "line-blur": 2 },
      });
      map.addLayer({
        id: "transects-line",
        type: "line",
        source: "transects",
        layout: { "line-cap": "round" },
        paint: {
          "line-color": RATE_COLOR,
          "line-width": ["case", ["boolean", ["feature-state", "hover"], false], 5, 3],
        },
      });
      map.addLayer({
        id: "transects-hit",
        type: "line",
        source: "transects",
        paint: { "line-color": "#000", "line-width": 18, "line-opacity": 0 },
      });
      map.addLayer({
        id: "crest-links",
        type: "line",
        source: "crests",
        filter: ["==", ["get", "kind"], "link"],
        paint: {
          "line-color": ["case", [">", ["get", "rate"], 0], "#2EC4B6", "#EF4444"],
          "line-width": 2,
          "line-dasharray": [1, 1.2],
        },
      });
      map.addLayer({
        id: "crest-current",
        type: "circle",
        source: "crests",
        filter: ["==", ["get", "kind"], "current"],
        paint: { "circle-radius": 3.5, "circle-color": "#F8FAFC", "circle-stroke-color": "#0B132B", "circle-stroke-width": 1.5 },
      });
      map.addLayer({
        id: "crest-projected",
        type: "circle",
        source: "crests",
        filter: ["==", ["get", "kind"], "projected"],
        paint: {
          "circle-radius": 5,
          "circle-color": ["case", [">", ["get", "rate"], 0], "#2EC4B6", "#EF4444"],
          "circle-stroke-color": "#F8FAFC",
          "circle-stroke-width": 1.5,
        },
      });

      map.addLayer({
        id: "reports-halo",
        type: "circle",
        source: "reports",
        paint: { "circle-radius": 13, "circle-color": ISSUE_COLOR, "circle-opacity": 0.22, "circle-blur": 0.4 },
      });
      map.addLayer({
        id: "reports-circle",
        type: "circle",
        source: "reports",
        paint: { "circle-radius": 6, "circle-color": ISSUE_COLOR, "circle-stroke-color": "#F8FAFC", "circle-stroke-width": 2 },
      });

      // ------------------------------------------------ interaction
      let hoveredTransect: string | number | undefined;
      map.on("mousemove", "transects-hit", (e: MapLayerMouseEvent) => {
        if (cb.current.pinMode) return;
        map.getCanvas().style.cursor = "pointer";
        const id = e.features?.[0]?.id;
        if (id === hoveredTransect) return;
        if (hoveredTransect !== undefined) map.setFeatureState({ source: "transects", id: hoveredTransect }, { hover: false });
        hoveredTransect = id;
        if (id !== undefined) map.setFeatureState({ source: "transects", id }, { hover: true });
      });
      map.on("mouseleave", "transects-hit", () => {
        if (!cb.current.pinMode) map.getCanvas().style.cursor = "";
        if (hoveredTransect !== undefined) map.setFeatureState({ source: "transects", id: hoveredTransect }, { hover: false });
        hoveredTransect = undefined;
      });
      map.on("click", "transects-hit", (e: MapLayerMouseEvent) => {
        if (cb.current.pinMode) return;
        const f = e.features?.[0];
        if (f) cb.current.onTransectClick(f.properties as unknown as TransectProps);
      });

      map.on("mouseenter", "reports-circle", () => {
        if (!cb.current.pinMode) map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "reports-circle", () => {
        if (!cb.current.pinMode) map.getCanvas().style.cursor = "";
      });
      map.on("click", "reports-circle", (e: MapLayerMouseEvent) => {
        if (cb.current.pinMode) return;
        const f = e.features?.[0];
        if (!f || f.geometry.type !== "Point") return;
        const p = f.properties as Record<string, unknown>;
        const color = ISSUE_COLORS[String(p.issue_type)] ?? "#E2E8F0";
        const photo = p.photo_url && p.photo_url !== "null" ? String(p.photo_url) : null;
        const html = `
          <div style="max-width:240px;font-family:inherit">
            <div style="display:flex;align-items:center;gap:6px;margin-bottom:6px">
              <span style="width:8px;height:8px;border-radius:99px;background:${color}"></span>
              <strong style="font-size:13px">${escapeHtml(String(p.issue_label ?? "Observation"))}</strong>
            </div>
            ${photo ? `<img src="${escapeHtml(photo)}" alt="" style="width:100%;border-radius:10px;margin-bottom:6px;max-height:150px;object-fit:cover"/>` : ""}
            <p style="font-size:12px;line-height:1.45;color:#cbd5e1;margin:0 0 6px">${escapeHtml(String(p.notes || "No notes"))}</p>
            <div style="font-size:10.5px;color:#94a3b8">${escapeHtml(relativeAge(String(p.created_at)))}${
              p.reporter && p.reporter !== "null" ? ` · ${escapeHtml(String(p.reporter))}` : ""
            }</div>
          </div>`;
        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ offset: 12, maxWidth: "260px" })
          .setLngLat(f.geometry.coordinates as [number, number])
          .setHTML(html)
          .addTo(map);
      });

      map.on("click", (e) => {
        if (cb.current.pinMode) cb.current.onMapPick([e.lngLat.lng, e.lngLat.lat]);
      });

      setReady(true);
    });

    return () => {
      markers.forEach(({ marker }) => marker.remove());
      markers.clear();
      imported.clear();
      pinRef.current?.remove();
      pinRef.current = null;
      map.remove();
      mapRef.current = null;
      setReady(false);
    };
  }, []);

  const map = mapRef.current;
  const {
    basemap,
    layers,
    waterLevelFt,
    chokepoints,
    observations,
    crests,
    selectedTransectId,
    selectedLocationId,
    flyTarget,
    pinMode,
    pendingPin,
    importedLayers,
    importedVisibility,
  } = props;

  // ---------------------------------------------------------------- basemap
  const basemapRef = useRef<Basemap>("dark");
  useEffect(() => {
    if (!ready || !map || basemapRef.current === basemap) return;
    basemapRef.current = basemap;
    map.setStyle(BASEMAP_STYLE[basemap], {
      diff: false,
      transformStyle: (prev, next) => carryOverlays(prev, basemap === "satellite" ? hybridize(next) : next),
    });
  }, [ready, map, basemap]);

  // ---------------------------------------------------------------- layer toggles
  useEffect(() => {
    if (!ready || !map) return;
    (Object.keys(GROUP_LAYERS) as (keyof typeof GROUP_LAYERS)[]).forEach((g) =>
      GROUP_LAYERS[g].forEach((id) => map.setLayoutProperty(id, "visibility", layers[g] ? "visible" : "none")),
    );
    markersRef.current.forEach(({ el }) => (el.style.display = layers.chokepoints ? "" : "none"));
  }, [ready, map, layers]);

  // ---------------------------------------------------------------- water level → flood polygons + chokepoints
  useEffect(() => {
    if (!ready || !map) return;
    map.setPaintProperty("flood-fill", "fill-opacity", ["case", reached(waterLevelFt), 0.34, 0.03] as ExpressionSpecification);
    map.setFilter("flood-line-on", reached(waterLevelFt));
    map.setFilter("flood-line-off", notReached(waterLevelFt));
    importedRef.current.forEach((layerIds) =>
      layerIds.forEach((lid) => {
        if (lid.endsWith("-fill") && map.getLayer(lid)) {
          map.setPaintProperty(lid, "fill-opacity", [
            "case",
            ["has", "trigger_ft_mllw"],
            ["case", reached(waterLevelFt), 0.4, 0.04],
            0.3,
          ] as ExpressionSpecification);
        }
      }),
    );
    markersRef.current.forEach(({ el, threshold }) => (el.dataset.level = riskLevel(waterLevelFt, threshold)));
  }, [ready, map, waterLevelFt, importedLayers]);

  // ---------------------------------------------------------------- chokepoint markers
  useEffect(() => {
    if (!ready || !map) return;
    markersRef.current.forEach(({ marker }) => marker.remove());
    markersRef.current.clear();
    chokepoints.forEach((f) => {
      const p = f.properties;
      const el = document.createElement("button");
      el.type = "button";
      el.className = "chokepoint-marker";
      el.setAttribute("aria-label", `${p.name}: flood threshold ${p.threshold_ft_mllw} ft MLLW`);
      el.innerHTML = `<span class="ring"></span><span class="dot"></span><span class="label">${escapeHtml(p.short_name)}</span>`;
      el.addEventListener("click", (ev) => {
        ev.stopPropagation();
        if (cb.current.pinMode) {
          cb.current.onMapPick(f.geometry.coordinates as [number, number]);
          return;
        }
        cb.current.onChokepointClick(p.id);
      });
      const marker = new maplibregl.Marker({ element: el, anchor: "left", offset: [-7, 0] })
        .setLngLat(f.geometry.coordinates as [number, number])
        .addTo(map);
      markersRef.current.set(p.id, { marker, el, threshold: p.threshold_ft_mllw });
    });
    // Re-apply state for freshly created markers.
    markersRef.current.forEach(({ el, threshold }, id) => {
      el.dataset.level = riskLevel(cb.current.waterLevelFt, threshold);
      el.dataset.selected = String(id === cb.current.selectedLocationId);
      el.style.display = cb.current.layers.chokepoints ? "" : "none";
    });
  }, [ready, map, chokepoints]);

  useEffect(() => {
    markersRef.current.forEach(({ el }, id) => (el.dataset.selected = String(id === selectedLocationId)));
  }, [selectedLocationId]);

  // ---------------------------------------------------------------- data sources
  useEffect(() => {
    if (!ready || !map) return;
    (map.getSource("reports") as GeoJSONSource | undefined)?.setData(observations);
  }, [ready, map, observations]);

  useEffect(() => {
    if (!ready || !map) return;
    (map.getSource("crests") as GeoJSONSource | undefined)?.setData(crests);
  }, [ready, map, crests]);

  useEffect(() => {
    if (!ready || !map) return;
    map.setFilter("transects-selected", ["==", ["get", "id"], selectedTransectId ?? ""]);
  }, [ready, map, selectedTransectId]);

  // ---------------------------------------------------------------- camera
  useEffect(() => {
    if (!ready || !map || !flyTarget) return;
    map.flyTo({ center: flyTarget.center, zoom: flyTarget.zoom, padding: cb.current.padding, speed: 1.4, curve: 1.5, essential: true });
  }, [ready, map, flyTarget]);

  // ---------------------------------------------------------------- pin mode
  useEffect(() => {
    if (!ready || !map) return;
    map.getCanvas().style.cursor = pinMode ? "crosshair" : "";
  }, [ready, map, pinMode]);

  useEffect(() => {
    if (!ready || !map) return;
    if (!pendingPin) {
      pinRef.current?.remove();
      pinRef.current = null;
      return;
    }
    if (!pinRef.current) {
      const el = document.createElement("div");
      el.innerHTML = `<svg width="34" height="44" viewBox="0 0 34 44" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M17 43C17 43 32 27.5 32 17A15 15 0 0 0 2 17C2 27.5 17 43 17 43Z" fill="#EF4444" stroke="#F8FAFC" stroke-width="2.5"/>
        <circle cx="17" cy="17" r="5.5" fill="#F8FAFC"/></svg>`;
      el.style.cursor = "grab";
      pinRef.current = new maplibregl.Marker({ element: el, anchor: "bottom", draggable: true })
        .setLngLat(pendingPin)
        .addTo(map);
      pinRef.current.on("dragend", () => {
        const ll = pinRef.current?.getLngLat();
        if (ll) cb.current.onPinMove([ll.lng, ll.lat]);
      });
    } else {
      pinRef.current.setLngLat(pendingPin);
    }
  }, [ready, map, pendingPin]);

  // ---------------------------------------------------------------- imported GIS layers
  useEffect(() => {
    if (!ready || !map) return;
    importedLayers.forEach((layer) => {
      if (importedRef.current.has(layer.id)) return;
      const src = `imp-${layer.id}`;
      const color = IMPORTED_COLOR[layer.category] ?? IMPORTED_COLOR.other;
      map.addSource(src, { type: "geojson", data: layer.file });
      const ids: string[] = [];
      const before = map.getLayer("transects-casing") ? "transects-casing" : undefined;
      if (layer.geometry_type === "Polygon") {
        map.addLayer(
          {
            id: `${src}-fill`,
            type: "fill",
            source: src,
            paint: {
              "fill-color": color,
              "fill-opacity": [
                "case",
                ["has", "trigger_ft_mllw"],
                ["case", reached(cb.current.waterLevelFt), 0.4, 0.04],
                0.3,
              ] as ExpressionSpecification,
            },
          },
          before,
        );
        map.addLayer({ id: `${src}-line`, type: "line", source: src, paint: { "line-color": color, "line-width": 1.2 } }, before);
        ids.push(`${src}-fill`, `${src}-line`);
      } else if (layer.geometry_type === "LineString") {
        const lineColor: ExpressionSpecification | string =
          layer.category === "transects" ? (["case", ["has", "retreat_rate_ft_yr"], RATE_COLOR, color] as ExpressionSpecification) : color;
        map.addLayer({ id: `${src}-line`, type: "line", source: src, paint: { "line-color": lineColor, "line-width": 2.5 } });
        ids.push(`${src}-line`);
        if (layer.category === "transects") {
          map.addLayer({ id: `${src}-hit`, type: "line", source: src, paint: { "line-color": "#000", "line-width": 16, "line-opacity": 0 } });
          ids.push(`${src}-hit`);
          map.on("click", `${src}-hit`, (e: MapLayerMouseEvent) => {
            if (cb.current.pinMode) return;
            const p = e.features?.[0]?.properties as unknown as TransectProps | undefined;
            if (p && p.retreat_rate_ft_yr != null) cb.current.onTransectClick(p);
          });
          map.on("mouseenter", `${src}-hit`, () => (map.getCanvas().style.cursor = "pointer"));
          map.on("mouseleave", `${src}-hit`, () => (map.getCanvas().style.cursor = cb.current.pinMode ? "crosshair" : ""));
        }
      } else {
        map.addLayer({
          id: `${src}-circle`,
          type: "circle",
          source: src,
          paint: { "circle-radius": 5, "circle-color": color, "circle-stroke-color": "#0B132B", "circle-stroke-width": 1.5 },
        });
        ids.push(`${src}-circle`);
      }
      importedRef.current.set(layer.id, ids);
    });
  }, [ready, map, importedLayers]);

  useEffect(() => {
    if (!ready || !map) return;
    importedRef.current.forEach((ids, layerId) =>
      ids.forEach((lid) => {
        if (map.getLayer(lid)) map.setLayoutProperty(lid, "visibility", importedVisibility[layerId] ? "visible" : "none");
      }),
    );
  }, [ready, map, importedVisibility, importedLayers]);

  return <div ref={containerRef} className="absolute inset-0 h-full w-full" aria-label="Block Island coastal risk map" />;
}
