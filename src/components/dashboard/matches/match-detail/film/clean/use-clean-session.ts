"use client";

import { useCallback, useMemo, useState } from "react";

import type { MatchPoint } from "@/lib/data/match-points-server";
import {
  applyLabelPointPatch,
  applyLabelShotPatch,
  labelShotValues,
  type LabelPointPatch,
  type LabelShotPatch,
} from "@/lib/services/labels/edit";
import { endingPatchForShotChange } from "@/lib/services/labels/ending-derived";
import type { LabelMarks } from "@/lib/services/labels/marks";
import {
  applyPlayerSwitch,
  planPlayerSwitch,
} from "@/lib/services/labels/player-swap";
import { labelScores, type LabelScores } from "@/lib/services/labels/score";
import { withLiveScoreMarks } from "@/lib/services/labels/score-marks";
import { labelProgress, type LabelPoint } from "@/lib/services/labels/session";
import { positionPatch } from "@/lib/services/labels/shot-derived";

import type { CourtPoint } from "./clean-edits";
import {
  readsAsAdScoring,
  serveSidesOf,
  toLabelPoints,
  toMatchPoints,
} from "./clean-label-points";

/**
 * Clean match (prototype): the label console's session, held in the
 * browser for one visit. The rows are the console's `LabelPoint`s, edited
 * with the console's own pure writers — `applyLabelShotPatch`, the ending
 * that follows a shot change (`endingPatchForShotChange`), the player switch,
 * a placement's derived call (`positionPatch`) — so the rail, its checks and
 * its scores behave as they do there. Nothing is written anywhere: Undo and
 * Redo walk an in-memory history, and leaving the page drops it.
 */
export interface CleanSession {
  /** The console's rows, as edited. */
  rows: LabelPoint[];
  /** The rows read back for the film: stops, board and court follow them. */
  points: MatchPoint[];
  /** The analysis's own points, untouched. */
  source: readonly MatchPoint[];
  adScoring: boolean;
  scores: LabelScores;
  /** The console's live marks: the score checks and the row checks. */
  marks: LabelMarks;
  checked: number;
  total: number;
  /** Points changed from Advantage's reading — "Update stats · N". */
  changed: number;
  canUndo: boolean;
  canRedo: boolean;
  undo(): void;
  redo(): void;
  patchShot(shotId: string, patch: LabelShotPatch): void;
  patchPoint(pointId: string, patch: LabelPointPatch): void;
  placeShot(shotId: string, end: "contact" | "landing", at: CourtPoint): void;
  setChecked(pointId: string, checked: boolean): void;
  switchPlayers(pointId: string): void;
  resetShot(shotId: string): void;
  resetPoint(pointId: string): void;
  resetAll(): void;
}

interface History {
  past: LabelPoint[][];
  now: LabelPoint[];
  future: LabelPoint[][];
}

function pointOfShot(rows: readonly LabelPoint[], shotId: string) {
  return rows.find((p) => p.shots.some((s) => s.id === shotId)) ?? null;
}

function replace(
  rows: readonly LabelPoint[],
  id: string,
  next: (point: LabelPoint) => LabelPoint,
): LabelPoint[] {
  return rows.map((p) => (p.id === id ? next(p) : p));
}

/** A shot change, with the point's ending following it as the console's does. */
function withShotChange(
  rows: readonly LabelPoint[],
  shotId: string,
  change: (shot: LabelPoint["shots"][number]) => LabelPoint["shots"][number],
): LabelPoint[] {
  const before = pointOfShot(rows, shotId);
  if (!before) return [...rows];
  const after: LabelPoint = {
    ...before,
    shots: before.shots.map((s) => (s.id === shotId ? change(s) : s)),
  };
  const ending = endingPatchForShotChange(before, after, false);
  const settled = ending ? applyLabelPointPatch(after, ending) : after;
  return replace(rows, before.id, () => settled);
}

