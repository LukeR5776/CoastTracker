import type { RiskLevel, StatusLevel } from "./types";

export function ft(v: number | null | undefined, digits = 1): string {
  if (v == null || Number.isNaN(v)) return "--";
  return `${v.toFixed(digits)} ft`;
}

export function signedFt(v: number | null | undefined, digits = 1): string {
  if (v == null || Number.isNaN(v)) return "--";
  return `${v >= 0 ? "+" : "−"}${Math.abs(v).toFixed(digits)} ft`;
}

export function rate(v: number | null | undefined): string {
  if (v == null || Number.isNaN(v)) return "--";
  return `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(1)} ft/yr`;
}

export function timeLabel(iso: string): string {
  return new Date(iso).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

export function dayTimeLabel(iso: string): string {
  return new Date(iso).toLocaleString([], { weekday: "short", hour: "numeric", minute: "2-digit" });
}

export function countdown(targetIso: string, now: number): string {
  const ms = new Date(targetIso).getTime() - now;
  if (ms <= 0) return "now";
  const mins = Math.round(ms / 60_000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return h > 0 ? `${h}h ${m.toString().padStart(2, "0")}m` : `${m}m`;
}

export function relativeAge(iso: string, now: number = Date.now()): string {
  const s = Math.max(0, Math.round((now - new Date(iso).getTime()) / 1000));
  if (s < 90) return "just now";
  const m = Math.round(s / 60);
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 36) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

export const STATUS_STYLE: Record<StatusLevel, { text: string; bg: string; ring: string; dot: string }> = {
  normal: { text: "text-seafoam-300", bg: "bg-seafoam/15", ring: "border-seafoam/60", dot: "bg-seafoam" },
  king_tide_watch: { text: "text-watch-300", bg: "bg-watch/15", ring: "border-watch/60", dot: "bg-watch" },
  overwash_risk: { text: "text-coral-300", bg: "bg-coral/15", ring: "border-coral/70", dot: "bg-coral" },
};

export const RISK_STYLE: Record<RiskLevel, { text: string; bg: string; ring: string; hex: string; label: string }> = {
  safe: { text: "text-seafoam-300", bg: "bg-seafoam/10", ring: "border-seafoam/50", hex: "#2EC4B6", label: "Clear" },
  watch: { text: "text-watch-300", bg: "bg-watch/10", ring: "border-watch/50", hex: "#F59E0B", label: "Watch" },
  risk: { text: "text-coral-300", bg: "bg-coral/10", ring: "border-coral/60", hex: "#EF4444", label: "Flooding" },
};

export function rateColor(r: number): string {
  if (r <= -2.5) return "#EF4444";
  if (r <= -1.5) return "#F97316";
  if (r < -0.3) return "#F59E0B";
  if (r <= 0.1) return "#94A3B8";
  return "#2EC4B6";
}

export const ISSUE_COLORS: Record<string, string> = {
  bluff_slump: "#EF4444",
  dune_overwash: "#F59E0B",
  staircase_trail_damage: "#A78BFA",
  road_flooding: "#38BDF8",
};

export function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}
