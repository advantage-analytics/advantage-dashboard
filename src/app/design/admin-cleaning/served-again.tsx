"use client";

import { CornerDownRight } from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import {
  AMBER_SLOT_ICON_INK,
  AcceptKeyChip,
  BlackTextAction,
} from "@/components/admin/labels/label-black-parts";
import { MarkChip } from "@/components/admin/labels/label-black-mark";
import {
  applyPointCombine,
  planPointCombine,
} from "@/lib/services/labels/point-combine";
import {
  isServeStroke,
  liveShotsInOrder,
  type LabelPoint,
} from "@/lib/services/labels/session";
import { patchShotRows } from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import { NET_HEIGHT } from "./fixture";

export type ServedAgainAnswer = "let" | "fault" | "two";

export interface ServedAgain {
  before: LabelPoint;
  after: LabelPoint;
  /** Seconds from the first serve to the one after it. */
  gap: number;
  suggested: "let" | "fault";
}

const DISMISSED = "served_again";
/** Under this height over the net a lone serve was mostly a let. */
const LET_HEIGHT_M = 1.05;

/** The pairs to ask about: a serve called in, then the same serve again. */
export function servedAgainPairs(rows: readonly LabelPoint[]): ServedAgain[] {
  const live = rows.filter((p) => p.status !== "deleted");
  return live.flatMap((after, i) => {
    const before = live[i - 1];
    if (!before || after.dismissed.includes(DISMISSED)) return [];
    const a = liveShotsInOrder(before, false);
    const b = liveShotsInOrder(after, false);
    if (
      a.length === 0 ||
      a.length > 2 ||
      a.filter((s) => isServeStroke(s.stroke)).length !== 1 ||
      !isServeStroke(a[0].stroke) ||
      a[0].result !== "in" ||
      !isServeStroke(b[0]?.stroke ?? null) ||
      before.server !== after.server ||
      before.gameNumber !== after.gameNumber ||
      before.serveSide !== after.serveSide ||
      a[0].videoTime === null ||
      b[0].videoTime === null
    ) {
      return [];
    }
    const gap = b[0].videoTime - a[0].videoTime;
    if (gap > 16) return [];
    const height = NET_HEIGHT[before.id];
    return [
      {
        before,
        after,
        gap: Math.round(gap),
        suggested:
          height !== undefined && height < LET_HEIGHT_M ? "let" : "fault",
      },
    ];
  });
}

/** The answer, written with the console's own combine. */
export function answerServedAgain(
  rows: readonly LabelPoint[],
  ask: ServedAgain,
  answer: ServedAgainAnswer,
): LabelPoint[] {
  if (answer === "two") {
    return rows.map((p) =>
      p.id === ask.after.id
        ? { ...p, dismissed: [...p.dismissed, DISMISSED] }
        : p,
    );
  }
  const plan = planPointCombine(rows, ask.before.id, "below");
  if ("error" in plan) return [...rows];
  const joined = applyPointCombine(rows, plan.write).filter(
    (p) => p.id !== ask.after.id,
  );
  if (answer === "let") return joined;
  const first = liveShotsInOrder(ask.before, false)[0];
  const second = liveShotsInOrder(ask.after, false)[0];
  return patchShotRows(
    patchShotRows(joined, first.id, {
      stroke: "first_serve",
      result: "out",
      result_called: true,
    }),
    second.id,
    { stroke: "second_serve" },
  );
}

/** The flag on the folded row of the point whose serve it is. */
export function LetFlag({ ask }: { ask: ServedAgain }) {
  return (
    <span className="@container pointer-events-none absolute inset-x-0 top-0 block">
      <span className="flex h-[52px] items-center justify-end pr-[112px]">
        <MarkChip
          text="Let or fault?"
          count={1}
          state="open"
          name="Let or fault?"
          hover={`Let or fault? ${whyAsked(ask)}`}
        />
      </span>
    </span>
  );
}

/** The sentence behind the flag. */
export function whyAsked(ask: ServedAgain): string {
  const why =
    ask.suggested === "let"
      ? "It crossed low over the net, so it was probably a let."
      : "It cleared the net well, so it was probably a fault.";
  return `This serve is called in, but the same player served again from the ${ask.after.serveSide} side ${ask.gap} s later. ${why}`;
}

/**
 * "Let or fault?" under the serve it is about, as the rail's other questions
 * about a shot sit under theirs. The answers never move: only the likely one
 * is amber and wears Y. No keeps the serve in, and the two points apart.
 */
export function LetQuestion({
  ask,
  keys,
  onAnswer,
}: {
  ask: ServedAgain;
  /** Draw the Y and N chips: a surface that reads those keys. */
  keys: boolean;
  onAnswer: (answer: ServedAgainAnswer) => void;
}) {
  const answers: { key: ServedAgainAnswer; label: string; says: string }[] = [
    {
      key: "let",
      label: "Let",
      says: "Marks this serve a let. The next serve joins this point, still a first serve",
    },
    {
      key: "fault",
      label: "Fault",
      says: "Marks this serve out. The next serve joins this point as the second serve",
    },
    {
      key: "two",
      label: "No",
      says: "The serve was good, and the next one starts a new point",
    },
  ];
  return (
    <div
      data-let-question={ask.before.id}
      className="flex h-9 min-w-0 cursor-default items-center gap-3 rounded-lg bg-[var(--rail-amber-wash-faint)] pr-[14px] pl-[12px] outline-1 -outline-offset-4 outline-[color:var(--rail-amber-line)] outline-dashed"
    >
      <ChromeTooltip
        label="Let or fault?"
        detail={whyAsked(ask)}
        side="top"
        wrap
      >
        <span className="inline-flex min-w-0 flex-1 items-center gap-[7px] text-[11px] font-medium">
          <CornerDownRight
            className="size-3 shrink-0"
            style={{ color: AMBER_SLOT_ICON_INK }}
            strokeWidth={1.6}
            aria-hidden="true"
          />
          <span className="shrink-0 text-[var(--rail-amber)]">
            Let or fault?
          </span>
          <span className="truncate font-normal text-white/50">
            Served again {ask.gap} s later
          </span>
        </span>
      </ChromeTooltip>
      <span className="flex shrink-0 items-center gap-3">
        {answers.map(({ key, label, says }) => (
          <ChromeTooltip key={key} label={says} side="top" wrap>
            <BlackTextAction
              ink={key === ask.suggested ? "amber" : "plain"}
              data-let-answer={key}
              onClick={(event) => {
                event.stopPropagation();
                onAnswer(key);
              }}
            >
              {label}
              {keys && key === ask.suggested ? <AcceptKeyChip /> : null}
              {keys && key === "two" ? <AcceptKeyChip letter="N" /> : null}
            </BlackTextAction>
          </ChromeTooltip>
        ))}
      </span>
    </div>
  );
}
