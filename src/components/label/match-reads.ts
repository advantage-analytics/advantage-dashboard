import { useEffect, useState } from "react";
import type { LabelMatchResult } from "@/lib/data/label-match-server";
import { actionRejectedWith } from "@/lib/ui/action-rejected";

/**
 * The boards read a match before its card is pressed, so a dialog opens with
 * its match already in it: a labeller's own once the page has settled, an
 * admin's when the pointer rests on its card. One of these lives as long as its board: a
 * board opened again starts over, and never shows an older visit's reading.
 */

/** One board card's match, as it stands on the board. */
export interface MatchKey {
  sessionId: string;
  /** Moves when the match is published or sent back: a reading from before is no use. */
  version: string;
}

export interface MatchReads {
  /** The last good reading, however old. */
  peek: (match: MatchKey) => LabelMatchResult | null;
  /** That reading is recent enough to act on without asking again. */
  fresh: (match: MatchKey) => boolean;
  /** Read now, or join the read already running. `again` always asks anew. */
  read: (match: MatchKey, again?: boolean) => Promise<LabelMatchResult>;
  /** Read these in the background, first ones first; the rest are dropped. */
  warm: (matches: readonly MatchKey[]) => void;
}

/** How long a reading stands before an opened dialog checks it again. */
export const FRESH_MS = 30_000;
/** Background reads at once, and in all: a match is several queries. */
export const WARM_AT_ONCE = 2;
export const WARM_MOST = 12;

const keyOf = (match: MatchKey) => `${match.sessionId}|${match.version}`;

/** A card's `MatchKey`; null for a match nobody has started. */
export function matchKey(row: {
  sessionId?: string | null;
  publishedAt: string | null;
  sentBack: { at: string } | null;
}): MatchKey | null {
  return row.sessionId
    ? {
        sessionId: row.sessionId,
        version: `${row.publishedAt ?? ""}|${row.sentBack?.at ?? ""}`,
      }
    : null;
}

export function createMatchReads(
  ask: (sessionId: string) => Promise<LabelMatchResult>,
  now: () => number = Date.now,
): MatchReads {
  const held = new Map<string, { result: LabelMatchResult; at: number }>();
  const running = new Map<string, Promise<LabelMatchResult>>();
  let queue: readonly MatchKey[] = [];
  let warming = 0;

  const read: MatchReads["read"] = (match, again = false) => {
    const key = keyOf(match);
    const already = running.get(key);
    if (already && !again) return already;
    const at = now();
    const asked = ask(match.sessionId)
      .catch(actionRejectedWith("This match could not be read."))
      .then((result) => {
        // A newer read of the same match is the one to keep.
        if (running.get(key) === asked) {
          running.delete(key);
          if ("ok" in result) held.set(key, { result, at });
        }
        return result;
      });
    running.set(key, asked);
    return asked;
  };

  const next = () => {
    while (warming < WARM_AT_ONCE && queue.length > 0) {
      const [match, ...rest] = queue;
      queue = rest;
      const key = keyOf(match);
      if (held.has(key) || running.has(key)) continue;
      warming += 1;
      void read(match).then(() => {
        warming -= 1;
        next();
      });
    }
  };

  return {
    peek: (match) => held.get(keyOf(match))?.result ?? null,
    fresh: (match) => {
      const entry = held.get(keyOf(match));
      return entry !== undefined && now() - entry.at < FRESH_MS;
    },
    read,
    warm: (matches) => {
      queue = matches.slice(0, WARM_MOST);
      next();
    },
  };
}

/**
 * A board's reads, with `matches` read once the page has settled. A null is a
 * card nobody has started (`matchKey`), with nothing to read.
 */
export function useMatchReads(
  ask: (sessionId: string) => Promise<LabelMatchResult>,
  matches: readonly (MatchKey | null)[] = [],
): MatchReads {
  const [reads] = useState(() => createMatchReads(ask));
  const wanted = JSON.stringify(matches.filter((match) => match !== null));
  useEffect(() => {
    const warm = () => reads.warm(JSON.parse(wanted) as MatchKey[]);
    // After the board has painted and settled.
    const timer = setTimeout(warm, 200);
    return () => {
      clearTimeout(timer);
      reads.warm([]);
    };
  }, [reads, wanted]);
  return reads;
}

/**
 * A GET, not a server action: the browser runs actions one at a time, so a
 * read behind another action would wait for it, and warming would hold up
 * every press on the board.
 */
export function fetchLabelMatch(audience: "admin" | "labeller") {
  return async (sessionId: string): Promise<LabelMatchResult> => {
    const response = await fetch(
      `/api/label-matches/${encodeURIComponent(sessionId)}?as=${audience}`,
    );
    return (await response.json()) as LabelMatchResult;
  };
}
