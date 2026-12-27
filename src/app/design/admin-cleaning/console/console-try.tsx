"use client";

import type { LabelFirstRunKind } from "@/lib/labels/first-run";
import { useState } from "react";
import {
  LabelConsole,
  type LabelConsoleOperations,
} from "@/components/admin/labels/label-console";
import {
  pointEndingPatch,
  shotEndingPatch,
  withReconciledEndings,
} from "@/components/admin/labels/ending-follow";
import { addShotRows } from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import {
  applyLabelPointPatch,
  applyLabelShotPatch,
} from "@/lib/services/labels/edit";
import {
  applyGameWrites,
  planGameServer,
} from "@/lib/services/labels/game-operations";
import {
  applyShotSwaps,
  type ShotSwapWrite,
} from "@/lib/services/labels/player-swap";
import { LABEL_MARK_META, type LabelMarks } from "@/lib/services/labels/marks";
import {
  applyPointDelete,
  applyPointMove,
  applyPointRestore,
  applyShotDelete,
  applyShotRestore,
  applyShotsRemoved,
  applyShotsRestored,
  deadBallReason,
  deadBallsAfterMiss,
  destinationServerIn,
  planPointMove,
  shotsRemovedAfter,
  type LabelGame,
} from "@/lib/services/labels/operations";
import {
  applyPointCombine,
  planPointCombine,
} from "@/lib/services/labels/point-combine";
import {
  applyPointSplit,
  draftSplitPoint,
  planPointSplit,
} from "@/lib/services/labels/point-split";
import { applyShotReset } from "@/lib/services/labels/reset";
import type {
  LabelPoint,
  LabelSession,
  LabelShot,
  LabelSide,
} from "@/lib/services/labels/session";
import { applyDismiss } from "@/lib/services/labels/suggestions";
import { planSeen, planUnseen } from "@/lib/services/labels/unseen";
import { FILM_URL } from "./film";
import { FULL_NAMES, NET_HEIGHT, missingShotGame } from "../fixture";

const NOT_HERE = "Not on this test page.";
const SESSION_ID = "admin-cleaning-try";
const no = async () => ({ error: NOT_HERE });

