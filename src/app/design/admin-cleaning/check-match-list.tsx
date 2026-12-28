"use client";

import { Fragment, useState } from "react";
import { Flag } from "lucide-react";
import { PointRow } from "@/components/dashboard/matches/match-detail/film/point-list";
import { RAIL_TONE_CLASS } from "@/components/admin/labels/label-rail-tone";
import { labelScores } from "@/lib/services/labels/score";
import {
  liveShotsInOrder,
  type LabelPoint,
} from "@/lib/services/labels/session";
import type { MatchPoint } from "@/lib/data/match-points-server";
import type { Mode } from "./console-demo";
import { useGame } from "./console-demo";
import { FULL_NAMES, NAMES } from "./fixture";
import { STROKE } from "./proposed-court";
import {
  LetQuestion,
  answerServedAgain,
  servedAgainPairs,
} from "./served-again";

const TITLES: Record<string, string> = {
  ace: "Ace",
  winner: "Winner",
  error: "Error",
};

function filmPoint(point: LabelPoint, score: string | null): MatchPoint {
  return {
    id: point.id,
    pointNumber: point.pointIndex + 1,
    setNumber: point.setNumber ?? 1,
    gameNumber: point.gameNumber ?? 1,
    setScore: "0-0",
    gameScore: "0-0",
    pointScore: score,
    resultType: point.ending,
    eventType: null,
    description: null,
    player: point.winner === "p1" ? "player1" : "player2",
    wonByPlayer1: point.winner === "p1",
    serverIsPlayer1: point.server === "p1",
    isBreakPoint: false,
    isSetPoint: false,
    isMatchPoint: false,
    rallyLength: point.shots.length,
    duration: null,
    videoTime: point.shots[0]?.videoTime ?? null,
    saved: false,
    savedBy: [],
  } as unknown as MatchPoint;
}

/** The room's own flag before the score (clean-point-list.tsx `RowLead`). */
function RowFlag() {
  return (
    <span className="flex size-[22px] shrink-0 items-center justify-center">
      <Flag
        className="size-3 text-[rgb(252,211,77)]"
        strokeWidth={1.8}
        aria-hidden="true"
      />
    </span>
  );
}

/** Check match's 420px list, from its own rows, with and without the question. */
export function CheckMatchList({ mode }: { mode: Mode }) {
  const { rows, write, reset, message } = useGame();
  const [openId, setOpenId] = useState(rows[1].id);
  const scores = labelScores(rows, true);
  const asks = mode === "proposed" ? servedAgainPairs(rows) : [];
  return (
    <div className="flex flex-col gap-2.5">
      <span className="text-[13px] font-medium text-[var(--ink-900)]">
        {mode === "today" ? "Today" : "Proposed"}
      </span>
      <div
        data-check-match={mode}
        className={`${RAIL_TONE_CLASS.dark} flex min-h-[520px] w-[420px] flex-col rounded-[var(--radius-card)] bg-[var(--surface-dark)] pb-2`}
      >
        <div className="flex h-12 items-center gap-2 px-4 text-[13px] font-medium text-white">
          Check match
          {mode === "proposed" ? (
            <button
              type="button"
              onClick={reset}
              className="ml-auto cursor-pointer text-[12px] font-normal text-white/60 hover:text-white"
            >
              Start over
            </button>
          ) : null}
        </div>
        {rows.map((point) => {
          const ask = asks.find((a) => a.before.id === point.id);
          const isYou = point.winner === "p1";
          const by = point.endedBy ? NAMES[point.endedBy] : "";
          return (
            <Fragment key={point.id}>
              <PointRow
                point={filmPoint(
                  point,
                  scores.points.get(point.id)?.scoreBefore ?? null,
                )}
                title={`${TITLES[point.ending ?? ""] ?? "Point"} by ${by}`}
                detail={
                  ask
                    ? "Let or fault?"
                    : `${point.shots.length} ${point.shots.length === 1 ? "shot" : "shots"}`
                }
                flagged={ask !== undefined}
                lead={ask ? RowFlag : undefined}
                isYou={isYou}
                initials={(isYou ? FULL_NAMES.p1 : FULL_NAMES.p2)
                  .split(" ")
                  .map((w) => w[0])
                  .join("")}
                crestUrl={null}
                workspace={null}
                showPointScore
                isActive={point.id === openId}
                activeStart={0}
                activeEnd={1}
                showProgress={false}
                selectable
                onSelect={(p) => setOpenId(p.id)}
                tone="dark"
              />
              {point.id === openId ? (
                <div className="flex flex-col bg-white/[0.035] py-1">
                  {liveShotsInOrder(point, false).map((shot, i) => (
                    <Fragment key={shot.id}>
                      <div className="grid h-8 grid-cols-[24px_72px_minmax(0,1fr)_auto] items-center gap-2 px-4 text-[12px] text-white/60">
                        <span className="tabular text-[10px] text-white/35">
                          {i + 1}
                        </span>
                        <span>{shot.hitter ? NAMES[shot.hitter] : ""}</span>
                        <span className="text-white">
                          {STROKE[shot.stroke ?? ""] ?? "Shot"}
                        </span>
                        <span className="capitalize">{shot.result}</span>
                      </div>
                      {ask && i === 0 ? (
                        <LetQuestion
                          ask={ask}
                          keys={false}
                          onAnswer={(how) =>
                            write((r) => answerServedAgain(r, ask, how))
                          }
                        />
                      ) : null}
                    </Fragment>
                  ))}
                </div>
              ) : null}
            </Fragment>
          );
        })}
        <p role="status" className="px-4 pt-2 text-[12px] text-white/60">
          {message}
        </p>
      </div>
    </div>
  );
}
