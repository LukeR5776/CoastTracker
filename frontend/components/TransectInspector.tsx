"use client";

import { useMemo } from "react";
import { CartesianGrid, Line, LineChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { ArrowUp, Info, Mountain, Ruler, X } from "lucide-react";
import type { TransectProps } from "@/lib/types";
import { projectCrest, compass, FT_TO_M } from "@/lib/geo";
import { slrSinceBaseline, type SlrCurve } from "@/lib/scenarios";
import { rate, rateColor } from "@/lib/format";

interface Props {
  transect: TransectProps | null;
  transects: TransectProps[];
  year: number;
  curve: SlrCurve;
  onYear: (y: number) => void;
  onCurve: (c: SlrCurve) => void;
  onSelect: (id: string) => void;
  onClear: () => void;
}

const LINEAR = "#338ced";
const ACCEL = "#e76624";
const SEGMENT_LABEL: Record<string, string> = {
  mohegan: "Mohegan Bluffs",
  ballards: "Ballard's Beach",
  crescent: "Crescent Beach",
  north: "North Light / Sandy Point",
};

export default function TransectInspector({ transect, transects, year, curve, onYear, onCurve, onSelect, onClear }: Props) {
  if (!transect) {
    const sorted = [...transects].sort((a, b) => a.retreat_rate_ft_yr - b.retreat_rate_ft_yr);
    return (
      <div className="space-y-3">
        <div className="flex gap-2 rounded-xl border border-slate-700/60 bg-atlantic-900/50 p-3 text-[12px] text-slate-300">
          <Info className="mt-0.5 h-4 w-4 shrink-0 text-seafoam" />
          Click any monitoring transect on the map (or pick one below) to see its retreat rate, bluff height, sediment
          drift and projected crest position.
        </div>
        <div className="space-y-1">
          {sorted.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => onSelect(t.id)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-atlantic-800/70"
            >
              <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: rateColor(t.retreat_rate_ft_yr) }} />
              <span className="num w-12 shrink-0 text-[11px] font-semibold text-slate-400">{t.id}</span>
              <span className="min-w-0 flex-1 truncate text-[12px] text-slate-200">{t.name}</span>
              <span className="num text-[11.5px] text-slate-300">{rate(t.retreat_rate_ft_yr)}</span>
            </button>
          ))}
        </div>
      </div>
    );
  }

  return <Detail transect={transect} year={year} curve={curve} onYear={onYear} onCurve={onCurve} onClear={onClear} />;
}

