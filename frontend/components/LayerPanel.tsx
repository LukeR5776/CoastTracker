"use client";

import { Construction, Database, Layers, MapPin, MessageSquareWarning, Mountain, Waves } from "lucide-react";
import type { Basemap, ImportedLayer, LayerVisibility } from "@/lib/types";

interface Props {
  layers: LayerVisibility;
  onToggle: (key: keyof LayerVisibility) => void;
  basemap: Basemap;
  onBasemap: (b: Basemap) => void;
  imported: ImportedLayer[];
  importedVisibility: Record<string, boolean>;
  onToggleImported: (id: string) => void;
  reportCount: number;
}

const LAYER_ROWS: { key: keyof LayerVisibility; label: string; hint: string; icon: React.ReactNode }[] = [
  { key: "chokepoints", label: "Road Chokepoints", hint: "Low points with MLLW flood thresholds", icon: <Construction className="h-4 w-4" /> },
  { key: "flood", label: "RI STORMTOOLS Flood Polygons", hint: "Filled when the scenario reaches each tier", icon: <Waves className="h-4 w-4" /> },
  { key: "transects", label: "ECSU/URI Bluff-to-Beach Transects", hint: "Click a line to inspect retreat", icon: <Mountain className="h-4 w-4" /> },
  { key: "reports", label: "Community Erosion Reports", hint: "Storm observations from residents", icon: <MessageSquareWarning className="h-4 w-4" /> },
];

const TIERS = [
  { label: "+1 ft", color: "#FCD34D" },
  { label: "+3 ft", color: "#F59E0B" },
  { label: "+5 ft", color: "#F97316" },
  { label: "100-yr", color: "#EF4444" },
];

const RATES = [
  { label: "≤ −2.5", color: "#EF4444" },
  { label: "−1.5", color: "#F97316" },
  { label: "−0.5", color: "#F59E0B" },
  { label: "0", color: "#94A3B8" },
  { label: "+0.8", color: "#2EC4B6" },
];

const CATEGORY_LABEL: Record<string, string> = {
  stormtools: "STORMTOOLS",
  slr: "NOAA SLR",
  transects: "Transects",
  other: "Other",
};

export default function LayerPanel({
  layers,
  onToggle,
  basemap,
  onBasemap,
  imported,
  importedVisibility,
  onToggleImported,
  reportCount,
}: Props) {
  return (
    <section className="space-y-3">
      <h3 className="section-title">
        <Layers className="h-3.5 w-3.5" /> Layers
      </h3>

      <div className="space-y-1.5">
        {LAYER_ROWS.map((row) => (
          <Toggle
            key={row.key}
            on={layers[row.key]}
            onClick={() => onToggle(row.key)}
            icon={row.icon}
            label={row.label}
            hint={row.key === "reports" ? `${reportCount} report${reportCount === 1 ? "" : "s"} · ${row.hint}` : row.hint}
          />
        ))}
      </div>

      {(layers.flood || layers.transects) && (
        <div className="glass-soft space-y-2 p-2.5">
          {layers.flood && (
            <div>
              <div className="stat-label mb-1">Inundation tier</div>
              <div className="flex flex-wrap gap-x-3 gap-y-1">
                {TIERS.map((t) => (
                  <span key={t.label} className="flex items-center gap-1.5 text-[11px] text-slate-300">
                    <span className="h-2.5 w-2.5 rounded-sm" style={{ background: t.color }} />
                    {t.label}
                  </span>
                ))}
              </div>
            </div>
          )}
          {layers.transects && (
            <div>
              <div className="stat-label mb-1">Shoreline change (ft/yr)</div>
              <div className="flex h-2 overflow-hidden rounded-full">
                {RATES.map((r) => (
                  <span key={r.label} className="flex-1" style={{ background: r.color }} />
                ))}
              </div>
              <div className="mt-0.5 flex justify-between text-[9.5px] text-slate-400">
                {RATES.map((r) => (
                  <span key={r.label} className="num">
                    {r.label}
                  </span>
                ))}
              </div>
              <div className="mt-1.5 flex items-center gap-3 text-[10.5px] text-slate-400">
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full border border-atlantic-900 bg-slate-100" /> crest today
                </span>
                <span className="flex items-center gap-1">
                  <span className="h-2 w-2 rounded-full border border-white bg-coral" /> projected crest
                </span>
              </div>
            </div>
          )}
        </div>
      )}

      {imported.length > 0 && (
        <div className="space-y-1.5">
          <div className="stat-label flex items-center gap-1.5">
            <Database className="h-3 w-3" /> Imported GIS layers
          </div>
          {imported.map((l) => (
            <Toggle
              key={l.id}
              on={!!importedVisibility[l.id]}
              onClick={() => onToggleImported(l.id)}
              icon={<MapPin className="h-4 w-4" />}
              label={l.name}
              hint={`${CATEGORY_LABEL[l.category] ?? l.category} · ${l.feature_count} features${
                l.trigger_ft_mllw != null ? ` · ${l.trigger_ft_mllw} ft MLLW` : ""
              }`}
            />
          ))}
        </div>
      )}

      <div>
        <div className="stat-label mb-1.5">Basemap</div>
        <div className="grid grid-cols-3 gap-1 rounded-xl bg-atlantic-950/60 p-1">
          {(["dark", "voyager", "satellite"] as Basemap[]).map((b) => (
            <button
              key={b}
              type="button"
              onClick={() => onBasemap(b)}
              className={`rounded-lg px-2 py-1.5 text-[11px] font-semibold capitalize transition ${
                basemap === b ? "bg-atlantic-700 text-white shadow" : "text-slate-400 hover:text-slate-200"
              }`}
            >
              {b === "satellite" ? "Hybrid" : b}
            </button>
          ))}
        </div>
      </div>
    </section>
  );
}

function Toggle({
  on,
  onClick,
  icon,
  label,
  hint,
}: {
  on: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  hint: string;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onClick}
      className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition ${
        on ? "border-seafoam/40 bg-seafoam/[0.07]" : "border-slate-700/60 bg-atlantic-900/40 hover:border-slate-600"
      }`}
    >
      <span className={on ? "text-seafoam" : "text-slate-500"}>{icon}</span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate text-[12.5px] font-medium ${on ? "text-white" : "text-slate-300"}`}>{label}</span>
        <span className="block truncate text-[10.5px] text-slate-400">{hint}</span>
      </span>
      <span className={`relative h-5 w-9 shrink-0 rounded-full transition ${on ? "bg-seafoam" : "bg-slate-700"}`}>
        <span
          className={`absolute top-0.5 h-4 w-4 rounded-full bg-white shadow transition-all ${on ? "left-[18px]" : "left-0.5"}`}
        />
      </span>
    </button>
  );
}
