"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { flushSync } from "react-dom";

import {
  packRows,
  type WirePoint,
} from "@/lib/services/labels/clean-save-wire";
import type { LabelPoint } from "@/lib/services/labels/session";

import type { SaveCleanMatch } from "./clean-request-context";
import type { CleanSession } from "./use-clean-session";

/**
 * Check match saves by itself: a moment after the last edit, one save at a
 * time. What has not been saved is always in this browser too
 * (`clean-store.ts`), so a save that cannot be sent loses nothing: it is
 * tried again when the connection is back, and carried on with after a
 * reload.
 */

/** After the last edit. An answer and the tick after it are one save. */
const PAUSE_MS = 2000;
/** Edits that never pause are saved this often all the same. */
const LONGEST_MS = 15_000;
/** The first wait before trying again; it doubles, to `RETRY_MAX_MS`. */
const RETRY_MS = 4000;
const RETRY_MAX_MS = 60_000;
/** How long leaving with points still to check waits on the last save. */
const LEAVE_MS = 8000;

export type SaveStatus =
  | { kind: "none" | "saved" | "saving" | "offline" | "retrying" | "changed" }
  | { kind: "refused"; error: string }
  /** All saved but this one, which is not finished. */
  | { kind: "held"; error: string; pointId: string };

type Trouble = Exclude<SaveStatus, { kind: "none" | "saved" | "saving" }>;

/** How a save went, for whoever is waiting on it. */
type Outcome = { ok: true; held: string | null } | { ok: false };

/** What the checker did, not what the list filled in as it opened. */
const edited = (clean: CleanSession) =>
  clean.unsaved && (clean.canUndo || clean.canRedo);

export type CleanAutosave = ReturnType<typeof useCleanAutosave>;

