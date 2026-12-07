"use client";

import { useMemo, useState } from "react";
import { Anchor, Car, LocateFixed, Mountain, Search, Ship, Waves } from "lucide-react";
import type { ChokepointFeature, ChokepointProps, RiskLevel } from "@/lib/types";
import { riskLevel } from "@/lib/scenarios";
import { RISK_STYLE, ft } from "@/lib/format";

interface Props {
  chokepoints: ChokepointFeature[];
  waterLevelFt: number;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onIsland: () => void;
  children?: React.ReactNode; // risk card slot
}

const ORDER = ["corn-neck-crescent", "mohegan-bluffs-staircase", "old-harbor-ferry", "new-harbor-gsp", "gsp-entrance", "cooneymus-road"];

const ALIASES: Record<string, string> = {
  "corn-neck-crescent": "scotch beach fred benson town beach crescent neck",
  "mohegan-bluffs-staircase": "southeast light lighthouse stairs bluff south shore",
  "old-harbor-ferry": "ferry dock water street ballards town",
  "new-harbor-gsp": "champlins paynes ocean ave marina salt pond",
  "gsp-entrance": "channel jetty coast guard inlet cut",
  "cooneymus-road": "west side beach lakeside",
};

const KIND_ICON: Record<ChokepointProps["kind"], React.ReactNode> = {
  road: <Car className="h-4 w-4" />,
  bluff: <Mountain className="h-4 w-4" />,
  pier: <Ship className="h-4 w-4" />,
  harbor: <Anchor className="h-4 w-4" />,
  inlet: <Waves className="h-4 w-4" />,
};

export default function QuickJump({ chokepoints, waterLevelFt, selectedId, onSelect, onIsland, children }: Props) {
  const [query, setQuery] = useState("");

  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return [...chokepoints]
      .sort((a, b) => ORDER.indexOf(a.properties.id) - ORDER.indexOf(b.properties.id))
      .filter((f) => {
        if (!q) return true;
        const p = f.properties;
        return `${p.name} ${p.short_name} ${p.description} ${ALIASES[p.id] ?? ""}`.toLowerCase().includes(q);
      });
  }, [chokepoints, query]);

  return (
    <section className="space-y-3">
      <h3 className="section-title">Landmark Quick-Jump</h3>
      <div className="relative">
        <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-500" />
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Enter" && items[0]) onSelect(items[0].properties.id);
          }}
          placeholder="Search landmarks, beaches, roads…"
          className="w-full rounded-xl border border-slate-700/70 bg-atlantic-950/60 py-2 pl-9 pr-3 text-[13px] text-white placeholder:text-slate-500 focus:border-seafoam/60 focus:outline-none"
        />
      </div>

      <div className="space-y-1">
        {items.map((f) => {
          const p = f.properties;
          const level: RiskLevel = riskLevel(waterLevelFt, p.threshold_ft_mllw);
          const style = RISK_STYLE[level];
          const active = p.id === selectedId;
          return (
            <div key={p.id} className="space-y-1.5">
              <button
                type="button"
                onClick={() => onSelect(p.id)}
                className={`flex w-full items-center gap-3 rounded-xl border px-3 py-2 text-left transition ${
                  active ? "border-slate-500 bg-atlantic-700/60" : "border-transparent hover:border-slate-700 hover:bg-atlantic-800/60"
                }`}
              >
                <span className="text-slate-400">{KIND_ICON[p.kind]}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-medium text-white">{p.name}</span>
                  <span className="num block text-[10.5px] text-slate-400">floods at {ft(p.threshold_ft_mllw)} MLLW</span>
                </span>
                <span className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold ${style.text} ${style.bg}`}>{style.label}</span>
              </button>
              {active && children}
            </div>
          );
        })}
        {items.length === 0 && <p className="px-1 text-xs text-slate-500">No landmark matches “{query}”.</p>}
      </div>

      <button
        type="button"
        onClick={onIsland}
        className="flex w-full items-center justify-center gap-2 rounded-xl border border-slate-700/70 py-2 text-[12px] font-medium text-slate-300 transition hover:border-seafoam/50 hover:text-seafoam"
      >
        <LocateFixed className="h-4 w-4" /> Whole island view
      </button>
    </section>
  );
}
