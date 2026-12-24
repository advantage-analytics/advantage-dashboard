"use client";

import { useEffect, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import {
  LabelConsole,
  type LabelConsoleOperations,
} from "@/components/admin/labels/label-console";
import { advButton } from "@/lib/ui/adv-button";
import {
  labellerSession,
  firstAmberStop,
} from "@/lib/services/labels/labeller-view";
import type { LabelMarks } from "@/lib/services/labels/marks";
import type { LabelSession } from "@/lib/services/labels/session";
import { FILM_URL } from "../admin-cleaning/console/film";
import { UPLOAD, fixtureMatch } from "../labels/fixture";

/**
 * The real console on the made-up match, in each state an open match can be
 * in. Nothing is saved: every write answers with an error. What is proposed is
 * drawn beside the console and placed into it with a portal, so the console's
 * own files stay as they are.
 */

const fail = async () => ({ error: "Could not reach the server. Try again." });

const OPERATIONS = Object.fromEntries(
  [
    "deleteShot",
    "restoreShot",
    "removeShotsAfter",
    "restoreShots",
    "deletePoint",
    "restorePoint",
    "addShot",
    "movePoint",
    "movePoints",
    "setChecked",
    "resetShot",
    "resetPoint",
    "setGameServer",
    "setGameServers",
    "setGameType",
    "restoreSiteRemoval",
    "dismissSuggestion",
    "insertPoint",
    "shiftGameOverflow",
    "pullGamePoints",
    "splitPoint",
    "combinePoints",
    "switchPlayers",
    "setPointsUnseen",
    "updateSessionFields",
    "submitSession",
    "completeSession",
    "reopenSession",
    "undo",
    "redo",
  ].map((name) => [name, fail]),
) as unknown as LabelConsoleOperations;

export type ConsoleState = "working" | "ready" | "published" | "noVideo";

/** Whether a serve is struck right of the centre mark, seen from the near end. */
const rightOf = (hitter: string | null, side: string | null) =>
  (hitter === "p1") === (side === "deuce");

function buildSession(state: ConsoleState): {
  session: LabelSession;
  marks: LabelMarks;
} {
  const { points: raw, marks } = fixtureMatch();
  const clean = state === "ready" || state === "published";
  // The fixture leaves serves without a landing and aces that read as lets;
  // both are answered here, so what is left open is only what is dealt.
  const points = raw.map((point) => ({
    ...point,
    dismissed: ["missing_point"],
    shots: point.shots.map((shot, i) =>
      i === 0
        ? {
            ...shot,
            // Across the court from where it was struck, in from the lines.
            contactX: rightOf(shot.hitter, point.serveSide) ? 0.8 : -0.8,
            landingX: rightOf(shot.hitter, point.serveSide) ? -2.4 : 2.4,
            landingY: shot.hitter === "p1" ? 16 : 7.8,
          }
        : shot,
    ),
  }));
  const session: LabelSession = {
    id: "label-board-states",
    jobId: null,
    matchId: "label-board-states",
    status: state === "published" ? "complete" : "labelling",
    derivationVersion: "v-try",
    player1Name: "Maya Okafor",
    player2Name: "Elena Vargas",
    adScoring: false,
    marksEnabled: true,
    playOnLets: true,
    finalScore: null,
    videoEndsEarly: null,
    startScore: null,
    matchScore: null,
    bestOf: 3,
    points: clean
      ? points.map((p) => ({
          ...p,
          checkedAt: "2026-10-12T18:00:00Z",
          errorKind: p.ending === "error" ? ("forced" as const) : null,
        }))
      : points,
  };
  // Ready and published: every flag is answered.
  const left: LabelMarks = clean ? { ...marks, points: {} } : marks;
  return { session, marks: left };
}

export function ConsoleScene({
  state,
  viewer,
  layout,
}: {
  state: ConsoleState;
  viewer: "admin" | "labeller";
  layout: "overview" | "black";
}) {
  const [{ session, marks }] = useState(() => {
    const built = buildSession(state);
    return viewer === "labeller"
      ? { ...built, session: labellerSession(built.session) }
      : built;
  });
  const first = firstAmberStop(session, marks);
  return (
    <LabelConsole
      session={session}
      marks={marks}
      video={
        state === "noVideo" ? null : { url: FILM_URL, startTimeSeconds: 0 }
      }
      viewerKind={viewer}
      initialLayoutMode={layout}
      {...(first ? { initialExpandedPointId: first } : {})}
      upload={UPLOAD}
      onSaveShot={fail}
      onSavePoint={fail}
      operations={OPERATIONS}
      headerAction={
        viewer === "labeller" ? (
          <span className="text-[13px] font-medium text-[var(--blue)]">
            Back to my matches
          </span>
        ) : (
          <span className="text-[13px] font-medium text-[var(--blue)]">
            Match report
          </span>
        )
      }
    />
  );
}

/** Puts `children` into the live console, `where` the first match of `after`. */
export function Into({
  selector,
  where,
  children,
}: {
  selector: string;
  where: "after" | "inside";
  children: ReactNode;
}) {
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => {
    let node: HTMLElement | null = null;
    const timer = window.setInterval(() => {
      const target = document.querySelector(selector);
      if (!target) return;
      window.clearInterval(timer);
      node = document.createElement("div");
      node.style.display = "contents";
      if (where === "after") target.after(node);
      else target.append(node);
      setHost(node);
    }, 100);
    return () => {
      window.clearInterval(timer);
      node?.remove();
    };
  }, [selector, where]);
  return host ? createPortal(children, host) : null;
}

export const RAIL_HEADER = "[data-label-rail-header]";

const QUIET =
  "h-8 shrink-0 cursor-pointer rounded-[var(--radius-button)] px-2 text-[12px] font-medium whitespace-nowrap text-white/70 hover:text-white";

/** The rail's own strip (label-error-marking.tsx draws it the same way). */
export function RailStrip({
  title,
  detail,
  quiet,
  primary,
}: {
  title: string;
  detail: string;
  quiet?: string;
  primary?: string;
}) {
  return (
    <div className="flex shrink-0 items-center gap-3 bg-white/[0.06] px-[14px] py-3 shadow-[inset_0_-1px_0_color-mix(in_oklab,var(--color-white)_8%,transparent)]">
      <div className="flex min-w-0 flex-1 flex-col gap-px">
        <span className="text-[12px] leading-[18px] font-medium text-white">
          {title}
        </span>
        <span className="text-[11px] leading-[16.5px] text-white/60">
          {detail}
        </span>
      </div>
      {quiet ? (
        <button type="button" className={QUIET}>
          {quiet}
        </button>
      ) : null}
      {primary ? (
        <button type="button" className={advButton("primary", "sm")}>
          {primary}
        </button>
      ) : null}
    </div>
  );
}

/**
 * The overview header as proposed: one blue button, whichever step is next,
 * and the word Published wherever it says Complete. A mockup's edit of the
 * drawn page, once it is up.
 */
export function OverviewHeaderEdits({ ready }: { ready: boolean }) {
  useEffect(() => {
    const timer = window.setInterval(() => {
      const open = document.querySelector("[data-open-labelling]");
      if (!open) return;
      window.clearInterval(timer);
      const publish = document.querySelector<HTMLElement>(
        "[data-submit-review], [data-mark-complete]",
      );
      const word = document.querySelector("[data-session-complete]");
      if (word) word.textContent = "Published";
      if (publish && ready) {
        publish.className = advButton("primary", "sm");
        open.className = advButton("outline", "sm");
        open.after(publish);
      }
    }, 100);
    return () => window.clearInterval(timer);
  }, [ready]);
  return null;
}
