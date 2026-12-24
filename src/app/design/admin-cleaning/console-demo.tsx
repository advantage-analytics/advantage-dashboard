"use client";

import {
  Fragment,
  useCallback,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react";
import { cn } from "@/lib/utils";
import {
  BlackPointRow,
  BlackSuggestedPoint,
} from "@/components/admin/labels/label-black-point-row";
import { BlackShotsWell } from "@/components/admin/labels/label-black-shot-row";
import { LabelCourtPanel } from "@/components/admin/labels/label-court-panel";
import type {
  EditContext,
  LabelRowOperations,
} from "@/components/admin/labels/label-row-parts";
import { RAIL_TONE_CLASS } from "@/components/admin/labels/label-rail-tone";
import {
  estimatePatch,
  flipPlacement,
  hitterHalf,
  nextPlacement,
  NO_PLACEMENT,
  setPlacementTarget,
  startPlacement,
  type PlacedEnd,
  type PlacementState,
} from "@/components/admin/labels/court-placement";
import { createVideoClock } from "@/components/admin/labels/video-clock";
import {
  directionOptions,
  directionPatch,
  serveSideByOrder,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-direction";
import { hitterFarAt } from "@/components/dashboard/matches/match-detail/film/clean/clean-ends";
import { nextCall } from "@/components/dashboard/matches/match-detail/film/clean/next-call";
import {
  addShotRows,
  callShotRows,
  checkPointRows,
  deleteShotRows,
  hitterRows,
  netShotRows,
  patchPointRows,
  patchShotRows,
  placeShotRows,
  splitRows,
} from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import type { LabelMarks } from "@/lib/services/labels/marks";
import { placementLabel } from "@/components/admin/labels/label-format";
import {
  applyPointCombine,
  planPointCombine,
} from "@/lib/services/labels/point-combine";
import { labelShotValues } from "@/lib/services/labels/edit";
import { labelScores } from "@/lib/services/labels/score";
import {
  isServeStroke,
  liveShotsInOrder,
  type LabelPoint,
} from "@/lib/services/labels/session";
import { FIRST_NUMBER, NAMES, fixtureGame } from "./fixture";
import { ProposedCourt, STROKE } from "./proposed-court";
import {
  LetFlag,
  LetQuestion,
  answerServedAgain,
  servedAgainPairs,
} from "./served-again";

export type Mode = "today" | "proposed";

const HANDS = { p1: "right", p2: "right" } as const;
const NO_MARKS: LabelMarks = {
  points: {},
  shots: {},
  suggestions: [],
  serveSides: {},
};
const NOOP = () => {};

/** Numbers follow the order, so a combined pair leaves no hole. */
const renumber = (rows: readonly LabelPoint[]) =>
  rows
    .filter((p) => p.status !== "deleted")
    .map((p, i) => ({ ...p, pointIndex: FIRST_NUMBER - 1 + i }));

let made = 0;
const newId = () => `made-${(made += 1)}`;

/** The rows, with every edit one step of Undo. */
export function useGame() {
  const [history, setHistory] = useState<LabelPoint[][]>(() => [fixtureGame()]);
  const [message, setMessage] = useState<string | null>(null);
  const rows = history[history.length - 1];
  const write = useCallback(
    (
      change: (
        rows: readonly LabelPoint[],
      ) => readonly LabelPoint[] | { error: string },
      says: string | null = null,
    ) => {
      const next = change(rows);
      if ("error" in next) {
        setMessage(next.error);
        return false;
      }
      setHistory((h) => [...h, renumber(next)]);
      setMessage(says);
      return true;
    },
    [rows],
  );
  const undo = () => {
    setHistory((h) => (h.length > 1 ? h.slice(0, -1) : h));
    setMessage(history.length > 1 ? "Undone." : null);
  };
  const reset = () => {
    setHistory([fixtureGame()]);
    setMessage(null);
  };
  return { rows, write, undo, reset, message, canUndo: history.length > 1 };
}

export function ConsoleDemo({ mode }: { mode: Mode }) {
  const proposed = mode === "proposed";
  const game = useGame();
  const { rows, write } = game;
  const frame = useRef<HTMLDivElement>(null);
  const [openId, setOpenId] = useState<string | null>(`ac-${FIRST_NUMBER}`);
  const [placement, setPlacement] = useState<PlacementState>(NO_PLACEMENT);
  const [placed, setPlaced] = useState<PlacedEnd | null>(null);
  const [clock] = useState(() => createVideoClock());

  const open = rows.find((p) => p.id === openId) ?? null;
  const shotId = placement.shotId;
  const shots = open ? liveShotsInOrder(open, false) : [];
  const shot = shots.find((s) => s.id === shotId) ?? null;

  const select = useCallback(
    (id: string | null, target: "contact" | "landing" = "contact") => {
      setPlaced(null);
      const point = rows.find((p) => p.shots.some((s) => s.id === id));
      const picked = point?.shots.find((s) => s.id === id);
      if (!point || !picked || id === null) {
        setPlacement(NO_PLACEMENT);
        return;
      }
      setOpenId(point.id);
      const live = liveShotsInOrder(point, false);
      const state = startPlacement(
        id,
        hitterHalf(picked, live.slice(0, live.indexOf(picked))),
      );
      setPlacement(setPlacementTarget(state, target, picked.contactY));
    },
    [rows],
  );

  const operations = useMemo<LabelRowOperations>(() => {
    const combine = (id: string, direction: "above" | "below") =>
      write((r) => {
        const plan = planPointCombine(r, id, direction);
        return "error" in plan ? plan : applyPointCombine(r, plan.write);
      }, "Combined into one point.");
    return {
      onAskDeleteShot: (id) => void write((r) => deleteShotRows(r, id)),
      onAskDeletePoint: (id) =>
        void write((r) => patchPointRows(r, id, { ending: "not_a_point" })),
      onRestoreShot: NOOP,
      onRestorePoint: NOOP,
      onMovePoint: NOOP,
      onSetChecked: (id, checked) =>
        void write((r) =>
          checkPointRows(r, id, checked ? "2026-12-23T12:00:00Z" : null),
        ),
      onAddShot: (id, after) =>
        void write((r) => addShotRows(r, id, after, newId())),
      onAskResetShot: NOOP,
      onAskResetPoint: NOOP,
      onRestoreSiteRemoval: NOOP,
      onDismissSuggestion: (id, key) =>
        void write((r) =>
          r.map((p) =>
            p.id === id ? { ...p, dismissed: [...p.dismissed, key] } : p,
          ),
        ),
      onInsertPoint: NOOP,
      onShiftGameOverflow: NOOP,
      onSplitPoint: (id, at) =>
        void write((r) => splitRows(r, id, at, newId())),
      onCombinePoints: combine,
      onSwitchPlayers: NOOP,
    };
  }, [write]);

  const scores = useMemo(() => labelScores(rows, true), [rows]);
  const edit: EditContext = {
    editable: true,
    names: NAMES,
    selectedShotId: shotId,
    onSelectShot: (id, target) => select(id, target),
    onPatchPoint: (id, patch) =>
      void write((r) => patchPointRows(r, id, patch)),
    onPatchShot: (id, patch) => void write((r) => patchShotRows(r, id, patch)),
    operations,
    points: rows,
    hands: HANDS,
    scores: scores.points,
    adScoring: true,
    playOnLets: false,
    tone: "dark",
  };

  const asks = servedAgainPairs(rows);
  // The question is on the serve, so it is asked with that serve's point open;
  // today's row sits between the two points and answers beside either.
  const armed =
    asks.find(
      (a) => a.before.id === openId || (!proposed && a.after.id === openId),
    ) ?? null;
  const answer = (ask: (typeof asks)[number], how: "let" | "fault" | "two") => {
    const says = {
      let: "One point. The first serve is a let.",
      fault: "One point. The first serve is out, then a second serve.",
      two: "The serve stays in.",
    }[how];
    if (write((r) => answerServedAgain(r, ask, how), says)) {
      setOpenId(ask.before.id);
      setPlacement(NO_PLACEMENT);
      setPlaced(null);
      frame.current?.focus({ preventScroll: true });
    }
  };

  /** Today's row for the same pair: the replayed serve, combined or not. */
  const todaySlot = (point: LabelPoint) => {
    const ask = asks.find((a) => a.after.id === point.id);
    if (!ask || point.dismissed.includes("missing_point")) return null;
    return (
      <BlackSuggestedPoint
        suggestion={{
          kind: "missing_point",
          key: "missing_point",
          pointId: point.id,
          beforePointId: ask.before.id,
          pointNumbers: [ask.before.pointIndex + 1, point.pointIndex + 1],
          side: point.serveSide ?? "deuce",
          replayGap: ask.gap,
          asked: true,
        }}
        point={point}
        edit={edit}
        acceptKey={ask === armed}
      />
    );
  };

  const step = (by: number) => {
    const at = shot ? shots.indexOf(shot) + by : by > 0 ? 0 : shots.length - 1;
    if (shots[at]) select(shots[at].id);
  };
  const go = (by: number, first = false) => {
    const next = rows[rows.findIndex((p) => p.id === openId) + by];
    if (!next) return;
    setOpenId(next.id);
    setPlaced(null);
    const lead = first ? liveShotsInOrder(next, false)[0] : undefined;
    setPlacement(
      lead ? startPlacement(lead.id, hitterHalf(lead)) : NO_PLACEMENT,
    );
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (
      e.target instanceof HTMLElement &&
      e.target.closest("input:not([type=checkbox]), textarea, [role=menu]")
    ) {
      return;
    }
    const key = e.key.toLowerCase();
    const take = () => e.preventDefault();
    if (e.metaKey || e.ctrlKey) {
      if (key === "z") {
        take();
        game.undo();
      } else if (key === "enter" && open) {
        take();
        const done = write((r) =>
          checkPointRows(r, open.id, "2026-12-23T12:00:00Z"),
        );
        if (done && proposed) go(1, true);
      }
      return;
    }
    if (key === "arrowdown" || key === "arrowup") {
      take();
      step(key === "arrowdown" ? 1 : -1);
      return;
    }
    if (key === "arrowleft" || key === "arrowright") {
      take();
      go(key === "arrowright" ? 1 : -1);
      return;
    }
    if (key === "escape") {
      setPlacement(NO_PLACEMENT);
      return;
    }
    if (armed && key === "y") {
      take();
      if (proposed) answer(armed, armed.suggested);
      else operations.onCombinePoints(armed.before.id, "below");
      return;
    }
    if (proposed && key === "n") {
      take();
      if (armed) answer(armed, "two");
      return;
    }
    if (!open || !shot) return;
    if (key === "h" && shot.hitter) {
      take();
      const to = shot.hitter === "p1" ? "p2" : "p1";
      write((r) => hitterRows(r, shot.id, to));
      return;
    }
    if (key === "l" && isServeStroke(shot.stroke)) {
      take();
      const result = shot.result === "let" ? "in" : "let";
      write((r) => callShotRows(r, shot.id, { result, result_called: true }));
      return;
    }
    if ((key === "e" || key === "u") && open.ending === "error") {
      take();
      const error_kind =
        key === "e" && open.errorKind !== "forced" ? "forced" : "unforced";
      write((r) => patchPointRows(r, open.id, { error_kind }));
      return;
    }
    if (!proposed) {
      if (key === "c") {
        take();
        setPlacement((p) =>
          setPlacementTarget(
            p,
            p.target === "contact" ? "landing" : "contact",
            shot.contactY,
          ),
        );
      } else if (key === "x") {
        take();
        setPlacement(flipPlacement);
      } else if (key === "n") {
        take();
        write((r) =>
          callShotRows(r, shot.id, { result: "net", result_called: true }),
        );
      }
      return;
    }
    if (key === "c") {
      take();
      const result = nextCall(shot.result);
      write(
        (r) => callShotRows(r, shot.id, { result, result_called: true }),
        `Shot ${shots.indexOf(shot) + 1} is ${result}.`,
      );
    } else if (key === "d") {
      take();
      const guess = {
        pointShots: shots,
        serveSide: serveSideByOrder(rows, open.id),
        hitterFar: hitterFarAt(rows, shot.id),
      };
      const ways = directionOptions(shot, HANDS, guess);
      const now = ways.indexOf(placementLabel(shot, HANDS) ?? "");
      const way = ways[(now + 1) % ways.length];
      const patch = way ? directionPatch(shot, way, HANDS, guess) : null;
      if (patch) {
        write(
          (r) => patchShotRows(r, shot.id, patch),
          `Shot ${shots.indexOf(shot) + 1} went ${way}.`,
        );
      }
    } else if (key === "x") {
      take();
      const id = newId();
      if (
        write(
          (r) => splitRows(r, open.id, shot.id, id),
          "Split. This shot starts the next point.",
        )
      ) {
        setOpenId(id);
      }
    }
  };

  return (
    <div
      ref={frame}
      tabIndex={0}
      onKeyDown={onKeyDown}
      data-console-demo={mode}
      className={cn(
        RAIL_TONE_CLASS.dark,
        "flex h-[800px] w-[1280px] overflow-hidden rounded-[var(--radius-card)] bg-black outline-none focus-visible:shadow-[var(--focus-ring)]",
      )}
    >
      <div className="flex w-[640px] shrink-0 flex-col">
        <FilmStandIn
          text={
            shot
              ? `Shot ${shots.indexOf(shot) + 1} · ${STROKE[shot.stroke ?? ""] ?? "Shot"}`
              : open
                ? `Point ${open.pointIndex + 1}`
                : "No point open"
          }
        />
        <div
          className={cn(
            "flex min-h-0 flex-1 flex-col px-6 pt-3 pb-4",
            shot && "shadow-[inset_0_0_0_1.5px_var(--blue)]",
          )}
        >
          {proposed ? (
            <ProposedCourt
              rows={rows}
              point={open}
              shotId={shotId}
              placed={placed}
              onPlace={(id, end, at, dragged) => {
                if (!write((r) => placeShotRows(r, id, end, at))) return;
                const next = shots[shots.findIndex((s) => s.id === id) + 1];
                if (end === "landing" && !dragged && next) select(next.id);
                setPlaced({ shotId: id, target: end });
              }}
              onNet={(id, x) => {
                write((r) => netShotRows(r, id, x, newId()), "Into the net.");
                setPlaced({ shotId: id, target: "landing" });
              }}
              onEstimate={(end, on) => {
                const row = shots.find((s) => s.id === end.shotId);
                if (!row) return;
                write((r) =>
                  patchShotRows(
                    r,
                    row.id,
                    estimatePatch(row.unclear, end.target, on),
                  ),
                );
              }}
            />
          ) : (
            <LabelCourtPanel
              point={open}
              names={NAMES}
              placement={placement}
              editable
              ghosts={false}
              clock={clock}
              placedEnd={placed}
              onSelectShot={(id, end) => select(id, end)}
              onTarget={(target) =>
                setPlacement((p) =>
                  setPlacementTarget(p, target, shot?.contactY ?? null),
                )
              }
              onFlip={() => setPlacement(flipPlacement)}
              onEstimate={(on) => {
                const end = placed ?? placement;
                const row = shots.find((s) => s.id === end.shotId);
                if (!row) return;
                write((r) =>
                  patchShotRows(
                    r,
                    row.id,
                    estimatePatch(row.unclear, end.target, on),
                  ),
                );
              }}
              onPlace={(at) => {
                if (!shot) return;
                const next = nextPlacement(
                  placement,
                  at,
                  labelShotValues(shot),
                  shots,
                );
                if (!next) return;
                write((r) => patchShotRows(r, shot.id, next.patch));
                setPlaced({ shotId: shot.id, target: placement.target });
                setPlacement(next.state);
              }}
            />
          )}
        </div>
      </div>
      <div className="flex min-w-0 flex-1 flex-col bg-[var(--surface-dark)]">
        <div className="flex h-12 shrink-0 items-center gap-2 px-4 text-[13px] font-medium text-white">
          Points
          <span className="text-[12px] font-normal text-white/45">
            Set 1 · Game 3 · {NAMES.p1} serves
          </span>
          <button
            type="button"
            onClick={() => {
              game.reset();
              setOpenId(`ac-${FIRST_NUMBER}`);
              setPlacement(NO_PLACEMENT);
              setPlaced(null);
            }}
            className="ml-auto cursor-pointer text-[12px] font-normal text-white/60 hover:text-white"
          >
            Start over
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto pb-4">
          {rows.map((point) => {
            const ask = asks.find((a) => a.before.id === point.id);
            const isOpen = point.id === openId;
            return (
              <Fragment key={point.id}>
                {!proposed ? todaySlot(point) : null}
                <div className="relative">
                  {proposed && ask ? <LetFlag ask={ask} /> : null}
                  <BlackPointRow
                    point={point}
                    open={isOpen}
                    playing={false}
                    score={scores.points.get(point.id)?.scoreBefore ?? null}
                    edit={edit}
                    marks={NO_MARKS}
                    onToggle={(id) => {
                      setOpenId((now) => (now === id ? null : id));
                      setPlacement(NO_PLACEMENT);
                      setPlaced(null);
                    }}
                  >
                    {isOpen ? (
                      <BlackShotsWell
                        point={point}
                        edit={edit}
                        marks={NO_MARKS}
                        animate={false}
                        inline={
                          proposed && ask
                            ? {
                                afterShotId: liveShotsInOrder(point, false)[0]
                                  .id,
                                node: (
                                  <LetQuestion
                                    ask={ask}
                                    keys
                                    onAnswer={(how) => answer(ask, how)}
                                  />
                                ),
                              }
                            : null
                        }
                      />
                    ) : null}
                  </BlackPointRow>
                </div>
              </Fragment>
            );
          })}
        </div>
        <p
          role="status"
          className="flex h-9 shrink-0 items-center px-4 text-[12px] text-white/60"
        >
          {game.message}
        </p>
      </div>
    </div>
  );
}

/** Where the film plays: a design page has no match video to show. */
function FilmStandIn({ text }: { text: string }) {
  return (
    <div className="flex aspect-video w-full shrink-0 flex-col items-center justify-center gap-1 bg-white/[0.04]">
      <span className="text-[13px] text-white/60">Match video</span>
      <span className="text-[12px] text-white/40">{text}</span>
    </div>
  );
}
