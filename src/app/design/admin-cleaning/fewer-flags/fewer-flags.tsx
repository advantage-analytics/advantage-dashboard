"use client";

import { Fragment, useEffect, useState } from "react";
import {
  Check,
  Flag,
  Keyboard,
  Minimize2,
  MoreHorizontal,
  Redo2,
  Undo2,
} from "lucide-react";
import {
  BlackTextAction,
  KeyCaps,
} from "@/components/admin/labels/label-black-parts";
import { BlackPointRow } from "@/components/admin/labels/label-black-point-row";
import { BlackShotsWell } from "@/components/admin/labels/label-black-shot-row";
import { LabelGameBand } from "@/components/admin/labels/label-game-band";
import { labelHands, sideNames } from "@/components/admin/labels/label-format";
import { RAIL_TONE_CLASS } from "@/components/admin/labels/label-rail-tone";
import type { EditContext } from "@/components/admin/labels/label-row-parts";
import { TooltipProvider } from "@/components/ui/tooltip";
import { labelScores } from "@/lib/services/labels/score";
import type { LabelPoint } from "@/lib/services/labels/session";
import { cn } from "@/lib/utils";
import { ConsoleTry } from "../console/console-try";
import { FULL_NAMES } from "../fixture";
import {
  TO_FIX,
  WORTH_A_LOOK,
  busyMarks,
  busyMatch,
  type Answer,
  type Question,
} from "./match";

export type FewerFlagsView = "now" | "a" | "b" | "c";
const NAMES = sideNames(FULL_NAMES.p1, FULL_NAMES.p2);
const GAMES = [1, 2, 3];

export function FewerFlags({ view }: { view: FewerFlagsView }) {
  const [rows] = useState(busyMatch);
  const [marks] = useState(() => busyMarks(rows));
  if (view === "now") return <ConsoleTry rows={rows} marks={marks} />;
  return (
    <>
      <ShortList view={view} start={rows} />
      <ConsoleTry rows={rows} marks={marks} />
    </>
  );
}

/** The console under the list opens the point asked about: film and court. */
function openBelow(pointId: string) {
  const rail = document.querySelector("[data-label-rail-scroller]");
  if (!rail || rail.querySelector(`[data-shots-for="${pointId}"]`)) return;
  rail
    .querySelector<HTMLElement>(`[data-point-id="${pointId}"] [data-point-go]`)
    ?.click();
}

