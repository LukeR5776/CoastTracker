"use client";

import { ChevronLeft, SlidersHorizontal } from "lucide-react";

interface Props {
  open: boolean;
  onToggle: () => void;
  children: React.ReactNode;
}

/** Left glass dock. Collapses to a pill button (always collapsible on mobile, optional on desktop). */
export default function ControlDock({ open, onToggle, children }: Props) {
  if (!open) {
    return (
      <button
        type="button"
        onClick={onToggle}
        className="glass pointer-events-auto flex items-center gap-2 px-3 py-2.5 text-[12px] font-semibold text-slate-200 hover:text-white"
        aria-label="Open control dock"
      >
        <SlidersHorizontal className="h-4 w-4 text-seafoam" /> Controls
      </button>
    );
  }
  return (
    <aside className="glass pointer-events-auto flex max-h-full w-full flex-col overflow-hidden md:w-[348px]">
      <div className="flex items-center justify-between border-b border-slate-700/50 px-4 py-2.5">
        <span className="flex items-center gap-2 text-[12px] font-semibold text-slate-200">
          <SlidersHorizontal className="h-4 w-4 text-seafoam" /> Control Dock
        </span>
        <button
          type="button"
          onClick={onToggle}
          className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          aria-label="Collapse control dock"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
      </div>
      <div className="thin-scroll flex-1 space-y-6 overflow-y-auto px-4 py-4">{children}</div>
    </aside>
  );
}
