"use client";

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { SaveCleanMatchInput } from "@/app/dashboard/matches/(detail)/[matchId]/clean-save-actions";
import { flushSync } from "react-dom";

import {
  packAgainst,
  packRows,
  type WirePoint,
} from "@/lib/services/labels/clean-save-wire";
import type { LabelPoint } from "@/lib/services/labels/session";

import { holdCheck } from "./check-lock";
import type { SaveCleanMatch } from "./clean-request-context";
import { saveAfterLeaving } from "./left-save";
import {
  storedAfter,
  type CleanSession,
  type Unanswered,
} from "./use-clean-session";

/**
 * Check match saves by itself: a minute after the last edit, every five if
 * they go on, and at once when the checker stops or looks away, one save at a
 * time. What has not been saved is always in this browser too
 * (`clean-store.ts`), so a save that cannot be sent loses nothing: it is tried
 * again when the connection is back, and carried on with after a reload.
 */

/**
 * After the last edit: idle, not between two edits. Each save reads the whole
 * match and rebuilds its stats, and half of all label edits come within four
 * seconds of the one before, 98% within a minute.
 */
const PAUSE_MS = 60_000;
/** Edits that never pause are saved this long after the first all the same. */
const LONGEST_MS = 300_000;
/**
 * Where a save is waited on: edits left behind, sent from the report, and an
 * edit to a point that was turned down, whose message stands until then.
 */
const SOON_MS = 2000;
/** The first wait before trying again; it doubles, to `RETRY_MAX_MS`. */
const RETRY_MS = 4000;
const RETRY_MAX_MS = 60_000;
/** How long leaving with points still to check waits on the last save. */
const LEAVE_MS = 8000;

export type SaveStatus =
  | { kind: "none" | "saving" | "offline" | "retrying" | "changed" }
  /** `statsBehind`: the points are in, and their stats could not be rebuilt. */
  | { kind: "saved"; statsBehind?: boolean }
  /** In this browser, and not sent yet. */
  | { kind: "waiting" }
  | { kind: "refused"; error: string }
  /** All saved but this one, which is not finished. */
  | { kind: "held"; error: string; pointId: string };

type Trouble = Exclude<
  SaveStatus,
  { kind: "none" | "saved" | "saving" | "waiting" }
>;

/** How a save went, for whoever is waiting on it. */
type Outcome =
  | {
      ok: true;
      held: string | null;
      /** What it saved: the list may have been edited since. */
      rows: readonly LabelPoint[];
      adScoring: boolean;
    }
  | { ok: false };

/** What the checker did, not what the list filled in as it opened. */
const edited = (clean: CleanSession) =>
  clean.unsaved && (clean.canUndo || clean.canRedo);