/** The rows as a server would hold them, and the console's writes to them. */
function memory(start: LabelPoint[]) {
  let rows = start;
  let past: LabelPoint[][] = [];
  let future: LabelPoint[][] = [];
  let joining = false;
  /** Run a write, filed under the newest undo step where `joins`. */
  const inStep = <T,>(joins: boolean, run: () => T): T => {
    joining = joins && past.length > 0;
    try {
      return run();
    } finally {
      joining = false;
    }
  };
  const write = (next: LabelPoint[]) => {
    if (!joining) past = [...past, rows];
    future = [];
    rows = next;
  };
  /** One write after another, each taking as long as a real one does. */
  let queue: Promise<unknown> = Promise.resolve();
  const inTurn = <T,>(run: () => T): Promise<T> => {
    const answer = queue.then(async () => {
      await new Promise((done) => setTimeout(done, 200));
      return run();
    });
    queue = answer;
    return answer;
  };
  /** What the console needs to redraw after `rows` went back or forward. */
  const goTo = (next: LabelPoint[]) => {
    const was = rows;
    rows = next;
    return {
      changed: rows.filter((p) => !was.includes(p)),
      removedPointIds: was
        .filter((p) => !rows.some((r) => r.id === p.id))
        .map((p) => p.id),
    };
  };
  const shotOf = (id: string) =>
    rows.flatMap((p) => p.shots).find((s) => s.id === id);
  const setShot = (id: string, next: (shot: LabelShot) => LabelShot) => {
    write(
      rows.map((p) =>
        p.shots.some((s) => s.id === id)
          ? { ...p, shots: p.shots.map((s) => (s.id === id ? next(s) : s)) }
          : p,
      ),
    );
    return shotOf(id)!;
  };
  /** A point's ending once its strokes changed, settled as the server does. */
  const settled = (was: LabelPoint) => {
    const now = rows.find((p) => p.id === was.id)!;
    const patch = shotEndingPatch(was, now, true);
    if (!patch) return {};
    const point = applyLabelPointPatch(now, patch);
    rows = rows.map((p) => (p === now ? point : p));
    const { ending, endedBy, winner, status } = point;
    return { point: { ending, endedBy, winner, status } };
  };
  const ownerOf = (id: string) =>
    rows.find((p) => p.shots.some((s) => s.id === id))!;
  const setPoint = (id: string, next: (point: LabelPoint) => LabelPoint) => {
    write(rows.map((p) => (p.id === id ? next(p) : p)));
    return rows.find((p) => p.id === id)!;
  };

  /** The points moved into `to`, one after the other, as one write. */
  const movePoints = (ids: string[], to: LabelGame, switchServer: boolean) => {
    let next = rows;
    const moves = [];
    for (const id of ids) {
      const plan = planPointMove(
        next.find((p) => p.id === id)!,
        to,
        destinationServerIn(next, id, to),
        switchServer,
      );
      if ("error" in plan) return plan;
      next = applyShotSwaps(
        next.map((p) => (p.id === id ? applyPointMove(p, plan.write) : p)),
        plan.shots,
      );
      moves.push({ id, shots: plan.shots });
    }
    write(next);
    return moves.map(({ id, shots }) => {
      const p = next.find((row) => row.id === id)!;
      return {
        ok: true as const,
        id,
        status: p.status,
        server: p.server!,
        setNumber: p.setNumber!,
        gameNumber: p.gameNumber!,
        winner: p.winner,
        endedBy: p.endedBy,
        gameStartLocked: p.gameStartLocked,
        shots,
      };
    });
  };

  /** Whole games given their servers, as one write. */
  const setServers = (
    games: { game: LabelGame; server: LabelSide }[],
    restore: boolean,
  ) => {
    const was = rows;
    const shots: ShotSwapWrite[] = [];
    let next = rows;
    for (const { game, server } of games) {
      const plan = planGameServer(next, game, server, { restore });
      if ("error" in plan) return plan;
      next = applyShotSwaps(applyGameWrites(next, plan.writes), plan.shots);
      shots.push(...plan.shots);
    }
    write(next);
    return {
      ok: true as const,
      points: rows
        .filter((p) => !was.includes(p))
        .map((p) => ({
          id: p.id,
          server: p.server!,
          gameType: p.gameType,
          status: p.status,
          winner: p.winner,
          endedBy: p.endedBy,
        })),
      shots,
    };
  };

  const operations: LabelConsoleOperations = {
    completeSession: async () => ({ ok: true, status: "complete" }),
    deleteShot: async (id, reason) => {
      const was = ownerOf(id);
      const { status } = setShot(id, (s) => applyShotDelete(s, reason));
      return { ok: true as const, status, ...settled(was) };
    },
    restoreShot: async (id) => {
      const was = ownerOf(id);
      const { status } = setShot(id, applyShotRestore);
      return { ok: true as const, status, ...settled(was) };
    },
    removeShotsAfter: async (id) => {
      const point = rows.find((p) => p.shots.some((s) => s.id === id))!;
      const removed = shotsRemovedAfter(point.shots, id, true).map((s) => ({
        id: s.id,
        statusBeforeDelete: s.status as "kept" | "edited" | "added",
      }));
      setPoint(point.id, (p) => ({
        ...p,
        shots: applyShotsRemoved(p.shots, removed),
      }));
      return { ok: true, removed, ...settled(point) };
    },
    restoreShots: async (ids) => {
      const was = ownerOf(ids[0]);
      const restored = ids.map((id) => ({
        id,
        status: shotOf(id)?.statusBeforeDelete ?? ("kept" as const),
      }));
      write(
        rows.map((p) =>
          p.shots.some((s) => ids.includes(s.id))
            ? { ...p, shots: applyShotsRestored(p.shots, restored) }
            : p,
        ),
      );
      return { ok: true as const, restored, ...settled(was) };
    },
    deletePoint: async (id) => ({
      ok: true,
      status: setPoint(id, applyPointDelete).status,
    }),
    restorePoint: async (id) => ({
      ok: true,
      status: setPoint(id, applyPointRestore).status,
    }),
    addShot: async (pointId, afterId, _film, shotId) => {
      const id = shotId ?? crypto.randomUUID();
      const was = rows.find((p) => p.id === pointId)!;
      const next = addShotRows(rows, pointId, afterId, id);
      if ("error" in next) return next;
      write(next);
      return { ok: true as const, shot: shotOf(id)!, ...settled(was) };
    },
    setChecked: async (id, checked) => ({
      ok: true,
      checkedAt: setPoint(id, (p) => ({
        ...p,
        checkedAt: checked ? new Date().toISOString() : null,
      })).checkedAt,
    }),
    resetShot: async (id) => {
      const was = ownerOf(id);
      const { status } = setShot(id, applyShotReset);
      return { ok: true as const, status, ...settled(was) };
    },
    dismissSuggestion: async (id, key) => ({
      ok: true,
      dismissed: setPoint(id, (p) => applyDismiss(p, key)).dismissed ?? [],
    }),
    combinePoints: async (id, direction, openingServe) => {
      const plan = planPointCombine(rows, id, direction, openingServe);
      if ("error" in plan) return plan;
      const combine = plan.write;
      write(
        withReconciledEndings(
          applyPointCombine(rows, combine),
          [combine.keptId],
          true,
        ),
      );
      const kept = rows.find((p) => p.id === combine.keptId)!;
      return {
        ok: true,
        kept: {
          id: combine.keptId,
          ...combine.kept,
          winner: kept.winner,
          ending: kept.ending,
          ended_by: kept.endedBy,
        },
        removed: { id: combine.removedId, ...combine.removed },
        retyped: combine.retyped.map(({ shotId }) => {
          const { stroke, result, hitter, status } = shotOf(shotId)!;
          return { id: shotId, stroke, result, hitter, status };
        }),
        cleared: combine.cleared.map((shotId) => ({
          id: shotId,
          status: "deleted" as const,
          status_before_delete: "kept" as const,
          delete_reason: "dead_ball_after_fault" as const,
        })),
      };
    },
    splitPoint: async (pointId, shotId) => {
      const plan = planPointSplit(rows, pointId, shotId);
      if ("error" in plan) return plan;
      const id = crypto.randomUUID();
      write(
        withReconciledEndings(
          applyPointSplit(
            rows,
            pointId,
            draftSplitPoint(plan.write.insert, id),
            plan.write,
          ),
          [pointId, id],
          true,
        ),
      );
      const point = rows.find((p) => p.id === id)!;
      const kept = rows.find((p) => p.id === pointId)!;
      return {
        ok: true,
        point,
        anchor: {
          id: pointId,
          ...plan.write.anchor,
          winner: kept.winner,
          ending: kept.ending,
          ended_by: kept.endedBy,
        },
      };
    },
    undo: async () => {
      const last = past.at(-1);
      if (!last) {
        return {
          ok: true,
          undone: null,
          remaining: 0,
          redoable: future.length,
          changed: [],
          removedPointIds: [],
        };
      }
      past = past.slice(0, -1);
      future = [rows, ...future];
      return {
        ok: true,
        undone: "Edit",
        remaining: past.length,
        redoable: future.length,
        ...goTo(last),
      };
    },
    redo: async () => {
      const [next, ...rest] = future;
      if (!next) {
        return {
          ok: true,
          redone: null,
          remaining: 0,
          changed: [],
          removedPointIds: [],
        };
      }
      past = [...past, rows];
      future = rest;
      return {
        ok: true,
        redone: "Edit",
        remaining: future.length,
        ...goTo(next),
      };
    },
    movePoint: async (id, to, switchServer) => {
      const moved = movePoints([id], to, switchServer);
      if ("error" in moved) return moved;
      return moved[0];
    },
    movePoints: async (ids, to, switchServer) => {
      const moved = movePoints(ids, to, switchServer);
      return "error" in moved ? moved : { ok: true, moves: moved };
    },
    resetPoint: no,
    setGameServer: async (_session, game, server) =>
      setServers([{ game, server }], false),
    setGameServers: async (_session, games) => {
      const written = setServers(games, true);
      return "error" in written ? written : { ...written, stopped: null };
    },
    setGameType: no,
    restoreSiteRemoval: no,
    insertPoint: no,
    shiftGameOverflow: no,
    pullGamePoints: no,
    switchPlayers: no,
    setPointsUnseen: async (_session, ids, unseen) => {
      const named = rows.filter((p) => ids.includes(p.id));
      const next = new Map(
        (unseen
          ? planUnseen(named, new Date().toISOString())
          : planSeen(named, true)
        ).map((p) => [p.id, p]),
      );
      write(rows.map((p) => next.get(p.id) ?? p));
      return { ok: true, points: [...next.values()] };
    },
    // Kept on the page alone, so the start score can be tried.
    updateSessionFields: async (_id, patch) => ({ ok: true, fields: patch }),
  };
  // Every write waits its turn, as the server takes them.
  const queued = Object.fromEntries(
    Object.entries(operations).map(([name, run]) => [
      name,
      (...args: unknown[]) =>
        inTurn(() =>
          inStep(args.length > 1 && args.at(-1) === SESSION_ID, () =>
            (run as (...args: unknown[]) => unknown)(...args),
          ),
        ),
    ]),
  ) as unknown as LabelConsoleOperations;
  const saveShot = (
    id: string,
    patch: Parameters<typeof applyLabelShotPatch>[1],
  ) => {
    const before = shotOf(id)!;
    const was = ownerOf(id);
    const { status, stroke } = setShot(id, (s) =>
      applyLabelShotPatch(s, patch),
    );
    // A ball called out takes the strokes after it, as on the server.
    const point = rows.find((p) => p.shots.some((s) => s.id === id))!;
    const removedAfter = deadBallsAfterMiss(
      point.shots,
      id,
      before,
      patch,
      true,
    ).map((s) => ({
      id: s.id,
      statusBeforeDelete: s.status as "kept" | "edited" | "added",
    }));
    if (removedAfter.length === 0) {
      return { ok: true as const, status, ...settled(was) };
    }
    const reason = deadBallReason(stroke);
    rows = rows.map((p) =>
      p === point
        ? { ...p, shots: applyShotsRemoved(p.shots, removedAfter, reason) }
        : p,
    );
    return { ok: true as const, status, removedAfter, ...settled(was) };
  };
  return {
    operations: queued,
    onSaveShot: (
      id: string,
      patch: Parameters<typeof applyLabelShotPatch>[1],
      joins?: string,
    ) => inTurn(() => inStep(joins !== undefined, () => saveShot(id, patch))),
    onSaveShots: (
      writes: {
        shotId: string;
        patch: Parameters<typeof applyLabelShotPatch>[1];
      }[],
    ) =>
      inTurn(() =>
        writes.map(({ shotId, patch }, i) =>
          inStep(i > 0, () => saveShot(shotId, patch)),
        ),
      ),
    onSavePoint: (
      id: string,
      patch: Parameters<typeof applyLabelPointPatch>[1],
    ) =>
      inTurn(() => {
        const was = rows.find((p) => p.id === id)!;
        // A winner picked alone lets the ending follow the strokes.
        const ending = pointEndingPatch(was, patch, true);
        const { status } = setPoint(id, (p) => {
          const next = applyLabelPointPatch(p, patch);
          return ending ? applyLabelPointPatch(next, ending) : next;
        });
        return { ok: true as const, status };
      }),
  };
}

