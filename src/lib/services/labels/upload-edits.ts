/**
 * Corrections made on the overview's "Entered at upload" card that are kept
 * with the session (`label_sessions.upload_edits`), never written over what
 * the uploader entered or what the vendor was sent:
 *
 *   - `playOnLets`, `players`: what the labels go by here;
 *   - `nextAnalysis`: what a later resend of this video should send. The job's
 *     own columns stay as they were, because they describe the results these
 *     labels are timed against — moving `start_time_seconds` would slide every
 *     label off its film.
 *
 * Pure: the column's reader, the patch's validation and the merge.
 */

import {
  BACKHANDS,
  HANDS,
  type Backhand,
  type Hand,
} from "@/lib/matches/patch-match";
import type { LabelSide } from "./session";

export interface PlayerStyleEdit {
  hand?: Hand | null;
  backhand?: Backhand | null;
}

export interface NextAnalysisEdit {
  fixedCamera?: boolean;
  /** Seconds into the uploaded file. */
  start?: number;
  end?: number;
}

export interface UploadEdits {
  playOnLets?: boolean;
  players?: Partial<Record<LabelSide, PlayerStyleEdit>>;
  nextAnalysis?: NextAnalysisEdit;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === "object" && !Array.isArray(value);

/** The longest video the analysed window may reach into: ten hours. */
const MAX_SECONDS = 36_000;
const isSeconds = (value: unknown): value is number =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= MAX_SECONDS;

const SIDES = ["p1", "p2"] as const;
const STYLE = { hand: HANDS, backhand: BACKHANDS } as const;

function readStyle(value: unknown): PlayerStyleEdit | null {
  if (!isRecord(value)) return null;
  const out: Record<string, string | null> = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key !== "hand" && key !== "backhand") return null;
    if (entry !== null && !(STYLE[key] as readonly unknown[]).includes(entry)) {
      return null;
    }
    out[key] = entry as string | null;
  }
  return out as PlayerStyleEdit;
}

function readNextAnalysis(value: unknown): NextAnalysisEdit | null {
  if (!isRecord(value)) return null;
  const out: NextAnalysisEdit = {};
  for (const [key, entry] of Object.entries(value)) {
    if (key === "fixedCamera" && typeof entry === "boolean") {
      out.fixedCamera = entry;
    } else if ((key === "start" || key === "end") && isSeconds(entry)) {
      out[key] = entry;
    } else {
      return null;
    }
  }
  return out;
}

/** Every key understood, or the sentence to refuse with. */
export function parseUploadEditsPatch(
  value: unknown,
): { ok: true; patch: UploadEdits } | { error: string } {
  if (!isRecord(value)) return { error: "The change must be an object." };
  const entries = Object.entries(value);
  if (entries.length === 0) return { error: "Nothing to change." };
  const patch: UploadEdits = {};
  for (const [key, entry] of entries) {
    if (key === "playOnLets") {
      if (typeof entry !== "boolean") {
        return { error: "Choose one of the listed options." };
      }
      patch.playOnLets = entry;
    } else if (key === "players") {
      if (!isRecord(entry))
        return { error: "Choose one of the listed options." };
      const players: UploadEdits["players"] = {};
      for (const [side, style] of Object.entries(entry)) {
        const read = readStyle(style);
        if (!(SIDES as readonly string[]).includes(side) || !read) {
          return { error: "Choose one of the listed options." };
        }
        players[side as LabelSide] = read;
      }
      patch.players = players;
    } else if (key === "nextAnalysis") {
      const read = readNextAnalysis(entry);
      if (!read) return { error: "Enter the times as h:mm:ss or m:ss." };
      if (
        read.start !== undefined &&
        read.end !== undefined &&
        read.end <= read.start
      ) {
        return { error: "The end must come after the start." };
      }
      patch.nextAnalysis = read;
    } else {
      return { error: `"${key}" is not a field this card saves.` };
    }
  }
  return { ok: true, patch };
}

/** The stored column; anything it cannot read is no correction at all. */
export function readUploadEdits(value: unknown): UploadEdits {
  if (!isRecord(value)) return {};
  const parsed = parseUploadEditsPatch(value);
  return "error" in parsed ? {} : parsed.patch;
}

export function mergeUploadEdits(
  stored: UploadEdits,
  patch: UploadEdits,
): UploadEdits {
  const out: UploadEdits = { ...stored, ...patch };
  if (patch.players) {
    out.players = { ...stored.players };
    for (const side of SIDES) {
      if (!patch.players[side]) continue;
      out.players[side] = { ...stored.players?.[side], ...patch.players[side] };
    }
  }
  if (patch.nextAnalysis) {
    out.nextAnalysis = { ...stored.nextAnalysis, ...patch.nextAnalysis };
  }
  return out;
}

/** "1:04:48", "4:08" or "45" as seconds; null for anything else. */
export function parseClock(text: string): number | null {
  const parts = text.trim().split(":");
  if (parts.length < 1 || parts.length > 3) return null;
  if (!parts.every((part) => /^\d{1,4}$/.test(part))) return null;
  const numbers = parts.map(Number);
  // Only the leading part may run past 59.
  if (numbers.slice(1).some((n) => n > 59)) return null;
  return numbers.reduce((total, n) => total * 60 + n, 0);
}

/** Seconds as the card shows them: "1:04:48", "4:08". */
export function formatClock(seconds: number): string {
  const s = Math.round(seconds);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const rest = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${rest}` : `${m}:${rest}`;
}
