"use client";

import { useEffect, useRef, useState } from "react";
import { Camera, Car, Crosshair, Footprints, ImagePlus, Loader2, LocateFixed, Mountain, Send, Waves, X } from "lucide-react";
import type { Feature, Point } from "geojson";
import type { IssueType, ObservationProps } from "@/lib/types";
import { api } from "@/lib/api";
import { ISSUE_COLORS } from "@/lib/format";

interface Props {
  pin: [number, number] | null;
  onClose: () => void;
  onRepick: () => void;
  onPinSet: (p: [number, number]) => void;
  onSubmitted: (f: Feature<Point, ObservationProps>) => void;
}

const ISSUES: { id: IssueType; label: string; hint: string; icon: React.ReactNode }[] = [
  { id: "bluff_slump", label: "Bluff Slump", hint: "Collapse or slide of the bluff face", icon: <Mountain className="h-5 w-5" /> },
  { id: "dune_overwash", label: "Dune Overwash", hint: "Sand or water pushed over the dune", icon: <Waves className="h-5 w-5" /> },
  { id: "staircase_trail_damage", label: "Staircase / Trail Damage", hint: "Stairs, paths or beach access", icon: <Footprints className="h-5 w-5" /> },
  { id: "road_flooding", label: "Road Flooding", hint: "Standing or flowing water on a road", icon: <Car className="h-5 w-5" /> },
];

const MAX_MB = 10;