function Detail({
  transect: t,
  year,
  curve,
  onYear,
  onCurve,
  onClear,
}: {
  transect: TransectProps;
  year: number;
  curve: SlrCurve;
  onYear: (y: number) => void;
  onCurve: (c: SlrCurve) => void;
  onClear: () => void;
}) {
  const r = Number(t.retreat_rate_ft_yr);
  const p = projectCrest(t, year, curve);
  const eroding = r < 0;
  const baseline = Number(t.baseline_year) || 2024;

  const series = useMemo(() => {
    const out: { year: number; linear: number; accelerated: number }[] = [];
    for (let y = baseline; y <= 2100; y += 4) {
      const pr = projectCrest(t, y, curve);
      out.push({ year: y, linear: round1(pr.linearShiftFt), accelerated: round1(pr.acceleratedShiftFt) });
    }
    return out;
  }, [t, curve, baseline]);

  return (
    <div className="space-y-3">
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="num text-[10.5px] font-semibold uppercase tracking-wider text-slate-400">
            {t.id} · {SEGMENT_LABEL[t.segment ?? ""] ?? t.segment ?? "Imported transect"}
          </div>
          <div className="text-[15px] font-semibold text-white">{t.name}</div>
        </div>
        <button type="button" onClick={onClear} className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Back to transect list">
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="glass-soft flex items-center gap-3 p-3">
        <div className="flex h-11 w-11 items-center justify-center rounded-xl" style={{ background: `${rateColor(r)}22` }}>
          <Mountain className="h-5 w-5" style={{ color: rateColor(r) }} />
        </div>
        <div>
          <div className="stat-label">Historical shoreline change{t.record_period ? ` · ${t.record_period}` : ""}</div>
          <div className="num text-xl font-semibold text-white">
            {rate(r)}
            {t.rate_uncertainty_ft_yr != null && <span className="ml-1 text-xs font-normal text-slate-400">± {t.rate_uncertainty_ft_yr}</span>}
          </div>
          <div className="text-[11px] text-slate-400">{eroding ? "Retreating landward (erosion)" : r > 0 ? "Building seaward (accretion)" : "Stable"}</div>
        </div>
      </div>

      <div className="grid grid-cols-3 gap-1.5">
        <Tile label={t.feature_type === "bluff" ? "Bluff height" : "Crest height"} value={t.bluff_height_ft != null ? `${t.bluff_height_ft} ft` : "--"} />
        <Tile label="Beach width" value={t.beach_width_ft != null ? `${t.beach_width_ft} ft` : "--"} />
        <Tile label="Type" value={t.feature_type ? cap(t.feature_type) : "--"} />
      </div>

      {(t.sediment_direction || t.sediment_note) && (
        <div className="flex gap-3 rounded-xl border border-slate-700/60 bg-atlantic-900/50 p-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full border border-seafoam/40 bg-seafoam/10">
            <ArrowUp className="h-5 w-5 text-seafoam" style={{ transform: `rotate(${t.sediment_direction_deg ?? 0}deg)` }} />
          </div>
          <div className="min-w-0">
            <div className="stat-label">Sediment transport · toward {compass(t.sediment_direction_deg)}</div>
            <div className="text-[12.5px] font-medium text-white">{t.sediment_direction}</div>
            {t.sediment_note && <p className="mt-0.5 text-[11.5px] leading-relaxed text-slate-400">{t.sediment_note}</p>}
          </div>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <div className="section-title">
            <Ruler className="h-3.5 w-3.5" /> Crest projection
          </div>
          <div className="num text-sm font-semibold text-white">{year}</div>
        </div>
        <input
          type="range"
          min={Math.max(2025, baseline + 1)}
          max={2100}
          step={1}
          value={year}
          onChange={(e) => onYear(Number(e.target.value))}
          className="scrubber"
          aria-label="Projection year"
        />
        <div className="grid grid-cols-2 gap-1.5">
          {(["intermediate", "high"] as SlrCurve[]).map((c) => (
            <button key={c} type="button" onClick={() => onCurve(c)} className={`chip ${curve === c ? "chip-on" : "chip-off"}`}>
              NOAA {c === "high" ? "High" : "Intermediate"}
            </button>
          ))}
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <Projection
            color={LINEAR}
            label="Historical rate"
            shiftFt={p.linearShiftFt}
            note={`${p.years} yr × ${rate(r)}`}
          />
          <Projection
            color={ACCEL}
            label="SLR-accelerated"
            shiftFt={p.acceleratedShiftFt}
            note={`+${slrSinceBaseline(curve, year).toFixed(1)} ft SLR since ${baseline}`}
          />
        </div>

        <div className="h-[130px]">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={series} margin={{ top: 6, right: 6, bottom: 0, left: -18 }}>
              <CartesianGrid stroke="#1E293B" strokeDasharray="2 4" vertical={false} />
              <XAxis dataKey="year" tick={{ fill: "#94A3B8", fontSize: 10 }} tickLine={false} axisLine={{ stroke: "#334155" }} ticks={[2030, 2050, 2075, 2100]} type="number" domain={["dataMin", "dataMax"]} />
              <YAxis tick={{ fill: "#94A3B8", fontSize: 10 }} tickLine={false} axisLine={false} tickFormatter={(v: number) => `${v}′`} />
              <Tooltip
                contentStyle={{ background: "rgba(15,23,42,0.95)", border: "1px solid #334155", borderRadius: 10, fontSize: 11 }}
                labelStyle={{ color: "#F8FAFC", fontWeight: 600 }}
                itemStyle={{ color: "#CBD5E1" }}
                formatter={(v: number, name: string) => [`${v.toFixed(0)} ft ${v >= 0 ? "landward" : "seaward"}`, name === "linear" ? "Historical rate" : "SLR-accelerated"]}
              />
              <ReferenceLine x={year} stroke="#CBD5E1" strokeDasharray="2 2" />
              <Line type="monotone" dataKey="linear" stroke={LINEAR} strokeWidth={2} dot={false} isAnimationActive={false} />
              <Line type="monotone" dataKey="accelerated" stroke={ACCEL} strokeWidth={2} dot={false} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
        </div>
        <p className="text-[10.5px] leading-relaxed text-slate-500">
          Crest movement in feet (positive = landward). The accelerated case scales erosion by +35% per foot of sea level
          rise, a planning heuristic and not a site-specific model. {t.source}
        </p>
      </div>
    </div>
  );
}

function Projection({ color, label, shiftFt, note }: { color: string; label: string; shiftFt: number; note: string }) {
  const landward = shiftFt >= 0;
  return (
    <div className="rounded-xl border border-slate-700/60 bg-atlantic-950/50 p-2.5">
      <div className="flex items-center gap-1.5 text-[10.5px] text-slate-400">
        <span className="h-0.5 w-3 rounded-full" style={{ background: color }} />
        {label}
      </div>
      <div className="num text-lg font-semibold text-white">{Math.abs(shiftFt).toFixed(0)} ft</div>
      <div className="num text-[10.5px] text-slate-400">
        {landward ? "landward" : "seaward"} · {(Math.abs(shiftFt) * FT_TO_M).toFixed(0)} m
      </div>
      <div className="num mt-0.5 text-[10px] text-slate-500">{note}</div>
    </div>
  );
}

function Tile({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg bg-atlantic-950/50 px-2 py-1.5">
      <div className="stat-label">{label}</div>
      <div className="num text-[13px] font-semibold text-white">{value}</div>
    </div>
  );
}

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);
const round1 = (v: number) => Math.round(v * 10) / 10;
