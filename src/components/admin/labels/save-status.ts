/**
 * The console's autosave indicator: its state machine and its words. Pure.
 * Every edit is saved by itself, at once or with the next request where saves
 * are held (use-held-saves.ts), and this is the only place the labeller learns
 * whether it landed.
 *
 *   idle     nothing saved yet this visit — the indicator draws nothing
 *   saving   at least one write in flight — "Saving…"; or, where saves are
 *            held, kept in this browser until the next request — "Saved on
 *            this device"
 *   saved    the last write to settle succeeded — "Saved · just now"
 *   error    the last write to settle failed — "Not saved · <reason>"; the
 *            console has already put the old value back
 *   note     no write at all: why the last press did nothing, in a few words.
 *            It never takes the place of an error
 *
 * The last write to settle decides between saved and error, whichever started
 * first: each edit reverts on its own failure, or where saves are held takes the
 * server's rows back with the answer, so what is on screen after a later
 * success is saved data.
 */

export interface SaveStatus {
  /** Writes started and not yet settled. */
  pending: number;
  /**
   * Edits are kept in this browser to go with the next request, or that
   * request is on its way (use-held-saves.ts). Not among `pending`.
   */
  held?: "waiting" | "sending";
  last:
    | { kind: "idle" }
    | { kind: "saved"; at: number }
    | { kind: "note"; text: string }
    | { kind: "error"; message: string };
}

export type SaveEvent =
  | { type: "start" }
  | { type: "success"; at: number }
  | { type: "note"; text: string }
  /** Drawn and kept in this browser: done with, and not saved yet. */
  | { type: "kept" }
  | { type: "failure"; message: string };

export const INITIAL_SAVE_STATUS: SaveStatus = {
  pending: 0,
  last: { kind: "idle" },
};

export function saveStatusReducer(
  state: SaveStatus,
  event: SaveEvent,
): SaveStatus {
  switch (event.type) {
    case "start":
      return { ...state, pending: state.pending + 1 };
    case "success":
      return {
        pending: Math.max(0, state.pending - 1),
        last: { kind: "saved", at: event.at },
      };
    case "note":
      return state.last.kind === "error"
        ? state
        : { ...state, last: { kind: "note", text: event.text } };
    case "kept":
      return {
        pending: Math.max(0, state.pending - 1),
        // What was said about an earlier press has been read by now.
        last:
          state.last.kind === "error" || state.last.kind === "note"
            ? { kind: "idle" }
            : state.last,
      };
    case "failure":
      return {
        pending: Math.max(0, state.pending - 1),
        last: { kind: "error", message: event.message },
      };
  }
}

export type SaveStatusView =
  | { tone: "idle" }
  | { tone: "saving" | "saved" | "note" | "error"; text: string };

/** Under a minute reads "just now"; after that, whole minutes, then hours. */
function ago(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  return `${hours} h ago`;
}

export function saveStatusView(
  status: SaveStatus,
  now: number,
): SaveStatusView {
  if (status.pending > 0 || status.held === "sending") {
    return { tone: "saving", text: "Saving…" };
  }
  // Not over a refusal or a note, which are about the last press.
  if (
    status.held === "waiting" &&
    status.last.kind !== "error" &&
    status.last.kind !== "note"
  ) {
    return { tone: "saving", text: "Saved on this device" };
  }
  switch (status.last.kind) {
    case "idle":
      return { tone: "idle" };
    case "saved":
      return {
        tone: "saved",
        text: `Saved · ${ago(Math.max(0, now - status.last.at))}`,
      };
    case "note":
      return { tone: "note", text: status.last.text };
    case "error":
      return { tone: "error", text: `Not saved · ${status.last.message}` };
  }
}
