"use client";

import { AlertTriangle, CheckCircle2, Loader2, ShieldAlert, X } from "lucide-react";
import type { ChokepointProps, RiskSummary } from "@/lib/types";
import { RISK_STYLE, ft, rate, rateColor } from "@/lib/format";

interface Props {
  location: ChokepointProps;
  summary: RiskSummary | null;
  loading: boolean;
  onClose: () => void;
  onSelectTransect: (id: string) => void;
}

export default function RiskCard({ location, summary, loading, onClose, onSelectTransect }: Props) {
  const style = summary ? RISK_STYLE[summary.level] : null;
  const Icon = summary?.level === "risk" ? ShieldAlert : summary?.level === "watch" ? AlertTriangle : CheckCircle2;

  return (
    <div className={`animate-slide-up rounded-xl border p-3 ${style ? `${style.ring} ${style.bg}` : "border-slate-700/60 bg-atlantic-800/60"}`}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <div className="text-[13px] font-semibold text-white">{location.name}</div>
          <div className="text-[11px] text-slate-400">{location.description}</div>
        </div>
        <button type="button" onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Close summary">
          <X className="h-4 w-4" />
        </button>
      </div>

      {loading && !summary && (
        <div className="mt-3 flex items-center gap-2 text-xs text-slate-400">
          <Loader2 className="h-4 w-4 animate-spin" /> Assessing risk…
        </div>
      )}

      {summary && style && (
        <div className="mt-3 space-y-2.5">
          <div className="flex items-center gap-2">
            <Icon className={`h-5 w-5 ${style.text}`} />
            <span className={`text-sm font-semibold ${style.text}`}>{summary.headline}</span>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <Stat label="Water" value={ft(summary.water_level_ft)} />
            <Stat label="Low point" value={ft(summary.threshold_ft)} />
            <Stat
              label={summary.depth_ft > 0 ? "Depth" : "Freeboard"}
              value={ft(summary.depth_ft > 0 ? summary.depth_ft : summary.margin_ft)}
              color={style.hex}
            />
          </div>

          <p className="text-[12px] leading-relaxed text-slate-300">{summary.summary}</p>

          {summary.actions.length > 0 && (
            <ul className="space-y-1">
              {summary.actions.map((a) => (
                <li key={a} className="flex gap-2 text-[11.5px] leading-snug text-slate-300">
                  <span className="mt-1.5 h-1 w-1 shrink-0 rounded-full" style={{ background: style.hex }} />
                  {a}
                </li>
              ))}
            </ul>
          )}

          {summary.nearby_transects.length > 0 && (
            <div className="flex flex-wrap gap-1.5 pt-0.5">
              {summary.nearby_transects.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  onClick={() => onSelectTransect(t.id)}
                  className="num flex items-center gap-1.5 rounded-md border border-slate-700/70 bg-atlantic-900/60 px-2 py-1 text-[10.5px] text-slate-300 hover:border-slate-500"
                >
                  <span className="h-1.5 w-1.5 rounded-full" style={{ background: rateColor(t.retreat_rate_ft_yr) }} />
                  {t.id} · {rate(t.retreat_rate_ft_yr)}
                </button>
              ))}
            </div>
          )}
          <p className="text-[10px] leading-snug text-slate-500">{location.threshold_basis} {location.threshold_source}</p>
        </div>
      )}
    </div>
  );
}

function Stat({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div className="rounded-lg bg-atlantic-950/50 px-2 py-1.5">
      <div className="stat-label">{label}</div>
      <div className="num text-[13px] font-semibold text-white" style={color ? { color } : undefined}>
        {value}
      </div>
    </div>
  );
}