/** The drawn list, over the real console's own. */
function ShortList({
  view,
  start,
}: {
  view: "a" | "b" | "c";
  start: LabelPoint[];
}) {
  const [points, setPoints] = useState(start);
  const [answered, setAnswered] = useState<readonly string[]>([]);
  const [openId, setOpenId] = useState<string | null>(TO_FIX[0].pointId);
  const [shown, setShown] = useState<readonly number[]>([]);

  const left = TO_FIX.filter((q) => !answered.includes(q.pointId));
  const current = left.find((q) => q.pointId === openId) ?? null;
  const looks = Object.keys(WORTH_A_LOOK).length;

  const open = (id: string | null) => {
    setOpenId(id);
    if (id) openBelow(id);
  };
  const answer = (question: Question, given: Answer | null) => {
    if (given) {
      setPoints((was) =>
        (given.joins ? was.filter((p) => p.id !== question.pointId) : was).map(
          (p) =>
            p.id !== question.pointId
              ? p
              : {
                  ...p,
                  winner: given.winner,
                  ending: given.ending,
                  shots: given.result
                    ? p.shots.map((s, i) =>
                        i === p.shots.length - 1
                          ? { ...s, result: given.result! }
                          : s,
                      )
                    : p.shots,
                },
        ),
      );
    }
    const at = left.indexOf(question);
    const next = left[at + 1] ?? left.find((q) => q !== question) ?? null;
    setAnswered([...answered, question.pointId]);
    open(next?.pointId ?? null);
  };

  useEffect(() => {
    // The console under the list is still loading its rows on the first frame.
    const timer = window.setTimeout(() => openBelow(TO_FIX[0].pointId), 600);
    return () => window.clearTimeout(timer);
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (!["y", "n", "]", "["].includes(key)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      if (key === "]" || key === "[") {
        const at = left.findIndex((q) => q.pointId === openId);
        const to =
          left[(at + (key === "]" ? 1 : -1 + left.length)) % left.length];
        if (to) open(to.pointId);
      } else if (current) {
        answer(
          current,
          key === "n" ? null : current.answers[event.shiftKey ? 1 : 0],
        );
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const scores = labelScores(points, true);
  const edit: EditContext = {
    editable: true,
    names: NAMES,
    selectedShotId: null,
    points,
    hands: labelHands(points),
    scores: scores.points,
    adScoring: true,
    tone: "dark",
    fileOffset: 605,
  };
  const inGame = (game: number) => points.filter((p) => p.gameNumber === game);
  const leftIn = (game: number) =>
    left.filter((q) => inGame(game).some((p) => p.id === q.pointId)).length;

  const row = (point: LabelPoint) => {
    const question = left.find((q) => q.pointId === point.id);
    const isOpen = point.id === openId;
    return (
      <div
        key={point.id}
        className={cn("relative", view === "b" && isOpen && "bg-white/[0.05]")}
      >
        <BlackPointRow
          point={point}
          open={isOpen}
          playing={false}
          score={scores.points.get(point.id)?.scoreBefore ?? null}
          edit={edit}
          onToggle={(id) => open(id === openId ? null : id)}
        >
          {isOpen ? (
            <>
              <BlackShotsWell point={point} edit={edit} animate={false} />
              {view !== "b" && question ? (
                <Ask question={question} onAnswer={answer} />
              ) : null}
            </>
          ) : null}
        </BlackPointRow>
        {!isOpen || view === "b" ? (
          <span className="pointer-events-none absolute top-0 right-[106px] flex h-[52px] items-center text-[11px]">
            {question ? (
              <span className="flex items-center gap-1.5 text-[var(--rail-amber)]">
                <Flag className="size-2.5" strokeWidth={1.8} aria-hidden />
                {view === "b" ? (
                  <span className="sr-only">To fix</span>
                ) : (
                  question.asks
                )}
              </span>
            ) : view === "a" && WORTH_A_LOOK[point.id] ? (
              <span className="text-white/45">{WORTH_A_LOOK[point.id]}</span>
            ) : null}
          </span>
        ) : null}
      </div>
    );
  };

  const band = (game: number) => {
    const found = scores.games.find((b) => b.gameNumber === game);
    if (!found) return null;
    return (
      <LabelGameBand band={found} points={points} names={NAMES} gripTrack />
    );
  };

  return (
    <TooltipProvider>
      <div
        data-fewer-flags={view}
        className={cn(
          RAIL_TONE_CLASS.dark,
          "fixed inset-y-0 right-0 z-[200] flex w-1/2 flex-col border-l border-white/10 bg-[var(--surface-dark)] text-white",
        )}
      >
        <div className="flex h-[46px] shrink-0 items-center gap-4 border-b border-white/10 px-[14px] text-[12px]">
          <span
            role="status"
            className={cn(
              "flex items-center gap-1.5 font-medium",
              left.length ? "text-[var(--rail-amber)]" : "text-white",
            )}
          >
            {left.length ? (
              <Flag className="size-3" strokeWidth={1.8} aria-hidden />
            ) : (
              <Check className="size-3.5 text-[var(--success)]" aria-hidden />
            )}
            {left.length ? `${left.length} to fix` : "Nothing left to fix"}
          </span>
          <BlackTextAction
            ink={left.length ? "quiet" : "amber"}
            onClick={() => {
              const ids = Object.keys(WORTH_A_LOOK);
              const next = ids[(ids.indexOf(openId ?? "") + 1) % ids.length];
              const game = points.find((p) => p.id === next)?.gameNumber;
              if (game && !shown.includes(game)) setShown([...shown, game]);
              open(next);
            }}
          >
            {looks} worth a look
          </BlackTextAction>
          <span className="tabular ml-auto text-[11px] text-white/45">
            1 of {points.length} checked
          </span>
          {/* The header's own buttons, unchanged: drawn, not wired. */}
          <span aria-hidden="true" className="flex gap-3.5 text-white/70">
            {[MoreHorizontal, Keyboard, Undo2, Redo2, Minimize2].map(
              (Icon, i) => (
                <Icon key={i} className="size-3.5" strokeWidth={1.6} />
              ),
            )}
          </span>
        </div>

        {view !== "a" ? (
          <div className="flex h-10 shrink-0 items-center gap-5 border-b border-white/10 px-[14px] text-[11px]">
            <span className="text-white/45">Set 1</span>
            {GAMES.map((game) => (
              <span
                key={game}
                className={cn(
                  "flex items-center gap-1.5",
                  leftIn(game) ? "text-white/70" : "text-white/45",
                )}
              >
                Game {game}
                {leftIn(game) ? (
                  <span className="tabular text-[var(--rail-amber)]">
                    {leftIn(game)}
                  </span>
                ) : (
                  <Check
                    className="size-3 text-[var(--success)]"
                    strokeWidth={2.2}
                    aria-label="done"
                  />
                )}
              </span>
            ))}
          </div>
        ) : null}

        {view === "b" ? (
          <div className="shrink-0 border-b border-white/10 px-[14px] pt-4 pb-3">
            {current ? (
              <BigAsk
                question={current}
                number={points.findIndex((p) => p.id === current.pointId) + 1}
                score={scores.points.get(current.pointId)?.scoreBefore ?? null}
                onAnswer={answer}
              />
            ) : (
              <p className="text-[13px] text-white/60">
                {left.length
                  ? "Press ] for the next question"
                  : `Nothing left to fix. ${looks} points are worth a look.`}
              </p>
            )}
          </div>
        ) : null}

        <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto pb-6">
          {GAMES.map((game) => {
            const all = inGame(game);
            const asks = (p: LabelPoint) =>
              TO_FIX.some((q) => q.pointId === p.id);
            const quiet = all.filter((p) => !asks(p));
            const folded = view === "c" && !shown.includes(game);
            return (
              <Fragment key={game}>
                {band(game)}
                {all.filter((p) => !folded || asks(p)).map(row)}
                {view === "c" && quiet.length ? (
                  <button
                    type="button"
                    onClick={() =>
                      setShown(
                        folded
                          ? [...shown, game]
                          : shown.filter((g) => g !== game),
                      )
                    }
                    className="flex h-9 w-full cursor-pointer items-center gap-2 pr-[14px] pl-[86px] text-left text-[11px] text-white/45 hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
                  >
                    {folded
                      ? `Show ${quiet.length} other points`
                      : `Hide ${quiet.length} other points`}
                  </button>
                ) : null}
              </Fragment>
            );
          })}
        </div>
      </div>
    </TooltipProvider>
  );
}

type OnAnswer = (question: Question, given: Answer | null) => void;

function Answers({
  question,
  onAnswer,
  large = false,
}: {
  question: Question;
  onAnswer: OnAnswer;
  large?: boolean;
}) {
  const [first, second] = question.answers;
  return (
    <>
      <span className="flex items-center gap-1">
        <BlackTextAction
          ink="amber"
          large={large}
          onClick={() => onAnswer(question, first)}
        >
          {first.label}
        </BlackTextAction>
        <KeyCaps keys="Y" />
      </span>
      <span className="flex items-center gap-1">
        <BlackTextAction
          ink="plain"
          large={large}
          onClick={() => onAnswer(question, second)}
        >
          {second.label}
        </BlackTextAction>
        <KeyCaps keys="⇧Y" />
      </span>
      <span className="ml-auto flex items-center gap-1">
        <BlackTextAction
          ink="quiet"
          large={large}
          onClick={() => onAnswer(question, null)}
        >
          Leave as is
        </BlackTextAction>
        <KeyCaps keys="N" />
      </span>
    </>
  );
}

/** A and C: the question on one line under the point's shots. */
function Ask({
  question,
  onAnswer,
}: {
  question: Question;
  onAnswer: OnAnswer;
}) {
  return (
    <div className="flex min-h-10 items-center gap-4 border-b border-white/10 bg-[var(--rail-amber-wash-faint)] px-[14px]">
      <span className="text-[12px] font-medium text-white">
        {question.asks}
      </span>
      <Answers question={question} onAnswer={onAnswer} />
    </div>
  );
}

/** B: the same question, always in the same place over the list. */
function BigAsk({
  question,
  number,
  score,
  onAnswer,
}: {
  question: Question;
  number: number;
  score: string | null;
  onAnswer: OnAnswer;
}) {
  return (
    <>
      <p className="tabular text-[11px] text-white/45">
        Point {number}
        {score ? ` · ${score}` : ""} · {question.because}
      </p>
      <p className="mt-1 text-[18px] leading-6 font-medium text-white">
        {question.asks}
      </p>
      <div className="mt-3 -ml-1 flex items-center gap-5">
        <Answers question={question} onAnswer={onAnswer} large />
      </div>
    </>
  );
}