export function useCleanSession(
  source: readonly MatchPoint[],
  /** `Match.adScoring`, the match record's format; null falls back to the points. */
  matchAdScoring: boolean | null = null,
): CleanSession {
  // Seeded once per visit: the edits are against the points as they were
  // when the cleaner arrived.
  const [seeded] = useState(() => toLabelPoints(source));
  const [adScoring] = useState(
    () => matchAdScoring ?? readsAsAdScoring(source),
  );
  // Where each opening serve was hit from, as the analysis placed it: the
  // console reads these off the vendor file (`LabelMarks.serveSides`); here
  // they come off the rows, so the side checks ("Wrong side for the score",
  // "Same side twice") run in the room as they do there. A serve the cleaner
  // moves is read from its new place by the marks themselves
  // (`labelledServeSide`).
  const [baseMarks] = useState<LabelMarks>(() => ({
    points: {},
    shots: {},
    suggestions: [],
    serveSides: serveSidesOf(seeded),
  }));
  const [history, setHistory] = useState<History>(() => ({
    past: [],
    now: seeded,
    future: [],
  }));
  const rows = history.now;

  const commit = useCallback(
    (next: (rows: LabelPoint[]) => LabelPoint[]) =>
      setHistory((h) => {
        const after = next(h.now);
        return { past: [...h.past, h.now], now: after, future: [] };
      }),
    [],
  );

  const seededPoint = useCallback(
    (id: string) => seeded.find((p) => p.id === id) ?? null,
    [seeded],
  );

  const scores = useMemo(() => labelScores(rows, adScoring), [rows, adScoring]);
  const marks = useMemo(
    () => withLiveScoreMarks(baseMarks, rows, adScoring, scores),
    [baseMarks, rows, adScoring, scores],
  );
  const points = useMemo(
    () => toMatchPoints(rows, seeded, source),
    [rows, seeded, source],
  );
  const { checked, total } = labelProgress(rows);
  const changed = rows.filter((p) => {
    const was = seededPoint(p.id);
    if (!was) return false;
    return (
      p.winner !== was.winner ||
      p.ending !== was.ending ||
      p.errorKind !== was.errorKind ||
      p.shots.some((s, i) => s.status !== "kept" || s !== was.shots[i])
    );
  }).length;

  return {
    rows,
    points,
    source,
    adScoring,
    scores,
    marks,
    checked,
    total,
    changed,
    canUndo: history.past.length > 0,
    canRedo: history.future.length > 0,
    undo: useCallback(
      () =>
        setHistory((h) =>
          h.past.length === 0
            ? h
            : {
                past: h.past.slice(0, -1),
                now: h.past[h.past.length - 1],
                future: [h.now, ...h.future],
              },
        ),
      [],
    ),
    redo: useCallback(
      () =>
        setHistory((h) =>
          h.future.length === 0
            ? h
            : {
                past: [...h.past, h.now],
                now: h.future[0],
                future: h.future.slice(1),
              },
        ),
      [],
    ),
    patchShot: useCallback(
      (shotId, patch) =>
        commit((r) =>
          withShotChange(r, shotId, (s) => applyLabelShotPatch(s, patch)),
        ),
      [commit],
    ),
    patchPoint: useCallback(
      (pointId, patch) =>
        commit((r) =>
          replace(r, pointId, (p) => applyLabelPointPatch(p, patch)),
        ),
      [commit],
    ),
    placeShot: useCallback(
      (shotId, end, at) =>
        commit((r) =>
          withShotChange(r, shotId, (s) =>
            applyLabelShotPatch(s, positionPatch(labelShotValues(s), end, at)),
          ),
        ),
      [commit],
    ),
    setChecked: useCallback(
      (pointId, isChecked) =>
        commit((r) =>
          replace(r, pointId, (p) => ({
            ...p,
            checkedAt: isChecked ? new Date().toISOString() : null,
          })),
        ),
      [commit],
    ),
    switchPlayers: useCallback(
      (pointId) =>
        commit((r) =>
          replace(r, pointId, (p) => {
            const plan = planPlayerSwitch(p);
            if (!("ok" in plan)) return p;
            const byId = new Map(plan.shots.map((w) => [w.id, w]));
            const switched = applyPlayerSwitch(p, plan.write);
            return {
              ...switched,
              shots: switched.shots.map((s) => {
                const w = byId.get(s.id);
                return w
                  ? {
                      ...s,
                      hitter: w.hitter,
                      status: w.status,
                      statusBeforeDelete: w.status_before_delete,
                    }
                  : s;
              }),
            };
          }),
        ),
      [commit],
    ),
    resetShot: useCallback(
      (shotId) =>
        commit((r) => {
          const was = seeded
            .flatMap((p) => p.shots)
            .find((s) => s.id === shotId);
          return was ? withShotChange(r, shotId, () => was) : r;
        }),
      [commit, seeded],
    ),
    resetPoint: useCallback(
      (pointId) =>
        commit((r) =>
          replace(r, pointId, (p) => {
            const was = seededPoint(pointId);
            return was ? { ...was, checkedAt: p.checkedAt } : p;
          }),
        ),
      [commit, seededPoint],
    ),
    resetAll: useCallback(
      () =>
        commit((r) =>
          seeded.map((was) => {
            const now = r.find((p) => p.id === was.id);
            return now?.checkedAt ? { ...was, checkedAt: now.checkedAt } : was;
          }),
        ),
      [commit, seeded],
    ),
  };
}