export function useCleanAutosave({
  clean,
  matchId,
  save,
  cleaning,
  left,
  onAway,
}: {
  clean: CleanSession | null;
  matchId: string;
  save: SaveCleanMatch | null;
  cleaning: boolean;
  /** What is left to check; null while it is not counted. */
  left: number | null;
  /** The check is over and saved: read the match again. */
  onAway: () => void;
}) {
  const [trouble, setTrouble] = useState<Trouble | null>(null);
  // Left with something unsaved: it goes on trying from the report.
  const [away, setAway] = useState(false);
  const [tries, setTries] = useState(0);
  const now = useRef({ clean, save, left, cleaning, onAway });
  useLayoutEffect(() => {
    now.current = { clean, save, left, cleaning, onAway };
  });
  const running = useRef<Promise<Outcome> | null>(null);
  /** The rows the last save was made of, whatever came of it. */
  const tried = useRef<readonly LabelPoint[] | null>(null);
  const unanswered = useRef<WirePoint[] | null>(null);
  const statsBehind = useRef(false);
  const firstEdit = useRef<number | null>(null);

  const send = useCallback(
    async (leaving: boolean): Promise<Outcome> => {
      const { clean, save, left } = now.current;
      if (!clean || !save) return { ok: false };
      // Another one took these edits while this waited its turn.
      if (!leaving && !edited(clean)) {
        return { ok: true, held: null };
      }
      const fail = (next: Trouble): Outcome => {
        setTrouble(next);
        if (next.kind === "offline" || next.kind === "retrying") {
          setTries((n) => n + 1);
        }
        return { ok: false };
      };
      if (!navigator.onLine) return fail({ kind: "offline" });
      const { rows, adScoring } = clean;
      tried.current = rows;
      firstEdit.current = null;
      const wire = packRows(rows);
      const result = await save({
        matchId,
        sourceIds: [...clean.sourceIds],
        sourceKey: clean.beganFrom.exact,
        rows: wire,
        adScoring,
        startScore: clean.startScore,
        // Nothing left to check: the match is checked, and says so.
        complete: left === 0,
        going: {
          opened: clean.opened,
          leaving,
          ...(unanswered.current && { unanswered: unanswered.current }),
        },
      }).catch(() => null);
      if (!result) {
        // It may have landed all the same: the next one asks.
        unanswered.current = wire;
        return fail({ kind: navigator.onLine ? "retrying" : "offline" });
      }
      if (!result.ok) {
        if (result.code === "changed") return fail({ kind: "changed" });
        if (result.code === "refused") {
          return fail({ kind: "refused", error: result.error });
        }
        return fail({ kind: "retrying" });
      }
      unanswered.current = null;
      statsBehind.current = !result.statsRebuilt;
      const { next } = result;
      const held = next?.held[0] ?? null;
      // Before anything else runs: the next save stands on this one.
      flushSync(() => {
        setTries(0);
        setTrouble(held ? { kind: "held", ...held } : null);
        if (next) clean.savedAs(rows, adScoring, next);
      });
      if (!next) {
        clean.saved();
        now.current.onAway();
      }
      return { ok: true, held: held?.pointId ?? null };
    },
    [matchId],
  );

  /** One at a time: a save made while another runs waits for it. */
  const run = useCallback(
    async (leaving = false): Promise<Outcome> => {
      while (running.current) await running.current;
      const mine = send(leaving).finally(() => {
        if (running.current === mine) running.current = null;
      });
      running.current = mine;
      return mine;
    },
    [send],
  );

  const pending = clean !== null && save !== null && edited(clean);
  const rows = clean?.rows;
  const stopped = trouble?.kind === "changed";
  const on = (cleaning || away) && pending && !stopped;
  const waits = trouble?.kind === "offline" || trouble?.kind === "retrying";
  useEffect(() => {
    if (!on) return;
    // The same rows would only be turned down, or held back, again.
    if (!waits && tried.current === rows && trouble) return;
    firstEdit.current ??= Date.now();
    const delay = waits
      ? Math.min(RETRY_MS * 2 ** Math.max(0, tries - 1), RETRY_MAX_MS)
      : Math.min(PAUSE_MS, firstEdit.current + LONGEST_MS - Date.now());
    const timer = window.setTimeout(() => void run(), Math.max(0, delay));
    return () => window.clearTimeout(timer);
  }, [on, rows, clean?.adScoring, waits, tries, trouble, run]);
  // Back online, or about to go: no reason to wait out the pause.
  useEffect(() => {
    if (!on) return;
    const soon = () => {
      if (!running.current) void run();
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") soon();
    };
    window.addEventListener("online", soon);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("online", soon);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [on, run]);

  /** The check is over: the list starts again from what was saved. */
  const settle = useCallback(() => {
    setAway(false);
    now.current.clean?.saved();
    now.current.onAway();
  }, []);
  // Left offline, and now saved.
  const landed = away && !cleaning && clean !== null && !clean.unsaved;
  useEffect(() => {
    // The save landing is the outside event.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (landed) settle();
  }, [landed, settle]);

  /**
   * Stop checking. With nothing left the last save also writes the summary,
   * so it is waited for, and `stay` says it did not happen, with the point it
   * is about; otherwise the checker is let go, saved or not.
   */
  const leave = useCallback(async (): Promise<
    | { stay: false; saved: boolean; statsBehind: boolean }
    | { stay: true; pointId: string | null }
  > => {
    const { clean, save, left } = now.current;
    const quiet = { stay: false, saved: false, statsBehind: false } as const;
    if (!clean || !save || clean.compare) return quiet;
    const finish = left === 0;
    if (!clean.savedSoFar && !edited(clean) && !(finish && clean.unsaved)) {
      return quiet;
    }
    if (finish || edited(clean)) {
      const saving = run(true);
      const outcome = finish
        ? await saving
        : await Promise.race([
            saving,
            new Promise<Outcome>((done) =>
              window.setTimeout(() => done({ ok: false }), LEAVE_MS),
            ),
          ]);
      const undone = !outcome.ok || outcome.held !== null;
      if (undone && finish) {
        return { stay: true, pointId: outcome.ok ? outcome.held : null };
      }
      if (undone) {
        setAway(!outcome.ok);
        if (outcome.ok) now.current.onAway();
        return { stay: false, saved: false, statsBehind: false };
      }
    }
    settle();
    return { stay: false, saved: true, statsBehind: statsBehind.current };
  }, [run, settle]);

  // The page is left for another one: what is waiting goes now, and a
  // finished check still gets its summary.
  useEffect(
    () => () => {
      const { clean, cleaning, left } = now.current;
      if (!clean || clean.compare || !cleaning) return;
      if (edited(clean) || (clean.savedSoFar && left === 0)) void run(true);
    },
    [run],
  );
  // Compare starts the list over from the analyst's match, and leaving it
  // starts again from the page's points, which must be the saved ones.
  const comparing = clean?.compare != null;
  const savedSoFar = clean?.savedSoFar === true;
  const hadSaved = useRef(false);
  useEffect(() => {
    if (!comparing) hadSaved.current = savedSoFar;
    else if (hadSaved.current) {
      hadSaved.current = false;
      now.current.onAway();
    }
  }, [comparing, savedSoFar]);

  const status: SaveStatus =
    trouble && (pending || trouble.kind === "changed")
      ? trouble
      : pending
        ? { kind: "saving" }
        : { kind: savedSoFar ? "saved" : "none" };
  return { status, leave };
}
