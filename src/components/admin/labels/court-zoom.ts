/**
 * The placing court's Zoom: one half at a time, drawn bigger. Off until a
 * labeller turns it on, then kept in their browser. `openingSide` and
 * `sideAfter` say which half is on screen; the labeller can pick the other.
 */

import type { PlacementTarget } from "./court-placement";

/** How much bigger a zoomed half is: it fills the panel with the net in view. */
export const HALF_ZOOM = 1.8;
export const COURT_ZOOM_STORAGE_KEY = "label-court-zoom";

const listeners = new Set<() => void>();
/** This page's own word, once given: what holds when storage is blocked. */
let chosen: boolean | null = null;

export function courtZoomed(): boolean {
  if (chosen !== null) return chosen;
  try {
    chosen = window.localStorage.getItem(COURT_ZOOM_STORAGE_KEY) === "1";
  } catch {
    chosen = false;
  }
  return chosen;
}

export function setCourtZoomed(on: boolean) {
  chosen = on;
  try {
    window.localStorage.setItem(COURT_ZOOM_STORAGE_KEY, on ? "1" : "0");
  } catch {
    /* storage blocked: the choice lasts until the page closes */
  }
  for (const listener of listeners) listener();
}

export function subscribeCourtZoom(listener: () => void) {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** What decides the half: the end the next click is for, and what is placed. */
export interface SideClue {
  target: PlacementTarget;
  contactX: number | null;
  landingX: number | null;
}

/** The half a newly selected stroke opens on: a lone missing landing's first. */
export function openingSide(clue: SideClue): PlacementTarget {
  return clue.contactX !== null && clue.landingX === null
    ? "landing"
    : clue.target;
}

/**
 * The half after something changed on the same stroke: the end now asked for,
 * else the one still missing, so the court turns once an end is placed.
 */
export function sideAfter(before: SideClue, now: SideClue): PlacementTarget {
  if (now.target !== before.target) return now.target;
  if (now.contactX === null) return "contact";
  if (now.landingX === null) return "landing";
  return now.target;
}

/** A press on the court: when, and where on screen. */
export interface CourtPress {
  time: number;
  x: number;
  y: number;
}

/**
 * Whether a press is a double click's second one. The first turned the court,
 * so the same spot on screen is the other half now, and it would place an end
 * nobody pointed at.
 */
export function isSecondPress(before: CourtPress | null, now: CourtPress) {
  return (
    before !== null &&
    now.time - before.time < 500 &&
    Math.hypot(now.x - before.x, now.y - before.y) < 6
  );
}
