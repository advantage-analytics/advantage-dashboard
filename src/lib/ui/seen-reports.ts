/**
 * Which analyzed matches the viewer has already opened.
 *
 * The account remembers (`match_report_views`, `lib/data/report-views.ts`).
 * This browser's `localStorage` is kept beside it for two jobs only: clearing
 * a dot at once, before the list's server rows are read again, and standing in
 * when the account's rows could not be read. It was the only memory until
 * 2026-12-22, so a new device or cleared site data brought every dot back.
 */

import { useEffect, useState } from "react";

const STORAGE_KEY = "advantage.seenReports";

/**
 * Fired in-tab whenever a report is marked seen. The `storage` event only
 * reaches OTHER tabs, and the Matches list stays mounted while a report is
 * open (the router keeps the page alive), so without this the list's dots were
 * computed once and never cleared after the report had been read.
 */
const SEEN_EVENT = "advantage:report-seen";

function readSet(): Set<string> {
  if (typeof window === "undefined") return new Set();
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed)
      ? new Set(parsed.filter((v): v is string => typeof v === "string"))
      : new Set();
  } catch {
    return new Set();
  }
}

function writeSet(ids: Set<string>): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify([...ids]));
  } catch {
    // ignore quota / privacy mode
  }
}

export function isSeenReport(matchId: string): boolean {
  return readSet().has(matchId);
}

/** Every id NOT in this set, among the ones passed in, is unseen. */
export function unseenReportIds(matchIds: readonly string[]): string[] {
  const seen = readSet();
  return matchIds.filter((id) => !seen.has(id));
}

export function markReportSeen(matchId: string): void {
  const seen = readSet();
  if (seen.has(matchId)) return;
  seen.add(matchId);
  writeSet(seen);
  if (typeof window !== "undefined")
    window.dispatchEvent(new Event(SEEN_EVENT));
}

const without = (ids: readonly string[], opened: readonly string[]) => {
  const drop = new Set(opened);
  return ids.filter((id) => !drop.has(id));
};

/**
 * Which of these ids are unseen: opened neither on the account (`openedIds`)
 * nor in this browser.
 *
 * The first render uses `openedIds` alone, so the server and the browser agree
 * and the dots are there from the first paint; `localStorage`, which the
 * server cannot read, is applied after mount. With no `openedIds` (null: the
 * read failed) the first render marks nothing, and this browser's memory
 * decides after mount.
 */
export function useUnseenReportIds(
  candidateIds: readonly string[],
  openedIds: readonly string[] | null = null,
): Set<string> {
  const key = candidateIds.join(",");
  const openedKey = openedIds?.join(",") ?? "";
  const [unseen, setUnseen] = useState<Set<string>>(
    () => new Set(openedIds ? without(candidateIds, openedIds) : []),
  );

  useEffect(() => {
    const candidates = without(
      key ? key.split(",") : [],
      openedKey ? openedKey.split(",") : [],
    );
    const sync = () => setUnseen(new Set(unseenReportIds(candidates)));
    sync();
    // Re-read when a report is opened here, in another tab, or when this page
    // is shown again after being kept alive in the background.
    window.addEventListener(SEEN_EVENT, sync);
    window.addEventListener("storage", sync);
    document.addEventListener("visibilitychange", sync);
    return () => {
      window.removeEventListener(SEEN_EVENT, sync);
      window.removeEventListener("storage", sync);
      document.removeEventListener("visibilitychange", sync);
    };
    // Both keys are stable joins — re-derives whenever either id set changes.
  }, [key, openedKey]);

  return unseen;
}
