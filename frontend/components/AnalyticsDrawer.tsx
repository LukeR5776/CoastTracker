"use client";

import { ChevronRight, LineChart as LineChartIcon, Loader2, Mountain, PanelRightOpen } from "lucide-react";
import type { Conditions, TideResponse, TransectProps } from "@/lib/types";
import type { SlrCurve } from "@/lib/scenarios";
import { dayTimeLabel, ft, signedFt } from "@/lib/format";
import TideChart from "./TideChart";
import TransectInspector from "./TransectInspector";

export type DrawerTab = "tide" | "transect";

interface Props {
  open: boolean;
  onToggle: () => void;
  tab: DrawerTab;
  onTab: (t: DrawerTab) => void;
  tides: TideResponse | null;
  conditions: Conditions | null;
  error: string | null;
  scenarioLevelFt: number | null;
  scenarioLabel: string;
  transect: TransectProps | null;
  transects: TransectProps[];
  year: number;
  curve: SlrCurve;
  onYear: (y: number) => void;
  onCurve: (c: SlrCurve) => void;
  onSelectTransect: (id: string) => void;
  onClearTransect: () => void;
}

export default function AnalyticsDrawer(props: Props) {
  const { open, onToggle, tab, onTab, tides, conditions, error } = props;

  if (!open) {
    return (
      <button
        type="button"
        onClick={onToggle}
        className="glass pointer-events-auto flex items-center gap-2 px-3 py-2.5 text-[12px] font-semibold text-slate-200 hover:text-white"
        aria-label="Open analytics drawer"
      >
        <PanelRightOpen className="h-4 w-4 text-seafoam" /> Analytics
      </button>
    );
  }

  return (
    <aside className="glass pointer-events-auto flex max-h-full w-full flex-col overflow-hidden md:w-[410px]">
      <div className="flex items-center gap-1 border-b border-slate-700/50 px-2 py-2">
        <TabButton active={tab === "tide"} onClick={() => onTab("tide")} icon={<LineChartIcon className="h-4 w-4" />} label="72-hr Tide & Surge" />
        <TabButton active={tab === "transect"} onClick={() => onTab("transect")} icon={<Mountain className="h-4 w-4" />} label="Transect Inspector" />
        <button
          type="button"
          onClick={onToggle}
          className="ml-auto rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          aria-label="Collapse analytics drawer"
        >
          <ChevronRight className="h-4 w-4" />
        </button>
      </div>

      <div className="thin-scroll flex-1 overflow-y-auto px-4 py-4">
        {tab === "tide" ? (
          tides ? (
            <div className="space-y-4">
              <div>
                <div className="text-[13px] font-semibold text-white">Old Harbor water level</div>
                <div className="text-[11px] text-slate-400">
                  NOAA {tides.station.id} predictions + live surge residual · ft above MLLW
                </div>
              </div>
              <TideChart tides={tides} scenarioLevelFt={props.scenarioLevelFt} scenarioLabel={props.scenarioLabel} />

              {conditions && (
                <div className="grid grid-cols-2 gap-1.5">
                  <Tile label="72-hr peak" value={ft(conditions.peak_72h.combined_ft, 2)} sub={dayTimeLabel(conditions.peak_72h.t)} />
                  <Tile
                    label="Next high"
                    value={conditions.next_high ? ft(conditions.next_high.combined_ft, 2) : "--"}
                    sub={conditions.next_high ? dayTimeLabel(conditions.next_high.t) : ""}
                  />
                  {conditions.surge.stations.map((s) => (
                    <Tile
                      key={s.id}
                      label={`Residual · ${s.name}`}
                      value={s.residual_ft != null ? signedFt(s.residual_ft, 2) : "n/a"}
                      sub={s.residual_ft != null ? `NOAA ${s.id}` : "station offline"}
                    />
                  ))}
                </div>
              )}

              <div className="rounded-xl border border-slate-700/50 bg-atlantic-950/40 p-3 text-[10.5px] leading-relaxed text-slate-400">
                <span className="font-semibold text-slate-300">Method.</span> Past residuals are observed minus predicted water
                level at Newport and Montauk; future residual decays from the latest value (e-folding 18 h). Tide:{" "}
                {tides.tide_method}. Feeds: tide <SourceTag s={tides.source.tide} />, surge <SourceTag s={tides.source.surge} />.
              </div>
            </div>
          ) : (
            <div className="flex items-center gap-2 py-10 text-sm text-slate-400">
              {error ? error : (<><Loader2 className="h-4 w-4 animate-spin" /> Loading NOAA tide predictions…</>)}
            </div>
          )
        ) : (
          <TransectInspector
            transect={props.transect}
            transects={props.transects}
            year={props.year}
            curve={props.curve}
            onYear={props.onYear}
            onCurve={props.onCurve}
            onSelect={props.onSelectTransect}
            onClear={props.onClearTransect}
          />
        )}
      </div>
    </aside>
  );
}

function TabButton({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition ${
        active ? "bg-atlantic-700 text-white" : "text-slate-400 hover:text-slate-200"
      }`}
    >
      {icon}
      {label}
    </button>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-lg bg-atlantic-950/50 px-2.5 py-2">
      <div className="stat-label truncate">{label}</div>
      <div className="num text-[14px] font-semibold text-white">{value}</div>
      <div className="num truncate text-[10.5px] text-slate-400">{sub}</div>
    </div>
  );
}

function SourceTag({ s }: { s: string }) {
  const cls = s === "live" ? "text-seafoam-300" : "text-watch-300";
  return <span className={`font-semibold ${cls}`}>{s}</span>;
}
