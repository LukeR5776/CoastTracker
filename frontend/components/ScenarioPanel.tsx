"use client";

import { CloudLightning, Radio, TrendingUp } from "lucide-react";
import {
  MHHW_FT,
  NOAA_SCENARIOS,
  NOAA_YEARS,
  STORMTOOLS_SCENARIOS,
  getScenario,
  type Scenario,
  type ScenarioGroup,
  type SlrCurve,
} from "@/lib/scenarios";
import { ft } from "@/lib/format";

interface Props {
  scenarioId: string;
  waterLevelFt: number;
  onChange: (id: string) => void;
}

const GAUGE_MAX = 12;
const GAUGE_MARKS = [
  { v: MHHW_FT, label: "MHHW" },
  { v: 5.2, label: "Corn Neck" },
  { v: 6.0, label: "Pier" },
  { v: 9.5, label: "100-yr" },
];

export default function ScenarioPanel({ scenarioId, waterLevelFt, onChange }: Props) {
  const scenario = getScenario(scenarioId);
  const group = scenario.group;

  const stIndex = Math.max(0, STORMTOOLS_SCENARIOS.findIndex((s) => s.id === scenarioId));
  const noaa = scenario.group === "noaa" ? scenario : NOAA_SCENARIOS.find((s) => s.id === "noaa-2050-intermediate")!;
  const noaaYearIdx = Math.max(0, NOAA_YEARS.indexOf(noaa.year as (typeof NOAA_YEARS)[number]));
  const noaaCurve: SlrCurve = noaa.curve ?? "intermediate";

  const setGroup = (g: ScenarioGroup) => {
    if (g === group) return;
    if (g === "live") onChange("live");
    if (g === "stormtools") onChange(STORMTOOLS_SCENARIOS[stIndex].id);
    if (g === "noaa") onChange(noaa.id);
  };
  const setNoaa = (year: number, curve: SlrCurve) => onChange(`noaa-${year}-${curve}`);

  const tabs: { id: ScenarioGroup; label: string; icon: React.ReactNode }[] = [
    { id: "live", label: "Live", icon: <Radio className="h-3.5 w-3.5" /> },
    { id: "stormtools", label: "STORMTOOLS", icon: <CloudLightning className="h-3.5 w-3.5" /> },
    { id: "noaa", label: "NOAA SLR", icon: <TrendingUp className="h-3.5 w-3.5" /> },
  ];

  return (
    <section className="space-y-3">
      <h3 className="section-title">Scenario &amp; Sea Level Rise</h3>

      <div className="grid grid-cols-3 gap-1 rounded-xl bg-atlantic-950/60 p-1">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setGroup(t.id)}
            className={`flex items-center justify-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-semibold transition ${
              group === t.id ? "bg-atlantic-700 text-white shadow" : "text-slate-400 hover:text-slate-200"
            }`}
          >
            {t.icon}
            {t.label}
          </button>
        ))}
      </div>

      {group === "stormtools" && (
        <div className="space-y-2">
          <input
            type="range"
            min={0}
            max={STORMTOOLS_SCENARIOS.length - 1}
            step={1}
            value={stIndex}
            onChange={(e) => onChange(STORMTOOLS_SCENARIOS[Number(e.target.value)].id)}
            className="scrubber"
            aria-label="RI STORMTOOLS scenario"
          />
          <div className="flex justify-between text-[10px] font-medium text-slate-400">
            {STORMTOOLS_SCENARIOS.map((s, i) => (
              <button
                key={s.id}
                type="button"
                onClick={() => onChange(s.id)}
                className={`num transition ${i === stIndex ? "text-white" : "hover:text-slate-200"}`}
              >
                {s.short}
              </button>
            ))}
          </div>
        </div>
      )}

      {group === "noaa" && (
        <div className="space-y-2.5">
          <input
            type="range"
            min={0}
            max={NOAA_YEARS.length - 1}
            step={1}
            value={noaaYearIdx}
            onChange={(e) => setNoaa(NOAA_YEARS[Number(e.target.value)], noaaCurve)}
            className="scrubber"
            aria-label="Projection year"
          />
          <div className="flex justify-between text-[10px] font-medium text-slate-400">
            {NOAA_YEARS.map((y, i) => (
              <button
                key={y}
                type="button"
                onClick={() => setNoaa(y, noaaCurve)}
                className={`num ${i === noaaYearIdx ? "text-white" : "hover:text-slate-200"}`}
              >
                {y}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1.5">
            {(["intermediate", "high"] as SlrCurve[]).map((c) => (
              <button
                key={c}
                type="button"
                onClick={() => setNoaa(NOAA_YEARS[noaaYearIdx], c)}
                className={`chip ${noaaCurve === c ? "chip-on" : "chip-off"}`}
              >
                {c === "high" ? "High curve" : "Intermediate curve"}
              </button>
            ))}
          </div>
        </div>
      )}

      <ScenarioCard scenario={scenario} waterLevelFt={waterLevelFt} />
    </section>
  );
}

function ScenarioCard({ scenario, waterLevelFt }: { scenario: Scenario; waterLevelFt: number }) {
  const pct = Math.min(100, Math.max(0, (waterLevelFt / GAUGE_MAX) * 100));
  const color = waterLevelFt >= 6.0 ? "#EF4444" : waterLevelFt >= 5.2 - 0.75 ? "#F59E0B" : "#2EC4B6";
  return (
    <div className="glass-soft space-y-2.5 p-3">
      <div className="flex items-baseline justify-between gap-2">
        <div className="text-sm font-semibold text-white">{scenario.label}</div>
        <div className="num text-lg font-semibold" style={{ color }}>
          {ft(waterLevelFt)}
        </div>
      </div>
      <div className="relative h-2.5 rounded-full bg-atlantic-950/80">
        <div
          className="absolute inset-y-0 left-0 rounded-full transition-all duration-500"
          style={{ width: `${pct}%`, background: `linear-gradient(90deg, #1F9C90, ${color})` }}
        />
        {GAUGE_MARKS.map((m) => (
          <div key={m.label} className="absolute -top-0.5 h-3.5 w-px bg-slate-300/70" style={{ left: `${(m.v / GAUGE_MAX) * 100}%` }} />
        ))}
      </div>
      <div className="relative h-6 text-[9px] text-slate-500">
        {GAUGE_MARKS.map((m, i) => (
          <span
            key={m.label}
            className="absolute -translate-x-1/2 whitespace-nowrap"
            style={{ left: `${(m.v / GAUGE_MAX) * 100}%`, top: i % 2 ? 11 : 0 }}
          >
            {m.label}
          </span>
        ))}
      </div>
      <p className="text-[11.5px] leading-relaxed text-slate-400">
        {scenario.description} Still water {waterLevelFt >= MHHW_FT ? `${(waterLevelFt - MHHW_FT).toFixed(1)} ft above` : `${(MHHW_FT - waterLevelFt).toFixed(1)} ft below`}{" "}
        average high tide (MLLW datum).
      </p>
    </div>
  );
}
