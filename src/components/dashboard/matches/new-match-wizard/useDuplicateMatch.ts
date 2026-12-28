"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { matchDay } from "@/lib/data/match-day";
import { playerPairKey } from "@/lib/matches/duplicate-match";
import {
  findDuplicateMatch,
  type DuplicateMatchFound,
} from "@/lib/wizard/duplicate-match";

/** How long the form rests before the check is asked. */
const SETTLE_MS = 500;

/**
 * The details step's duplicate check: asks, once the two names and the day
 * have settled, whether this match is already on file, and holds the
 * person's "Upload anyway".
 *
 * The answer belongs to what was asked about — these two players, this day,
 * this workspace. Change any of them and the warning is a new one, to be
 * answered again; change the video and the same answer stands.
 *
 * A failed or slow read is "nothing found": the check is a warning, never a
 * condition of saving.
 */
export function useDuplicateMatch(input: {
  /** Off the details step, and where the match being filled already exists. */
  enabled: boolean;
  programId: string | null;
  playerName: string;
  opponentName: string;
  date: string;
  durationMs: number;
}) {
  const { enabled, programId, playerName, opponentName, date, durationMs } =
    input;
  const pair = playerPairKey(playerName, opponentName);
  const day = matchDay(date);
  // What the question is about; null while there is nothing to ask yet.
  const key =
    enabled && pair && day ? `${programId ?? "me"}|${pair}|${day}` : null;

  const [result, setResult] = useState<{
    key: string;
    found: DuplicateMatchFound | null;
  } | null>(null);
  const [answeredKey, setAnsweredKey] = useState<string | null>(null);

  useEffect(() => {
    if (!key) return;
    let live = true;
    const timer = setTimeout(() => {
      void findDuplicateMatch({
        programId,
        playerName,
        opponentName,
        date,
        durationMs,
      })
        .catch(() => null)
        .then((found) => {
          if (live) setResult({ key, found });
        });
    }, SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // The names and the day are in `key`; the length only refreshes the
    // sentence.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, durationMs]);

  const found = key && result?.key === key ? result.found : null;
  const again = found !== null && answeredKey === key;
  const uploadAgain = useCallback(() => setAnsweredKey(key), [key]);
  const change = useCallback(() => setAnsweredKey(null), []);

  return useMemo(
    () => ({
      found,
      /** "Upload anyway" was pressed for this match. */
      again,
      /** The warning is on screen and unanswered: Save match waits. */
      unanswered: found !== null && !again,
      uploadAgain,
      change,
    }),
    [found, again, uploadAgain, change],
  );
}

export type DuplicateMatchCheck = ReturnType<typeof useDuplicateMatch>;