/** The save with no answer, as the next one names it beside its own rows. */
function packUnanswered(
  { rows, from, adScoring }: Unanswered,
  beside: WirePoint[],
) {
  const sent = packRows(rows);
  return {
    unanswered: { ...packAgainst(sent, beside), adScoring },
    // What its points were before it, where it changed them.
    before: packAgainst(packRows(from), sent).rows,
  };
}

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
  const [sending, setSending] = useState(false);
  // The check is this tab's (`check-lock.ts`), and not open in another.
  const [holding, setHolding] = useState(false);
  // Edits left behind on an earlier visit, or by a tab that is gone, go by
  // themselves, opened or not, once what is left is counted: a finished check
  // sent before that would not say so.
  const leftBehind = holding && clean?.goesAlone === true && left !== null;
  const now = useRef({
    clean,
    save,
    left,
    cleaning,
    away,
    leftBehind,
    onAway,
  });
  useLayoutEffect(() => {
    now.current = { clean, save, left, cleaning, away, leftBehind, onAway };
  });
  /** The page was left: what a save changes is no longer drawn, or kept. */
  const gone = useRef(false);
  const running = useRef<Promise<Outcome> | null>(null);
  /** The rows the last save was made of, whatever came of it. */
  const tried = useRef<readonly LabelPoint[] | null>(null);
  const statsBehind = useRef(false);
  const [behind, setBehind] = useState(false);
  const firstEdit = useRef<number | null>(null);

  /** The session as a save leaves it, for the next one: at once, drawn or not. */
  const moveOn = useCallback((change: Partial<CleanSession>) => {
    const { clean } = now.current;
    if (clean) now.current = { ...now.current, clean: { ...clean, ...change } };
  }, []);

  const send = useCallback(
    async (asked: boolean): Promise<Outcome> => {
      const { clean, save, left, away, cleaning } = now.current;
      if (!clean || !save) return { ok: false };
      // Another one took these edits while this waited its turn.
      if (!asked && !edited(clean)) {
        return {
          ok: true,
          held: null,
          rows: clean.rows,
          adScoring: clean.adScoring,
        };
      }
      const fail = (next: Trouble): Outcome => {
        setTrouble(next);
        if (next.kind === "offline" || next.kind === "retrying") {
          setTries((n) => n + 1);
        }
        return { ok: false };
      };
      const tell = (unanswered: Unanswered | null) => {
        moveOn({ unanswered });
        clean.sending(unanswered);
      };
      if (!navigator.onLine) {
        // Kept as one still to go, so the next visit sends it.
        if (!clean.unanswered) {
          const { rows, adScoring, stored: from } = clean;
          tell({ rows, adScoring, from, again: false });
        }
        return fail({ kind: "offline" });
      }
      // One with no answer goes again as it was: newer edits sent in its
      // place would leave nothing to tell it by, had it landed.
      const before = clean.unanswered;
      const { rows, adScoring } = before?.again ? before : clean;
      const newest = rows === clean.rows && adScoring === clean.adScoring;
      const from = before?.again ? before.from : clean.stored;
      // Back at it since it was left: only Finish writes the summary.
      const leaving = (asked || (away && !cleaning)) && newest;
      tried.current = rows;
      firstEdit.current = null;
      setSending(true);
      tell({ rows, adScoring, from, again: true });
      const packed = packRows(rows);
      const rebuild = statsBehind.current;
      const input: SaveCleanMatchInput = {
        matchId,
        sourceIds: [...clean.sourceIds],
        sourceKey: clean.beganFrom.exact,
        rows: packed,
        adScoring,
        startScore: clean.startScore,
        // Nothing left to check: the match is checked, and says so.
        complete: left === 0 && newest,
        going: {
          opened: clean.opened,
          leaving,
          ...(rebuild && { rebuild }),
          ...(before && packUnanswered(before, packed)),
        },
      };
      const result = await save(JSON.stringify(input)).catch(() => null);
      // No answer, or saved and not read back: the same one asks again.
      if (!result || (result.ok && !result.next)) {
        return fail({ kind: navigator.onLine ? "retrying" : "offline" });
      }
      if (!result.ok) {
        if (result.code) tell(null);
        else tell({ rows, adScoring, from, again: false });
        if (result.code === "changed") return fail({ kind: "changed" });
        if (result.code === "refused") {
          return fail({ kind: "refused", error: result.error });
        }
        return fail({ kind: "retrying" });
      }
      // Checks alone rebuild nothing, unless asked to: still behind if not.
      if (rebuild || result.changed > 0 || !result.statsRebuilt) {
        statsBehind.current = !result.statsRebuilt;
      }
      const next = result.next!;
      const held = next.held[0] ?? null;
      const latest = now.current.clean ?? clean;
      moveOn({
        sourceIds: next.sourceIds,
        beganFrom: next.keys,
        opened: next.opened,
        stored: storedAfter(clean.stored, rows, next.putBack),
        savedSoFar: true,
        unanswered: null,
        unsaved:
          held !== null ||
          latest.rows !== rows ||
          latest.adScoring !== adScoring,
      });
      // Before anything else runs: the next save stands on this one.
      flushSync(() => {
        setTries(0);
        setBehind(statsBehind.current);
        setTrouble(held ? { kind: "held", ...held } : null);
        clean.savedAs(
          rows,
          adScoring,
          next,
          // Left for good with nothing more to save: no copy to come back to.
          gone.current &&
            now.current.clean?.unsaved === false &&
            (away || left === 0),
        );
      });
      // Sent from the report, which shows the match as it was.
      if (!gone.current && !now.current.cleaning && !now.current.away) {
        now.current.onAway();
      }
      return { ok: true, held: held?.pointId ?? null, rows, adScoring };
    },
    [matchId, moveOn],
  );

  /** One at a time: a save made while another runs waits for it. */
  const run = useCallback(
    async (leaving = false): Promise<Outcome> => {
      while (running.current) await running.current;
      const mine = send(leaving).finally(() => {
        if (running.current === mine) running.current = null;
        setSending(false);
      });
      running.current = mine;
      return mine;
    },
    [send],
  );

  /** Save until nothing newer waits: edits go on while one is on its way. */
  const drain = useCallback(async (): Promise<Outcome> => {
    for (;;) {
      const outcome = await run(true);
      const { clean } = now.current;
      if (
        !outcome.ok ||
        !clean ||
        (clean.rows === outcome.rows && clean.adScoring === outcome.adScoring)
      ) {
        return outcome;
      }
    }
  }, [run]);

  const pending = clean !== null && save !== null && edited(clean);
  const rows = clean?.rows;
  const stored = clean?.beganFrom.exact;
  const stopped = trouble?.kind === "changed";
  const on = (cleaning || away || leftBehind) && pending && !stopped;
  const waits = trouble?.kind === "offline" || trouble?.kind === "retrying";
  /** The same rows would only be turned down, or held back, again. */
  const spent = useCallback(
    () => !waits && trouble !== null && tried.current === rows,
    [waits, trouble, rows],
  );
  useEffect(() => {
    if (!on || spent()) return;
    firstEdit.current ??= Date.now();
    const rowOf = (list: readonly LabelPoint[] | null | undefined) =>
      trouble?.kind === "held"
        ? list?.find((row) => row.id === trouble.pointId)
        : undefined;
    const soon =
      !cleaning ||
      (trouble !== null &&
        // One point held back does not hurry the edits to the others.
        (trouble.kind !== "held" || rowOf(rows) !== rowOf(tried.current)));
    const delay = waits
      ? Math.min(RETRY_MS * 2 ** Math.max(0, tries - 1), RETRY_MAX_MS)
      : document.visibilityState === "hidden"
        ? // Made while the last save was going, and the checker has left since.
          0
        : soon
          ? SOON_MS
          : Math.min(PAUSE_MS, firstEdit.current + LONGEST_MS - Date.now());
    const timer = window.setTimeout(() => void run(), Math.max(0, delay));
    return () => window.clearTimeout(timer);
    // `stored`: an earlier save sent again leaves newer edits still to go.
  }, [
    on,
    rows,
    clean?.adScoring,
    stored,
    waits,
    cleaning,
    tries,
    trouble,
    spent,
    run,
  ]);
  // Back online, or about to go: no reason to wait.
  useEffect(() => {
    if (!on) return;
    const atOnce = () => {
      if (spent()) return;
      if (!running.current) void run();
    };
    const hidden = () => {
      if (document.visibilityState === "hidden") atOnce();
    };
    window.addEventListener("online", atOnce);
    document.addEventListener("visibilitychange", hidden);
    return () => {
      window.removeEventListener("online", atOnce);
      document.removeEventListener("visibilitychange", hidden);
    };
  }, [on, run, spent]);

  // Held for as long as anything here is unsaved, so another tab never sends
  // what this one is still working on.
  const working = cleaning || away;
  const wanted =
    save !== null && (working || (pending && clean?.goesAlone === true));
  useEffect(() => {
    if (!wanted) return;
    return holdCheck(matchId, working, setHolding);
  }, [wanted, working, matchId]);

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
   * is about; otherwise the checker is let go, saved or not. So it is where
   * the room itself is closing: there is nothing to stay in.
   */
  const leave = useCallback(
    async (
      closing = false,
    ): Promise<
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
      if (finish || edited(clean) || statsBehind.current) {
        const saving = drain();
        const stays = finish && !closing;
        const outcome = stays
          ? await saving
          : await Promise.race([
              saving,
              new Promise<Outcome>((done) =>
                window.setTimeout(() => done({ ok: false }), LEAVE_MS),
              ),
            ]);
        const undone = !outcome.ok || outcome.held !== null;
        if (undone && stays) {
          return { stay: true, pointId: outcome.ok ? outcome.held : null };
        }
        if (undone) {
          setAway(!outcome.ok);
          if (outcome.ok) now.current.onAway();
          return quiet;
        }
      }
      settle();
      return { stay: false, saved: true, statsBehind: statsBehind.current };
    },
    [drain, settle],
  );

  // The page is left for another one: what is waiting goes now, and a
  // finished check still gets its summary.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      const { clean, cleaning, away, leftBehind, left } = now.current;
      if (!clean || clean.compare) return;
      const owed =
        ((cleaning || away || leftBehind) && edited(clean)) ||
        (cleaning && clean.savedSoFar && left === 0);
      const last = owed
        ? drain()
        : (running.current ?? (clean.savedSoFar ? Promise.resolve() : null));
      if (!last) return;
      const letGo = holdCheck(matchId, true);
      // Coming straight back waits for it (`AfterLeftSave`).
      void saveAfterLeaving(matchId, last).then(letGo);
    };
  }, [drain, matchId]);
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
        ? { kind: sending ? "saving" : "waiting" }
        : savedSoFar
          ? { kind: "saved", statsBehind: behind }
          : { kind: "none" };
  return { status, leave };
}