export function ConsoleTry({
  rows,
  score = null,
  marks: given,
  show,
  shortLastGame = false,
}: {
  /** Another match than the made-up game, and the score it was entered with. */
  rows?: LabelPoint[];
  score?: LabelSession["finalScore"];
  /** Its flags, for a match that is not the made-up game. */
  marks?: LabelMarks;
  /** The first-login tour or What's new, open on arrival. */
  show?: LabelFirstRunKind;
  /** Stop the made-up game a point short of the score it is entered with. */
  shortLastGame?: boolean;
} = {}) {
  const [{ session, marks, saves }] = useState(() => {
    const game = missingShotGame();
    // Four points of the game leave it at 40–15.
    const points =
      rows ?? (shortLastGame ? game.points.slice(0, 4) : game.points);
    const session: LabelSession = {
      id: SESSION_ID,
      jobId: null,
      matchId: "admin-cleaning-try",
      status: "labelling",
      derivationVersion: "try",
      player1Name: FULL_NAMES.p1,
      player2Name: FULL_NAMES.p2,
      adScoring: true,
      marksEnabled: true,
      playOnLets: false,
      finalScore: shortLastGame ? [[1, 0]] : score,
      videoEndsEarly: null,
      // The game's first two points are before the ones listed.
      startScore: null,
      matchScore: null,
      bestOf: 3,
      points,
    };
    const marks: LabelMarks = given ?? {
      points: Object.fromEntries(
        game.suggestions.map((s) => [
          s.pointId,
          [
            {
              code: "same_player_consecutive",
              tier: LABEL_MARK_META.same_player_consecutive.tier,
              scope: LABEL_MARK_META.same_player_consecutive.scope,
              params: { hitter: "p1" },
            },
          ],
        ]),
      ),
      shots: {},
      suggestions: game.suggestions,
      serveSides: Object.fromEntries(
        points.flatMap((p) => (p.serveSide ? [[p.id, p.serveSide]] : [])),
      ),
      netHeights: Object.fromEntries(
        Object.entries(NET_HEIGHT).map(([id, h]) => [`${id}-1`, h]),
      ),
    };
    return { session, marks, saves: memory(points) };
  });
  const [firstRun] = useState(() =>
    // A new viewer each visit, so the once-a-session guard never holds it.
    show ? { viewerId: `try-${Date.now()}`, show } : null,
  );
  return (
    <LabelConsole
      session={session}
      marks={marks}
      video={{ url: FILM_URL, startTimeSeconds: 605 }}
      firstRun={firstRun}
      {...saves}
    />
  );
}
