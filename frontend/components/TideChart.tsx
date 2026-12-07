"use client";

import { useMemo, useState } from "react";
import {
  Area,
  CartesianGrid,
  ComposedChart,
  Line,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  type TooltipProps,
} from "recharts";
import { BarChart3, Table2 } from "lucide-react";
import type { TideResponse } from "@/lib/types";
import { dayTimeLabel, ft, signedFt } from "@/lib/format";

// Validated (dataviz validator, dark surface #111A33): lightness band, CVD separation and contrast all pass.
const SERIES = {
  predicted: { color: "#00a888", label: "Predicted tide" },
  combined: { color: "#338ced", label: "Tide + surge" },
  residual: { color: "#e24d8b", label: "Surge residual" },
} as const;

interface Props {
  tides: TideResponse;
  scenarioLevelFt: number | null;
  scenarioLabel: string;
}

interface Row {
  ts: number;
  predicted: number;
  combined: number;
  residual: number;
  kind: string;
}

export default function TideChart({ tides, scenarioLevelFt, scenarioLabel }: Props) {
  const [view, setView] = useState<"chart" | "table">("chart");
  const data: Row[] = useMemo(
    () =>
      tides.series.map((p) => ({
        ts: new Date(p.t).getTime(),
        predicted: p.predicted,
        combined: p.combined,
        residual: p.residual,
        kind: p.residual_kind,
      })),
    [tides],
  );
  const nowTs = new Date(tides.now).getTime();

  const [yMin, yMax] = useMemo(() => {
    const vals = data.flatMap((d) => [d.predicted, d.combined, d.residual]);
    const lo = Math.floor(Math.min(...vals, 0) - 0.3);
    const hi = Math.ceil(Math.max(...vals, 6.0, scenarioLevelFt ?? 0) + 0.6);
    return [lo, hi];
  }, [data, scenarioLevelFt]);

  const dayTicks = useMemo(() => {
    if (!data.length) return [];
    const ticks: number[] = [];
    const d = new Date(data[0].ts);
    d.setHours(d.getHours() < 12 ? 12 : 24, 0, 0, 0);
    while (d.getTime() <= data[data.length - 1].ts) {
      ticks.push(d.getTime());
      d.setHours(d.getHours() + 12);
    }
    return ticks;
  }, [data]);

  const upcoming = tides.high_lows.filter((h) => new Date(h.t).getTime() > nowTs).slice(0, 8);
  const residualNow = data.find((d) => d.ts >= nowTs)?.residual ?? 0;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {Object.values(SERIES).map((s) => (
            <span key={s.label} className="flex items-center gap-1.5 text-[11px] text-slate-300">
              <span
                className="h-0.5 w-4 rounded-full"
                style={{
                  background:
                    s.label === "Surge residual" ? `repeating-linear-gradient(90deg, ${s.color} 0 4px, transparent 4px 7px)` : s.color,
                }}
              />
              {s.label}
            </span>
          ))}
        </div>
        <div className="flex rounded-lg bg-atlantic-950/60 p-0.5">
          <button
            type="button"
            onClick={() => setView("chart")}
            className={`rounded-md p-1 ${view === "chart" ? "bg-atlantic-700 text-white" : "text-slate-500"}`}
            aria-label="Chart view"
          >
            <BarChart3 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            onClick={() => setView("table")}
            className={`rounded-md p-1 ${view === "table" ? "bg-atlantic-700 text-white" : "text-slate-500"}`}
            aria-label="Table view"
          >
            <Table2 className="h-3.5 w-3.5" />
          </button>
        </div>
      </div>

      {view === "chart" ? (
        <div className="h-[230px] w-full">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={data} margin={{ top: 10, right: 8, bottom: 0, left: -18 }}>
              <defs>
                <linearGradient id="predFill" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="0%" stopColor={SERIES.predicted.color} stopOpacity={0.35} />
                  <stop offset="100%" stopColor={SERIES.predicted.color} stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid stroke="#1E293B" strokeDasharray="2 4" vertical={false} />
              <XAxis
                dataKey="ts"
                type="number"
                scale="time"
                domain={["dataMin", "dataMax"]}
                ticks={dayTicks}
                tickFormatter={(v: number) => {
                  const d = new Date(v);
                  return d.getHours() === 0 ? d.toLocaleDateString([], { weekday: "short" }) : "noon";
                }}
                tick={{ fill: "#94A3B8", fontSize: 10 }}
                axisLine={{ stroke: "#334155" }}
                tickLine={false}
              />
              <YAxis
                domain={[yMin, yMax]}
                tick={{ fill: "#94A3B8", fontSize: 10 }}
                tickFormatter={(v: number) => `${v}′`}
                axisLine={false}
                tickLine={false}
                allowDecimals={false}
              />
              <Tooltip content={<ChartTooltip />} cursor={{ stroke: "#64748B", strokeWidth: 1 }} />

              <ReferenceLine y={tides.mhhw_ft} stroke="#475569" strokeDasharray="1 3" label={refLabel(`MHHW ${tides.mhhw_ft}′`, "#94A3B8")} />
              {tides.thresholds.map((t) => (
                <ReferenceLine
                  key={t.id}
                  y={t.ft_mllw}
                  stroke={t.ft_mllw >= 6 ? "#EF4444" : "#F59E0B"}
                  strokeDasharray="6 4"
                  strokeWidth={1.25}
                  label={refLabel(`${t.label} ${t.ft_mllw.toFixed(1)}′`, "#CBD5E1")}
                />
              ))}
              {scenarioLevelFt != null && (
                <ReferenceLine
                  y={scenarioLevelFt}
                  stroke="#F8FAFC"
                  strokeDasharray="2 2"
                  label={refLabel(`${scenarioLabel} ${scenarioLevelFt.toFixed(1)}′`, "#F8FAFC", "insideBottomLeft")}
                />
              )}
              <ReferenceLine x={nowTs} stroke="#CBD5E1" strokeWidth={1} label={{ value: "now", position: "insideTopLeft", fill: "#CBD5E1", fontSize: 10 }} />
              <ReferenceLine y={0} stroke="#334155" />

              <Area type="monotone" dataKey="predicted" stroke={SERIES.predicted.color} strokeWidth={2} fill="url(#predFill)" isAnimationActive={false} />
              <Line type="monotone" dataKey="residual" stroke={SERIES.residual.color} strokeWidth={2} strokeDasharray="4 3" dot={false} isAnimationActive={false} />
              <Line
                type="monotone"
                dataKey="combined"
                stroke={SERIES.combined.color}
                strokeWidth={2}
                dot={false}
                activeDot={{ r: 4, stroke: "#0B132B", strokeWidth: 2 }}
                isAnimationActive={false}
              />
            </ComposedChart>
          </ResponsiveContainer>
        </div>
      ) : (
        <div className="max-h-[230px] overflow-y-auto rounded-lg border border-slate-700/50 thin-scroll">
          <table className="num w-full text-left text-[11.5px]">
            <thead className="sticky top-0 bg-atlantic-900 text-[10px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-2.5 py-1.5 font-medium">Time</th>
                <th className="px-2.5 py-1.5 font-medium">Tide</th>
                <th className="px-2.5 py-1.5 text-right font-medium">Predicted</th>
                <th className="px-2.5 py-1.5 text-right font-medium">+ Surge</th>
              </tr>
            </thead>
            <tbody>
              {upcoming.map((h) => {
                const hours = (new Date(h.t).getTime() - nowTs) / 3_600_000;
                const combined = h.v + residualNow * Math.exp(-hours / 18);
                return (
                  <tr key={h.t} className="border-t border-slate-800 text-slate-300">
                    <td className="px-2.5 py-1.5">{dayTimeLabel(h.t)}</td>
                    <td className="px-2.5 py-1.5">{h.type === "H" ? "High" : "Low"}</td>
                    <td className="px-2.5 py-1.5 text-right">{ft(h.v, 2)}</td>
                    <td className="px-2.5 py-1.5 text-right text-white">{ft(combined, 2)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function refLabel(value: string, fill: string, position: "insideTopRight" | "insideBottomLeft" = "insideTopRight") {
  return { value, position, fill, fontSize: 9.5, fontWeight: 600 };
}

function ChartTooltip({ active, payload }: TooltipProps<number, string>) {
  if (!active || !payload?.length) return null;
  const row = payload[0].payload as Row;
  return (
    <div className="rounded-xl border border-slate-700/70 bg-slate-900/95 px-3 py-2 text-[11.5px] shadow-glass backdrop-blur">
      <div className="mb-1 font-semibold text-white">{dayTimeLabel(new Date(row.ts).toISOString())}</div>
      <TipRow color={SERIES.combined.color} label="Tide + surge" value={ft(row.combined, 2)} strong />
      <TipRow color={SERIES.predicted.color} label="Predicted" value={ft(row.predicted, 2)} />
      <TipRow color={SERIES.residual.color} label={`Residual (${row.kind})`} value={signedFt(row.residual, 2)} />
    </div>
  );
}

function TipRow({ color, label, value, strong }: { color: string; label: string; value: string; strong?: boolean }) {
  return (
    <div className="num flex items-center justify-between gap-4 text-slate-300">
      <span className="flex items-center gap-1.5">
        <span className="h-2 w-2 rounded-full" style={{ background: color }} />
        {label}
      </span>
      <span className={strong ? "font-semibold text-white" : ""}>{value}</span>
    </div>
  );
}
