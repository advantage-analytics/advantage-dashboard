/**
 * The film's viewer preferences — the fullscreen room's, and the one the
 * room shares with the report player (skip dead time, with the flag that
 * says its hint was shown) — plus the `fullscreen` URL param helper. Pure
 * logic, no React — `film-fullscreen.tsx`, `use-skip-dead.ts`,
 * `film-skip-dead-hint.tsx` and the shell read/write these.
 *
 * Persistence is localStorage, following `film-room:board-anchor`
 * (`board-position.ts`): court on/off, court mode, notes on/off, skip dead
 * time. The
 * points drawer is not a preference: it opens with the room every time.
 * There is no `user_preferences` column and no migration for any of this
 * (spec: "Settled mismatches" § Persistence).
 *
 * The URL only ever carries `fullscreen=1`, written on enter and stripped on
 * exit — never honoured on load (spec: "Settled mismatches" § URL). Modeled
 * on `serializeMatchFilters` (`match-filters/model.ts`).
 */

/* ── Storage keys ───────────────────────────────────────────────────────── */

export const COURT_ON_STORAGE_KEY = "film-room:court-on";
export const COURT_MODE_STORAGE_KEY = "film-room:court-mode";
/** Whether a point's staff note is drawn over the film (T13). */
export const NOTES_ON_STORAGE_KEY = "film-room:notes-on";
/**
 * Skip dead time, shared by the report player and the room: one toggle, so
 * the film does not change behaviour on the way into fullscreen. Not a
 * `film-room:` key by accident — it is the same preference in both places.
 */
export const SKIP_DEAD_STORAGE_KEY = "film-room:skip-dead";
/** The one-card hint that says dead time is being skipped has been shown. */
export const SKIP_DEAD_HINT_SEEN_STORAGE_KEY = "film-room:skip-dead-hint-seen";

/* ── State ──────────────────────────────────────────────────────────────── */

export type CourtMode = "point" | "match";

export const DEFAULT_COURT_ON = true;
export const DEFAULT_COURT_MODE: CourtMode = "point";
/** On by default, as the court is: a note is drawn until the viewer hides it. */
export const DEFAULT_NOTES_ON = true;
/**
 * On by default (product decision, 2026-10-24): a match film is mostly
 * walking between points, and a first-time viewer who pressed play and
 * watched ninety seconds of nothing read the film as broken. The hint
 * (`SKIP_DEAD_HINT_SEEN_STORAGE_KEY`) is what tells them it is on and where
 * to turn it off.
 */
export const DEFAULT_SKIP_DEAD = true;

/* ── Parsers ────────────────────────────────────────────────────────────── */

/** A stored value, or the default (`true`) when it is missing or unrecognised. */
export function parseCourtOn(raw: string | null): boolean {
  if (raw === "0") return false;
  if (raw === "1") return true;
  return DEFAULT_COURT_ON;
}

/** A stored value, or the default (`"point"`) when it is missing or unrecognised. */
export function parseCourtMode(raw: string | null): CourtMode {
  return raw === "point" || raw === "match" ? raw : DEFAULT_COURT_MODE;
}

/** A stored value, or the default (`true`) when it is missing or unrecognised. */
export function parseNotesOn(raw: string | null): boolean {
  if (raw === "0") return false;
  if (raw === "1") return true;
  return DEFAULT_NOTES_ON;
}

/** A stored value, or the default (`true`) when it is missing or unrecognised. */
export function parseSkipDead(raw: string | null): boolean {
  if (raw === "0") return false;
  if (raw === "1") return true;
  return DEFAULT_SKIP_DEAD;
}

/* ── Read/write helpers ─────────────────────────────────────────────────── */
/*
 * Every `localStorage` access sits in its own try/catch and falls back to
 * the default, the way `film-scoreboard.tsx` reads and writes
 * `BOARD_POSITION_STORAGE_KEY` — a private window or blocked storage just
 * means the preference isn't kept, not a crash.
 */

export function readCourtOn(): boolean {
  try {
    return parseCourtOn(localStorage.getItem(COURT_ON_STORAGE_KEY));
  } catch {
    return DEFAULT_COURT_ON;
  }
}

