"use client";

import { useEffect, useState } from "react";
import { Activity, ArrowDown, ArrowUp, Clock, Navigation, RefreshCw, Waves, WifiOff } from "lucide-react";
import type { Conditions } from "@/lib/types";
import { STATUS_STYLE, countdown, ft, signedFt, timeLabel } from "@/lib/format";
import { compass } from "@/lib/geo";
import type { Scenario } from "@/lib/scenarios";

interface Props {
  conditions: Conditions | null;
  error: string | null;
  scenario: Scenario;
  scenarioLevelFt: number;
  refreshing: boolean;
  onRefresh: () => void;
}

export default function TelemetryBar({ conditions, error, scenario, scenarioLevelFt, refreshing, onRefresh }: Props) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const status = conditions?.status;
  const style = STATUS_STYLE[status?.level ?? "normal"];
  const sources = conditions ? Object.values(conditions.source) : [];
  const degraded = sources.some((s) => s !== "live");

  return (
    <header className="glass pointer-events-auto flex items-stretch gap-1 overflow-x-auto px-2 py-2 thin-scroll md:gap-2 md:px-3">
      {/* Brand */}
      <div className="hidden shrink-0 items-center gap-2.5 pr-2 lg:flex">
        <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-gradient-to-br from-seafoam/30 to-atlantic-600/40 ring-1 ring-seafoam/40">
          <Waves className="h-5 w-5 text-seafoam" />
        </div>
        <div className="leading-tight">
          <div className="text-[13px] font-semibold tracking-tight text-white">Block Island</div>
          <div className="text-[10px] uppercase tracking-[0.16em] text-slate-400">Coastal Risk &amp; Bluff Explorer</div>
        </div>
      </div>

      <Divider className="hidden lg:block" />

      {/* Status badge */}
      <div
        className={`group relative flex shrink-0 items-center gap-2 rounded-xl border px-3 ${style.ring} ${style.bg}`}
        title={status?.reasons.join("\n")}
      >
        <span className="relative flex h-2.5 w-2.5">
          {status && status.level !== "normal" && (
            <span className={`absolute inline-flex h-full w-full animate-ping rounded-full opacity-70 ${style.dot}`} />
          )}
          <span className={`relative inline-flex h-2.5 w-2.5 rounded-full ${style.dot}`} />
        </span>
        <div className="leading-tight">
          <div className="stat-label">Island Status</div>
          <div className={`text-sm font-semibold ${style.text}`}>{status?.label ?? (error ? "Offline" : "Loading…")}</div>
        </div>
        {status && (
          <div className="pointer-events-none absolute left-0 top-full z-50 mt-2 hidden w-72 rounded-xl border border-slate-700/70 bg-slate-900/95 p-3 text-xs text-slate-300 shadow-glass group-hover:block">
            <ul className="space-y-1.5">
              {status.reasons.map((r) => (
                <li key={r} className="flex gap-2">
                  <span className={`mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full ${style.dot}`} />
                  {r}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {scenario.waterLevelFt == null ? null : (
        <div className="flex shrink-0 items-center gap-2 rounded-xl border border-coral/50 bg-coral/10 px-3">
          <Activity className="h-4 w-4 text-coral-300" />
          <div className="leading-tight">
            <div className="stat-label">Scenario</div>
            <div className="num text-sm font-semibold text-coral-300">
              {scenario.short} · {ft(scenarioLevelFt)}
            </div>
          </div>
        </div>
      )}

      <Divider />

      <Metric
        label="Tide · Old Harbor"
        value={ft(conditions?.tide.water_level_ft, 2)}
        sub={
          conditions ? (
            <span className="flex items-center gap-0.5">
              {conditions.tide.trend === "rising" ? (
                <ArrowUp className="h-3 w-3 text-seafoam" />
              ) : (
                <ArrowDown className="h-3 w-3 text-sky-400" />
              )}
              {conditions.tide.trend} · pred {ft(conditions.tide.predicted_ft)}
            </span>
          ) : (
            "MLLW"
          )
        }
      />
      <Metric
        label="Surge Residual"
        value={signedFt(conditions?.surge.residual_ft, 2)}
        valueClass={
          (conditions?.surge.residual_ft ?? 0) >= 2
            ? "text-coral-300"
            : (conditions?.surge.residual_ft ?? 0) >= 1
              ? "text-watch-300"
              : "text-white"
        }
        sub="Newport + Montauk"
      />
      <Metric
        label="Swell"
        value={
          <span className="flex items-center gap-1.5">
            {ft(conditions?.swell.height_ft)}
            {conditions?.swell.direction_deg != null && (
              <Navigation
                className="h-3.5 w-3.5 fill-seafoam/40 text-seafoam"
                style={{ transform: `rotate(${(conditions.swell.direction_deg + 180) % 360}deg)` }}
                aria-label={`from ${compass(conditions.swell.direction_deg)}`}
              />
            )}
          </span>
        }
        valueClass={(conditions?.swell.height_ft ?? 0) >= 8 ? "text-coral-300" : (conditions?.swell.height_ft ?? 0) >= 6 ? "text-watch-300" : "text-white"}
        sub={
          conditions
            ? `from ${compass(conditions.swell.direction_deg)} · ${conditions.swell.period_s ?? "--"} s`
            : "Open-Meteo"
        }
      />
      <Metric
        label="Next High Tide"
        value={
          <span className="flex items-center gap-1.5">
            <Clock className="h-3.5 w-3.5 text-slate-400" />
            {conditions?.next_high ? countdown(conditions.next_high.t, now) : "--"}
          </span>
        }
        sub={
          conditions?.next_high
            ? `${timeLabel(conditions.next_high.t)} · ${ft(conditions.next_high.combined_ft)}`
            : "—"
        }
      />

      <div className="ml-auto flex shrink-0 items-center gap-2 pl-2">
        {(error || degraded) && (
          <span
            className="flex items-center gap-1 rounded-lg border border-watch/40 bg-watch/10 px-2 py-1 text-[10px] font-medium text-watch-300"
            title={error ?? `Some feeds are ${sources.join(", ")}`}
          >
            <WifiOff className="h-3 w-3" />
            {error ? "API offline" : sources.includes("mock") ? "Mock data" : "Cached"}
          </span>
        )}
        <button
          type="button"
          onClick={onRefresh}
          className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-700/70 text-slate-300 transition hover:border-seafoam/60 hover:text-seafoam"
          aria-label="Refresh live data"
          title={conditions ? `Updated ${timeLabel(conditions.updated_at)}` : "Refresh"}
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? "animate-spin" : ""}`} />
        </button>
      </div>
    </header>
  );
}

function Divider({ className = "" }: { className?: string }) {
  return <div className={`mx-1 w-px shrink-0 self-stretch bg-slate-700/60 ${className}`} />;
}

function Metric({
  label,
  value,
  sub,
  valueClass = "text-white",
}: {
  label: string;
  value: React.ReactNode;
  sub: React.ReactNode;
  valueClass?: string;
}) {
  return (
    <div className="flex shrink-0 flex-col justify-center px-2 leading-tight">
      <div className="stat-label">{label}</div>
      <div className={`num text-[15px] font-semibold ${valueClass}`}>{value}</div>
      <div className="num text-[10.5px] text-slate-400">{sub}</div>
    </div>
  );
}