export default function ObservationModal({ pin, onClose, onRepick, onPinSet, onSubmitted }: Props) {
  const [issue, setIssue] = useState<IssueType | null>(null);
  const [notes, setNotes] = useState("");
  const [reporter, setReporter] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [locating, setLocating] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!photo) {
      setPreview(null);
      return;
    }
    const url = URL.createObjectURL(photo);
    setPreview(url);
    return () => URL.revokeObjectURL(url);
  }, [photo]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const pickFile = (f: File | undefined) => {
    setError(null);
    if (!f) return;
    if (!f.type.startsWith("image/") && !/\.(heic|heif)$/i.test(f.name)) {
      setError("Please choose an image file.");
      return;
    }
    if (f.size > MAX_MB * 1024 * 1024) {
      setError(`Photo must be under ${MAX_MB} MB.`);
      return;
    }
    setPhoto(f);
  };

  const useMyLocation = () => {
    if (!navigator.geolocation) {
      setError("Location is not available in this browser.");
      return;
    }
    setLocating(true);
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setLocating(false);
        onPinSet([pos.coords.longitude, pos.coords.latitude]);
      },
      () => {
        setLocating(false);
        setError("Could not get your location. Drop the pin on the map instead.");
      },
      { enableHighAccuracy: true, timeout: 10_000 },
    );
  };

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pin) return setError("Drop a pin on the map first.");
    if (!issue) return setError("Choose what you observed.");
    setSubmitting(true);
    setError(null);
    const form = new FormData();
    form.set("lon", pin[0].toFixed(6));
    form.set("lat", pin[1].toFixed(6));
    form.set("issue_type", issue);
    form.set("notes", notes);
    form.set("reporter", reporter);
    if (photo) form.set("photo", photo, photo.name);
    try {
      const created = await api.createObservation(form);
      onSubmitted(created);
    } catch (err) {
      setError((err as Error).message);
      setSubmitting(false);
    }
  };

  return (
    <div className="pointer-events-none fixed inset-0 z-40 flex items-end justify-center p-3 sm:items-center sm:justify-end sm:pr-6">
      <form
        onSubmit={submit}
        className="glass pointer-events-auto thin-scroll max-h-[92vh] w-full max-w-md animate-slide-up overflow-y-auto"
        role="dialog"
        aria-modal="true"
        aria-labelledby="obs-title"
      >
        <div className="flex items-center justify-between border-b border-slate-700/50 px-5 py-3.5">
          <div>
            <h2 id="obs-title" className="text-[15px] font-semibold text-white">
              Log Storm Observation
            </h2>
            <p className="text-[11px] text-slate-400">Shared with the Coastal Resilience Committee</p>
          </div>
          <button type="button" onClick={onClose} className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Close">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="space-y-4 px-5 py-4">
          {/* Location */}
          <div className="flex items-center gap-3 rounded-xl border border-slate-700/60 bg-atlantic-900/50 p-3">
            <Crosshair className={`h-5 w-5 shrink-0 ${pin ? "text-coral" : "text-slate-500"}`} />
            <div className="min-w-0 flex-1">
              <div className="stat-label">Location</div>
              <div className="num truncate text-[12.5px] text-white">
                {pin ? `${pin[1].toFixed(5)}° N, ${Math.abs(pin[0]).toFixed(5)}° W` : "No pin yet"}
              </div>
              {pin && <div className="text-[10.5px] text-slate-400">Drag the red pin on the map to fine-tune.</div>}
            </div>
            <div className="flex flex-col gap-1">
              <button type="button" onClick={onRepick} className="chip chip-off whitespace-nowrap">
                {pin ? "Move pin" : "Drop pin"}
              </button>
              <button type="button" onClick={useMyLocation} className="chip chip-off flex items-center gap-1 whitespace-nowrap">
                {locating ? <Loader2 className="h-3 w-3 animate-spin" /> : <LocateFixed className="h-3 w-3" />} GPS
              </button>
            </div>
          </div>

          {/* Issue */}
          <fieldset>
            <legend className="stat-label mb-1.5">What did you see?</legend>
            <div className="grid grid-cols-2 gap-2">
              {ISSUES.map((i) => {
                const active = issue === i.id;
                const color = ISSUE_COLORS[i.id];
                return (
                  <button
                    key={i.id}
                    type="button"
                    onClick={() => setIssue(i.id)}
                    aria-pressed={active}
                    className={`flex flex-col items-start gap-1.5 rounded-xl border p-2.5 text-left transition ${
                      active ? "bg-atlantic-700/70" : "border-slate-700/60 bg-atlantic-900/40 hover:border-slate-500"
                    }`}
                    style={active ? { borderColor: color, boxShadow: `0 0 0 1px ${color}` } : undefined}
                  >
                    <span style={{ color }}>{i.icon}</span>
                    <span className="text-[12.5px] font-semibold text-white">{i.label}</span>
                    <span className="text-[10.5px] leading-snug text-slate-400">{i.hint}</span>
                  </button>
                );
              })}
            </div>
          </fieldset>

          {/* Notes */}
          <label className="block">
            <span className="stat-label mb-1.5 block">Notes</span>
            <textarea
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              maxLength={2000}
              rows={3}
              placeholder="e.g. Fresh slump west of the stairs, about 20 ft wide; debris reaches the waterline."
              className="w-full resize-none rounded-xl border border-slate-700/70 bg-atlantic-950/60 px-3 py-2 text-[13px] text-white placeholder:text-slate-500 focus:border-seafoam/60 focus:outline-none"
            />
          </label>

          {/* Photo */}
          <div>
            <span className="stat-label mb-1.5 block">Photo (optional)</span>
            <input ref={fileRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={(e) => pickFile(e.target.files?.[0])} />
            {preview ? (
              <div className="relative overflow-hidden rounded-xl border border-slate-700/60">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={preview} alt="Selected observation" className="max-h-48 w-full object-cover" />
                <button
                  type="button"
                  onClick={() => setPhoto(null)}
                  className="absolute right-2 top-2 rounded-full bg-slate-900/80 p-1 text-white hover:bg-slate-800"
                  aria-label="Remove photo"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  pickFile(e.dataTransfer.files?.[0]);
                }}
                className="flex w-full flex-col items-center gap-1.5 rounded-xl border border-dashed border-slate-600 bg-atlantic-950/40 py-5 text-slate-400 transition hover:border-seafoam/60 hover:text-seafoam"
              >
                <span className="flex gap-2">
                  <Camera className="h-5 w-5" />
                  <ImagePlus className="h-5 w-5" />
                </span>
                <span className="text-[12px]">Take or attach a photo · up to {MAX_MB} MB</span>
              </button>
            )}
          </div>

          <label className="block">
            <span className="stat-label mb-1.5 block">Your name (optional)</span>
            <input
              value={reporter}
              onChange={(e) => setReporter(e.target.value)}
              maxLength={80}
              placeholder="Shown with the report"
              className="w-full rounded-xl border border-slate-700/70 bg-atlantic-950/60 px-3 py-2 text-[13px] text-white placeholder:text-slate-500 focus:border-seafoam/60 focus:outline-none"
            />
          </label>

          {error && <p className="rounded-lg border border-coral/50 bg-coral/10 px-3 py-2 text-[12px] text-coral-300">{error}</p>}
        </div>

        <div className="flex gap-2 border-t border-slate-700/50 px-5 py-3.5">
          <button type="button" onClick={onClose} className="flex-1 rounded-xl border border-slate-700 py-2.5 text-[13px] font-medium text-slate-300 hover:bg-slate-800">
            Cancel
          </button>
          <button
            type="submit"
            disabled={submitting || !pin || !issue}
            className="flex flex-[2] items-center justify-center gap-2 rounded-xl bg-seafoam py-2.5 text-[13px] font-semibold text-atlantic-950 transition hover:bg-seafoam-300 disabled:cursor-not-allowed disabled:opacity-40"
          >
            {submitting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Submit observation
          </button>
        </div>
      </form>
    </div>
  );
}
