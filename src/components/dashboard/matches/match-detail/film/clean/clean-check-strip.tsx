"use client";

import { Check } from "lucide-react";
import { useState } from "react";

import type { SideNames } from "@/components/admin/labels/label-format";

import { winnerMovedWords } from "./clean-checks";
import type { CleanSession } from "./use-clean-session";

const ACTION =
  "shrink-0 cursor-pointer rounded-[var(--radius-cell)] underline underline-offset-[3px] transition-colors duration-[var(--duration-hover)] hover:text-white focus-visible:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none";

/**
 * Check match, under the list's header: what a check did that its row alone
 * does not say. The point just ticked went to the other player, off its own
 * shots; a serve called a let took in the point it was played again as; or
 * points checked earlier had no ending, and have one now. One line,
 * gone with the next edit. A refusal's words come first.
 */
export function CleanCheckStrip({
  session,
  names,
  onGoToPoint,
}: {
  session: CleanSession;
  names: SideNames;
  onGoToPoint: (pointId: string) => void;
}) {
  const [at, setAt] = useState(0);
  const { winnerMoved, letCombined, filledIn } = session;
  if (session.notice) return null;

  const moved = winnerMoved
    ? winnerMovedWords(winnerMoved, names)
    : letCombined
      ? "Let. Combined with the next point."
      : null;
  const filled =
    filledIn.length > 0 && !session.canUndo
      ? filledIn.length === 1
        ? "1 checked point now says how it ended."
        : `${filledIn.length} checked points now say how they ended.`
      : null;
  const words = moved ?? filled;
  if (!words) return null;
  const next = () => {
    onGoToPoint(filledIn[at % filledIn.length]);
    setAt(at + 1);
  };
  return (
    <div
      role="status"
      data-clean-check-strip=""
      className="flex items-center gap-3 bg-white/[0.05] px-3.5 py-2 text-[11px] leading-[14px] text-white/75"
    >
      <span className="flex w-[34px] shrink-0 justify-center">
        <Check
          className="size-3 text-[var(--success)]"
          strokeWidth={2.2}
          aria-hidden="true"
        />
      </span>
      <span className="min-w-0 flex-1">{words}</span>
      <button
        type="button"
        className={ACTION}
        onClick={moved ? session.undo : next}
      >
        {moved ? "Undo" : "Show"}
      </button>
    </div>
  );
}