export function writeCourtOn(value: boolean): void {
  try {
    localStorage.setItem(COURT_ON_STORAGE_KEY, value ? "1" : "0");
  } catch {
    /* private window or storage blocked — the preference just isn't kept */
  }
}

export function readCourtMode(): CourtMode {
  try {
    return parseCourtMode(localStorage.getItem(COURT_MODE_STORAGE_KEY));
  } catch {
    return DEFAULT_COURT_MODE;
  }
}

export function writeCourtMode(value: CourtMode): void {
  try {
    localStorage.setItem(COURT_MODE_STORAGE_KEY, value);
  } catch {
    /* private window or storage blocked — the preference just isn't kept */
  }
}

export function readNotesOn(): boolean {
  try {
    return parseNotesOn(localStorage.getItem(NOTES_ON_STORAGE_KEY));
  } catch {
    return DEFAULT_NOTES_ON;
  }
}

export function writeNotesOn(value: boolean): void {
  try {
    localStorage.setItem(NOTES_ON_STORAGE_KEY, value ? "1" : "0");
  } catch {
    /* private window or storage blocked — the preference just isn't kept */
  }
}

export function readSkipDead(): boolean {
  try {
    return parseSkipDead(localStorage.getItem(SKIP_DEAD_STORAGE_KEY));
  } catch {
    return DEFAULT_SKIP_DEAD;
  }
}

export function writeSkipDead(value: boolean): void {
  try {
    localStorage.setItem(SKIP_DEAD_STORAGE_KEY, value ? "1" : "0");
  } catch {
    /* private window or storage blocked — the preference just isn't kept */
  }
}

/** Whether the skip-dead-time hint was shown (Done, the X, or the glyph pressed). */
export function readSkipDeadHintSeen(): boolean {
  try {
    return localStorage.getItem(SKIP_DEAD_HINT_SEEN_STORAGE_KEY) === "1";
  } catch {
    // Blocked storage: treat the hint as seen rather than show it every
    // visit — so a private window gets skipping on (`readSkipDead`'s
    // default) with no card; the glyph's tooltip is the explanation there.
    return true;
  }
}

export function writeSkipDeadHintSeen(): void {
  try {
    localStorage.setItem(SKIP_DEAD_HINT_SEEN_STORAGE_KEY, "1");
  } catch {
    /* private window or storage blocked — it may show again next visit */
  }
}

/* ── The `fullscreen` URL param ────────────────────────────────────────── */

/** Anything with `toString()`, so a bare query string or `URLSearchParams` both fit. */
type RoomParamsInput = { toString(): string } | null | undefined;

/**
 * A new query string with `fullscreen` set (entering the room) or deleted
 * (leaving it); every other param is carried through, `params` is never
 * mutated, and a null/undefined `params` is treated as empty.
 */
export function roomParam(params: RoomParamsInput, open: boolean): string {
  const next = new URLSearchParams(params?.toString() ?? "");
  if (open) next.set("fullscreen", "1");
  else next.delete("fullscreen");
  return next.toString();
}

/* ── The first-check notice ────────────────────────────────────────────── */

/**
 * Set once the Check room has been opened on this browser: the report's
 * one-line notice about checking (`check-first-notice.tsx`) is for someone
 * who has never been in, and retires for good after that.
 */
export const CHECK_INTRO_SEEN_STORAGE_KEY = "film-room:check-intro-seen";

/** Fired on this window when the flag is written, for the notice to hear. */
export const CHECK_INTRO_SEEN_EVENT = "film-room:check-intro-seen";

export function readCheckIntroSeen(): boolean {
  try {
    return localStorage.getItem(CHECK_INTRO_SEEN_STORAGE_KEY) === "1";
  } catch {
    // Blocked storage: no notice, rather than one on every visit.
    return true;
  }
}

export function writeCheckIntroSeen(): void {
  try {
    localStorage.setItem(CHECK_INTRO_SEEN_STORAGE_KEY, "1");
  } catch {
    /* private window or storage blocked — it may show again next visit */
  }
  try {
    window.dispatchEvent(new Event(CHECK_INTRO_SEEN_EVENT));
  } catch {
    /* no window (a test harness) */
  }
}
