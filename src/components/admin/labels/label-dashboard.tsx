"use client";

import { useMemo, type ReactNode } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  CircleAlert,
} from "lucide-react";
import { AdminBackLink } from "@/components/admin/admin-back-link";
import { AdminPage } from "@/components/admin/admin-page";
import { LABEL_SESSION_PAGE } from "@/components/admin/labels/label-layout";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import type { LabelUploadInfo } from "@/lib/data/label-overview-server";
import { buildAppliedRows, expectedStats } from "@/lib/services/labels/apply";
import {
  allErrorsJudged,
  isMarkableError,
  unmarkableErrors,
} from "@/lib/services/labels/ending-derived";
import {
  errorStops,
  flagGroups,
  openFlags,
  type FlagGroup,
  type OpenFlag,
} from "@/lib/services/labels/flag-nav";
import type { FlagCounts } from "@/lib/services/labels/job-groups";
import type { LabelMarks } from "@/lib/services/labels/marks";
import type { LabelGameBand } from "@/lib/services/labels/score";
import {
  isWithdrawnAdd,
  isWithdrawnPointAdd,
  labelProgress,
  type LabelPoint,
  type LabelSide,
  type LabelStartScore,
  type LabelVideo,
  type MatchScore,
} from "@/lib/services/labels/session";
import {
  enteredScore,
  formatPair,
  labelSetScores,
  type LabelSetScore,
} from "@/lib/services/labels/set-scores";
import {
  LabelUploadCard,
  type LabelUploadCardProps,
} from "@/components/admin/labels/label-upload-card";
import { partialPublishWarnings } from "@/lib/services/labels/session-status";
import { advButton } from "@/lib/ui/adv-button";
import { MenuSelect } from "@/components/ui/menu-select";
import { cn } from "@/lib/utils";

/**
 * The label session outside full screen: the match's data, read. Nobody labels
 * here — there is no film, no court and no editable row — so the page answers
 * the questions asked before and after a labelling sitting.
 *
 * One column across the full width of the page, the same for the admin and the
 * labeller (the owner, 2026-11-30; the labeller's was two columns of cards):
 *
 *   a progress line counted in flags, "X of Y flags resolved" over a bar
 *     once the session has a starting count, else "N flags left"
 *   what was entered at upload, with the whole-match switch
 *     (label-upload-card.tsx), before the work that depends on it
 *   the publish checklist, each open row naming the set, point or game it
 *     concerns and opening full screen there
 *
 * Both work until the flags are resolved, not every point, so there is no
 * "Every point checked" item and no points-checked count here.
 *
 * Read off the same pure rules the rail draws from, so the two never
 * disagree: `openFlags` / `flagGroups` for what is flagged, `labelSetScores`
 * for the score, `completeWarnings` (computed by the console, handed in as
 * `warnings`) for what a publish writes partly or leaves out.
 *
 * `/design/labels` shows it on a made-up match.
 */

export interface LabelDashboardProps {
  points: readonly LabelPoint[];
  /** The live marks; null on a session labelled without them. */
  marks: LabelMarks | null;
  /** `labelScores(points, adScoring, startScore).games`, as the console scored them. */
  games: readonly LabelGameBand[];
  adScoring: boolean;
  /** Where the video starts in the match; null or absent: at the beginning. */
  startScore?: LabelStartScore | null;
  /**
   * The flags open when the console first counted them
   * (`LabelSession.startOpenCounts`). Null or absent: no starting count, and
   * the admin's progress line reads "N flags left" with no bar.
   */
  startOpenCounts?: FlagCounts | null;
  /**
   * The console's open count now, amber and grey — the pair it saves as
   * `open_counts`, the same rule `startOpenCounts` was copied from. Absent:
   * counted from `openFlags` here.
   */
  openCounts?: FlagCounts | null;
  names: Record<LabelSide, string>;
  /**
   * Who reads it. Both get the same page and both publish (a labeller through
   * submit-session.ts); the upload card shows a labeller no names and leaves
   * the match record to an admin.
   */
  audience?: "admin" | "labeller";
  finalScore: readonly (readonly number[])[] | null;
  matchScore: MatchScore | null;
  /** The video stops before the match does: the sets are not held to the record. */
  videoEndsEarly: boolean | null;
  /** `completeWarnings(...)`: what "Publish" would list. */
  warnings: readonly string[];
  /** Whether the console is asking for the errors yet (`errorMarkingReady`). */
  errorsReady?: boolean;
  /** Start marking errors, full screen. Absent: the check only reads. */
  onMarkErrors?: () => void;
  /** The session is published; nothing is left to do but read. */
  complete: boolean;
  /** What the uploader entered; null when it could not be read. */
  upload: LabelUploadInfo | null;
  /** The players' full names, for the upload card; else `names`. */
  playerNames?: Record<LabelSide, string>;
  /** The session's signed video, for the upload card's first frame. */
  video?: LabelVideo | null;
  /** The upload card's writes (label-upload-card.tsx); absent: it only reads. */
  onSessionFields?: LabelUploadCardProps["onSessionFields"];
  onSwitchPlayers?: LabelUploadCardProps["onSwitchPlayers"];
  onSaveEdits?: LabelUploadCardProps["onSaveEdits"];
  onSaveMatch?: LabelUploadCardProps["onSaveMatch"];
  /** Open full screen, on a point when one is named. */
  onOpen: (pointId?: string) => void;
}

/** Everything the cards read, computed once. */
interface Reading {
  flagged: OpenFlag[];
  sets: LabelSetScore[];
  entered: number[][] | null;
}

type WidgetProps = LabelDashboardProps & { reading: Reading };

export function LabelDashboard(props: LabelDashboardProps) {
  const {
    points,
    marks,
    games,
    names,
    adScoring,
    finalScore,
    matchScore,
    upload,
    startScore = null,
    audience = "admin",
  } = props;
  const flagged = useMemo(
    () => (marks ? openFlags(points, marks) : []),
    [points, marks],
  );
  const reading: Reading = {
    flagged,
    sets: useMemo(
      () => labelSetScores(points, games, startScore),
      [points, games, startScore],
    ),
    entered: enteredScore(finalScore, matchScore),
  };
  const livePoints = points.filter(
    (point) => point.status !== "deleted",
  ).length;
  const widget = { ...props, reading };

  return (
    <div
      data-label-dashboard=""
      className="-mr-14 flex min-h-0 flex-1 flex-col overflow-y-auto pr-14 pb-10"
    >
      <div className="flex w-full flex-col gap-7">
        {/* A complete session reads "Published": flags still counted above
            it would read as a contradiction. */}
        {props.complete ? null : <FlagsLeft {...widget} />}
        <LabelUploadCard
          upload={upload}
          names={props.playerNames ?? names}
          audience={audience}
          video={props.video}
          pointCount={livePoints}
          adScoring={adScoring}
          startScore={startScore}
          firstGameType={games[0]?.gameType}
          videoEndsEarly={props.videoEndsEarly}
          onSessionFields={props.onSessionFields}
          onSwitchPlayers={props.onSwitchPlayers}
          onSaveEdits={props.onSaveEdits}
          onSaveMatch={props.onSaveMatch}
        />
        <Checklist {...widget} />
      </div>
    </div>
  );
}

// ── Shared parts ───────────────────────────────────────────────────────────

/**
 * The page's inks, as inline styles: the DS type classes (`text-body`,
 * `text-data`…) are unlayered and set a colour of their own, which a Tailwind
 * colour utility on the same element loses to.
 */
const INK = {
  900: { color: "var(--ink-900)" },
  600: { color: "var(--ink-600)" },
  500: { color: "var(--ink-500)" },
} as const;

/** One reading of the match: a card, its title and an optional aside. */
function Card({
  title,
  aside,
  children,
}: {
  title: string;
  aside?: string;
  children: React.ReactNode;
}) {
  return (
    <section
      data-dashboard-card={title}
      className="flex min-w-0 flex-col gap-3.5 rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] p-5 shadow-[var(--shadow-card)]"
    >
      <div className="flex items-baseline justify-between gap-6">
        <h2 className="text-title" style={INK[900]}>
          {title}
        </h2>
        {aside ? (
          <span className="text-micro tabular shrink-0" style={INK[500]}>
            {aside}
          </span>
        ) : null}
      </div>
      {children}
    </section>
  );
}

function Quiet({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-body" style={INK[500]}>
      {children}
    </p>
  );
}

// ── Before you publish ─────────────────────────────────────────────────────

type CheckState = "done" | "open" | "blocking";

interface CheckItem {
  state: CheckState;
  title: string;
  detail: string;
  /** Where to go to deal with it: the labeller's "Open". */
  pointId?: string;
  /**
   * The admin's way in: the set, point or game the check concerns, named
   * ("Set 1", "Point 57", "Game 9"), and the point full screen opens on.
   */
  target?: { label: string; pointId: string };
  /** A way in other than a point: a quiet link, or the card's one button. */
  link?: { label: string; onClick: () => void };
  button?: { label: string; onClick: () => void };
}

/** The flag on the earliest point, in rail order. */
function firstFlag(list: readonly OpenFlag[]): OpenFlag | undefined {
  return list.reduce<OpenFlag | undefined>(
    (min, flag) =>
      min === undefined || flag.pointNumber < min.pointNumber ? flag : min,
    undefined,
  );
}

/**
 * The route to publishing, as the things that must be true first, for the
 * admin and the labeller alike (the owner, 2026-11-30): both work until the
 * flags are resolved, not through every point. Each open check names the set,
 * point or game it concerns (`target`).
 */
function publishChecks({
  points,
  marks,
  warnings,
  videoEndsEarly,
  reading,
  errorsReady = false,
  onMarkErrors,
}: WidgetProps): CheckItem[] {
  const { sets, entered, flagged } = reading;
  const shownSet = (setNumber: number) =>
    sets.find((set) => set.setNumber === setNumber)?.setShown ?? setNumber;
  const live = points.filter((point) => point.status !== "deleted");
  const amber = flagged.filter((flag) => !flag.data);
  const greyFlags = flagged.filter((flag) => flag.data);
  const grey = greyFlags.length;
  const pointTarget = (flag: OpenFlag | undefined) =>
    flag
      ? { label: `Point ${flag.pointNumber}`, pointId: flag.pointId }
      : undefined;
  const differing = sets.flatMap((set) => {
    const want = entered?.[set.setNumber - 1];
    if (!want) return [];
    const record = formatPair([want[0] ?? 0, want[1] ?? 0]);
    const labelled = formatPair(set.games);
    return record === labelled ? [] : [{ set, record, labelled }];
  });
  const openGames = sets.reduce(
    (sum, set) => sum + set.unfinished.length + set.overflow.length,
    0,
  );
  // A point the publish writes only partly, or leaves out.
  const partial = partialPublishWarnings(warnings);
  const plural = (n: number, one: string, many = `${one}s`) =>
    `${n} ${n === 1 ? one : many}`;
  // The first such point, read off its sentence ("Point 9 isn't on…").
  const partialPoint = partial
    .map((warning) => /^Point (\d+)\b/.exec(warning))
    .map((match) => (match ? Number(match[1]) : null))
    .find((n): n is number => n !== null);
  const partialId =
    partialPoint === undefined
      ? undefined
      : live.find((point) => point.pointIndex + 1 === partialPoint)?.id;
  // The first game left short or run over, opened on its first point.
  const openGame = sets
    .flatMap((set) => [...set.unfinished, ...set.overflow])
    .sort((a, b) => a.setNumber - b.setNumber || a.gameNumber - b.gameNumber)
    .at(0);
  const openGamePoint = openGame
    ? live
        .filter(
          (point) =>
            point.setNumber === openGame.setNumber &&
            point.gameNumber === openGame.gameNumber,
        )
        .reduce<LabelPoint | undefined>(
          (min, point) =>
            min === undefined || point.pointIndex < min.pointIndex
              ? point
              : min,
          undefined,
        )
    : undefined;
  const gameTarget =
    openGame && openGamePoint
      ? {
          label:
            sets.length > 1
              ? `Set ${shownSet(openGame.setNumber)} · Game ${openGame.gameInSet}`
              : `Game ${openGame.gameInSet}`,
          pointId: openGamePoint.id,
        }
      : undefined;
  const flagsOn = (list: readonly OpenFlag[]) =>
    `${plural(list.length, "flag")} open on ${plural(new Set(list.map((f) => f.pointId)).size, "point")}.`;

  const scoreFlags: CheckItem =
    amber.length > 0
      ? {
          state: "open",
          title: "Nothing left to fix first",
          detail: flagsOn(amber),
          target: pointTarget(firstFlag(amber)),
        }
      : {
          state: "done",
          title: "Nothing left to fix first",
          detail: "No amber flag is open.",
        };
  const wrongData: CheckItem =
    grey > 0
      ? {
          state: "open",
          title: "Nothing left worth a look",
          detail: `${flagsOn(greyFlags)} None blocks publishing.`,
          target: pointTarget(firstFlag(greyFlags)),
        }
      : {
          state: "done",
          title: "Nothing left worth a look",
          detail: "No grey flag is open.",
        };

  return [
    videoEndsEarly === true
      ? {
          state: "done",
          title: "Score adds up",
          detail:
            "The video ends before the match does, so the sets are not held to the record.",
        }
      : entered === null
        ? {
            state: "open",
            title: "Score adds up",
            detail: "No score was entered to check the sets against.",
          }
        : differing.length > 0
          ? {
              // Published as labelled either way; the record still disagrees.
              state: "open",
              title: "Score adds up",
              detail: differing
                .map(
                  (d) =>
                    `Set ${d.set.setShown ?? d.set.setNumber} is labelled ${d.labelled} against a record of ${d.record}`,
                )
                .join(". "),
              pointId: differing[0].set.lastPointId,
              target: {
                label: `Set ${differing[0].set.setShown ?? differing[0].set.setNumber}`,
                pointId: differing[0].set.lastPointId,
              },
            }
          : {
              state: "done",
              title: "Score adds up",
              detail: "Every labelled set matches the match record.",
            },
    partial.length > 0
      ? {
          state: "open",
          title: "Every point can be written",
          detail:
            partial.length === 1
              ? partial[0]
              : `${partial[0]} (and ${partial.length - 1} more)`,
          target:
            partialPoint !== undefined && partialId
              ? { label: `Point ${partialPoint}`, pointId: partialId }
              : undefined,
        }
      : {
          state: "done",
          title: "Every point can be written",
          detail: "No point is missing what a publish needs.",
        },
    scoreFlags,
    wrongData,
    openGames > 0
      ? {
          state: "open",
          title: "Every game finished",
          detail: `${plural(openGames, "game")} unfinished or with points past its end.`,
          target: gameTarget,
        }
      : {
          state: "done",
          title: "Every game finished",
          detail: "No game is short or runs over.",
        },
    errorsCheck(points, errorsReady, onMarkErrors),
    ...scoreStreamCheck(marks),
  ];
}

/**
 * The vendor's score stream hardly moved over the match (marks.ts
 * `scoreStalled`). Open, never blocking, and only on such a match: the games,
 * servers and winners were read from the serve and the last shot, so every
 * game needs checking, not only the marked points.
 */
function scoreStreamCheck(marks: WidgetProps["marks"]): CheckItem[] {
  const stall = marks?.scoreStalled;
  if (!stall) return [];
  const changes =
    stall.gameChanges === 0
      ? "never changed"
      : `changed ${stall.gameChanges === 1 ? "once" : `${stall.gameChanges} times`}`;
  return [
    {
      state: "open",
      title: "Score read off the video",
      detail: `The vendor’s game score ${changes} over ${stall.points} points, so the games, servers and winners here come from the serve and the last shot. Check every game, not only the marked points.`,
    },
  ];
}

/**
 * Every error marked forced or unforced. Open, never blocking: a publish with
 * errors unmarked reports plain Errors. Until the rest is settled it waits, and
 * says so; then it asks.
 */
export function errorsCheck(
  points: readonly LabelPoint[],
  ready: boolean,
  onMarkErrors?: () => void,
): CheckItem {
  const title = "Every error marked";
  const total = points.filter(isMarkableError);
  const left = errorStops(points).length;
  // No stroke to mark: nothing can ask about it, and it holds the split back.
  const unmarkable = unmarkableErrors(points).length;
  const heldBack =
    unmarkable === 1
      ? "1 error has no shots to mark, so this match shows Errors only."
      : `${unmarkable} errors have no shots to mark, so this match shows Errors only.`;
  if (total.length === 0) {
    return unmarkable > 0
      ? { state: "open", title, detail: heldBack }
      : { state: "done", title, detail: "No error to mark." };
  }
  if (left === 0) {
    const forced = total.filter((p) => p.errorKind === "forced").length;
    const counts = `${forced} forced, ${total.length - forced} unforced.`;
    return unmarkable > 0
      ? { state: "open", title, detail: `${counts} ${heldBack}` }
      : { state: "done", title, detail: counts };
  }
  if (!ready) {
    return {
      state: "open",
      title,
      detail: `${left} to mark, once the amber flags are fixed.`,
    };
  }
  const marked = total.length - left;
  return {
    state: "open",
    title,
    detail:
      marked > 0
        ? `${marked} of ${total.length} marked. Publish now and the match reports plain Errors, with your marks kept.`
        : `Forced or unforced, ${left} to mark. Publish without them and the match reports plain Errors.`,
    button: onMarkErrors
      ? {
          label: `Mark ${left} ${left === 1 ? "error" : "errors"}`,
          onClick: onMarkErrors,
        }
      : undefined,
  };
}

const CHECK_WORD: Record<CheckState, string> = {
  done: "Done",
  open: "Open",
  blocking: "Blocks publishing",
};

/** A check's state as a mark: a green tick, an empty ring, or an alert. */
function CheckMark({ state, word }: { state: CheckState; word: string }) {
  return (
    <span
      role="img"
      aria-label={word}
      className={cn(
        "mt-px grid size-4 place-items-center rounded-full",
        state === "done" &&
          "text-[var(--success)] shadow-[inset_0_0_0_1.5px_var(--success)]",
        state === "open" && "shadow-[inset_0_0_0_1.5px_var(--ink-300)]",
        state === "blocking" && "text-[var(--warning-text)]",
      )}
    >
      {state === "done" ? (
        <Check className="size-2.5" strokeWidth={2.5} aria-hidden="true" />
      ) : state === "blocking" ? (
        <CircleAlert className="size-4" strokeWidth={1.5} aria-hidden="true" />
      ) : null}
    </span>
  );
}

/** The sentence a published session reads instead of its checklist. */
function Published() {
  return (
    <Card title="Published">
      <Quiet>
        These labels are the match’s points and statistics. Reopen the session
        to change them.
      </Quiet>
    </Card>
  );
}

// ── The admin's page ───────────────────────────────────────────────────────

/**
 * How far the work is, counted in flags, split the way the rail splits it.
 *
 * With a starting count (`startOpenCounts`, the first `open_counts` the
 * console saved) it reads "X of Y flags resolved" over a bar: Y is the start's
 * amber + grey, X is Y less what is open now, floored at 0 since work can raise
 * flags past the start. Without one it reads "N flags left", no bar.
 *
 * What is open now is the console's `openCounts` when it hands them in, not
 * `openFlags` here: the two differ. The console's amber also counts the set
 * that doesn't add up (`sessionScoreMismatch`), one stop `openFlags` never
 * holds, and the start was copied from that pair — so X takes the same source
 * as Y, and so does the split after it. Without a start the "N flags left"
 * line takes the console's `openCounts` too, so it matches the boards (which
 * read the saved `open_counts`); with no `openCounts` it counts `openFlags`.
 */
function FlagsLeft({
  marks,
  reading,
  startOpenCounts,
  openCounts,
}: WidgetProps) {
  const { flagged } = reading;
  const data = flagged.filter((flag) => flag.data).length;
  const score = flagged.length - data;
  const total = startOpenCounts
    ? startOpenCounts.amber + startOpenCounts.grey
    : 0;
  // The console's amber also holds the score that doesn't add up, which the
  // checklist shows as its own "Score adds up" row. Named apart, the "to fix"
  // figure is the checklist's flags on points, and the total still
  // matches the boards.
  const split = (counts: FlagCounts) => {
    const onPoints = Math.min(counts.amber, score);
    const unbalanced = counts.amber - onPoints;
    return [
      `${onPoints} to fix`,
      ...(unbalanced > 0 ? ["the score doesn't add up"] : []),
      `${counts.grey} worth a look`,
    ].join(", ");
  };
  // The console's count when it hands one in, so this line and the boards
  // (which read the `open_counts` it saves) give the same number.
  const open = openCounts ?? { amber: score, grey: data };
  const left = open.amber + open.grey;
  // A start of zero has nothing to count from: the line reads as without one.
  if (marks && startOpenCounts && total > 0) {
    const resolved = Math.max(0, total - left);
    return (
      <section
        data-dashboard-card="Progress"
        aria-label="Progress"
        className="flex flex-col gap-2"
      >
        <p data-flags-left="" className="text-body tabular" style={INK[600]}>
          <span className="text-title" style={INK[900]}>
            {`${resolved} of ${total} ${total === 1 ? "flag" : "flags"} resolved`}
          </span>{" "}
          {`${left} left: ${split(open)}`}
        </p>
        <div
          role="progressbar"
          aria-label="Flags resolved"
          aria-valuemin={0}
          aria-valuemax={total}
          aria-valuenow={resolved}
          className="h-1.5 overflow-hidden rounded-full bg-[var(--surface-subtle)]"
        >
          <div
            className="h-full rounded-full bg-[var(--ink-900)]"
            style={{ width: `${(resolved / total) * 100}%` }}
          />
        </div>
      </section>
    );
  }
  return (
    <section data-dashboard-card="Progress" aria-label="Progress">
      <p data-flags-left="" className="text-body tabular" style={INK[600]}>
        {!marks ? (
          "This session is labelled without marks, so nothing is flagged."
        ) : left === 0 ? (
          <span className="text-title" style={INK[900]}>
            No flags left
          </span>
        ) : (
          <>
            <span className="text-title" style={INK[900]}>
              {`${left} ${left === 1 ? "flag" : "flags"} left:`}
            </span>{" "}
            {split(open)}
          </>
        )}
      </p>
    </section>
  );
}

/**
 * The admin's way into a check: the set, point or game it concerns, named, or
 * the check's own quiet link. The row is not one big link — a check can carry
 * a button of its own.
 */
export function CheckTarget({
  children,
  label,
  onClick,
  onOpen,
  target,
}: {
  children: React.ReactNode;
  label?: string;
  /** The check's own link. */
  onClick?: () => void;
  /** With `target`: full screen, on the target's point. */
  onOpen?: (pointId?: string) => void;
  target?: { label: string; pointId: string };
}) {
  return (
    <button
      type="button"
      data-check-target={target?.label}
      data-check-point={target?.pointId}
      aria-label={label}
      onClick={target ? () => onOpen?.(target.pointId) : onClick}
      className="text-body-sm inline-flex cursor-pointer items-center gap-0.5 rounded-[var(--radius-button)] py-1 pr-1 pl-2 whitespace-nowrap transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none"
      style={INK[600]}
    >
      {children}
      <ChevronRight
        className="size-3.5"
        strokeWidth={1.8}
        style={{ color: "var(--ink-400)" }}
        aria-hidden="true"
      />
    </button>
  );
}

/** "Before you publish", as the page's body. */
function Checklist(props: WidgetProps) {
  const { complete, onOpen } = props;
  if (complete) return <Published />;
  const checks = publishChecks(props);
  return (
    <Card title="Before you publish">
      <ul className="flex flex-col">
        {checks.map((check) => (
          <li
            key={check.title}
            data-publish-check={check.state}
            data-check-title={check.title}
            className="grid min-h-12 grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-3 border-t border-[var(--border-card)] py-2.5 first:border-t-0 first:pt-0 last:pb-0"
          >
            <CheckMark state={check.state} word={CHECK_WORD[check.state]} />
            <div className="flex min-w-0 flex-col">
              <span className="text-body" style={INK[900]}>
                {check.title}
              </span>
              <span className="text-body-sm" style={INK[600]}>
                {check.detail}
              </span>
              {check.button ? (
                <button
                  type="button"
                  data-mark-errors=""
                  onClick={check.button.onClick}
                  className={cn(
                    advButton("primary", "sm"),
                    "mt-2.5 self-start",
                  )}
                >
                  {check.button.label}
                </button>
              ) : null}
            </div>
            {check.target ? (
              <CheckTarget
                target={check.target}
                label={`Open ${check.target.label}: ${check.title}`}
                onOpen={onOpen}
              >
                {check.target.label}
              </CheckTarget>
            ) : check.link ? (
              <CheckTarget onClick={check.link.onClick}>
                {check.link.label}
              </CheckTarget>
            ) : (
              <span />
            )}
          </li>
        ))}
      </ul>
    </Card>
  );
}

// ── The admin's page, loading ──────────────────────────────────────────────

/** Rows the checklist's skeleton draws: the admin's usual set. */
const PENDING_CHECKS = 5;

/**
 * `/admin/labels/[sessionId]` while it loads (`[sessionId]/loading.tsx`): the
 * page's own bounded column with the way back, the console's header (the
 * avatar pair, title and meta line, the header's buttons) and this overview's
 * body — the "N flags left" line, the "Before you publish" card and the
 * "Entered at upload" bar — as `LabelDashboard` draws them for an admin.
 * Card titles are real; every value, and every button that depends on the
 * session's status, is a bar.
 */
export function LabelSessionPageSkeleton() {
  return (
    <AdminPage className={LABEL_SESSION_PAGE}>
      <AdminBackLink href="/admin/labels" className="shrink-0 self-start">
        Labels
      </AdminBackLink>
      <div className="flex min-h-0 flex-1 flex-col gap-6">
        <PendingRegion
          label="the match"
          className="shrink-0"
          innerClassName="flex items-end justify-between gap-8"
        >
          <div className="flex min-w-0 items-center gap-4">
            <span className="flex shrink-0">
              <PendingBar className="relative size-10 rounded-full" />
              <PendingBar className="-ml-2.5 size-10 rounded-full shadow-[0_0_0_2px_var(--surface-card)]" />
            </span>
            <div className="flex min-w-0 flex-col gap-1.5">
              <span className="flex h-9 items-center">
                <PendingBar className="h-6 w-80" />
              </span>
              <span className="flex h-[26px] items-center gap-1.5">
                <PendingBar className="size-[26px] rounded-[var(--radius-element)]" />
                <PendingBar className="h-3 w-64" />
              </span>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-5">
            <PendingBar className="h-8 w-[72px] rounded-[var(--radius-button)]" />
            <PendingBar className="h-8 w-28 rounded-[var(--radius-button)]" />
            <PendingBar className="h-3 w-20" />
          </div>
        </PendingRegion>

        <div className="-mr-14 flex min-h-0 flex-1 flex-col overflow-y-auto pr-14 pb-10">
          <div className="flex w-full flex-col gap-7">
            <PendingRegion
              label="flags left"
              innerClassName="flex h-6 items-center"
            >
              <PendingBar className="h-3.5 w-96" />
            </PendingRegion>

            <section className="flex flex-col gap-4 rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] p-5 shadow-[var(--shadow-card)]">
              <div className="flex min-h-8 items-center">
                <h2 className="text-title" style={INK[900]}>
                  Entered at upload
                </h2>
              </div>
              <PendingRegion
                label="what was entered at upload"
                innerClassName="grid grid-cols-[440px_minmax(0,1fr)] items-start gap-x-12 gap-y-6 max-[1100px]:grid-cols-1"
              >
                <PendingBar className="aspect-video w-full rounded-[var(--radius-element)]" />
                <div className="grid grid-cols-2 gap-x-10">
                  {[0, 1].map((column) => (
                    <div key={column} className="flex flex-col">
                      {Array.from({ length: 6 }, (_, i) => (
                        <span key={i} className="flex h-10 items-center">
                          <PendingBar className="h-3 w-44" />
                        </span>
                      ))}
                    </div>
                  ))}
                </div>
              </PendingRegion>
            </section>

            <Card title="Before you publish">
              <PendingRegion label="the publish checklist">
                <ul className="flex flex-col">
                  {Array.from({ length: PENDING_CHECKS }, (_, i) => (
                    <li
                      key={i}
                      className="grid min-h-12 grid-cols-[16px_minmax(0,1fr)_auto] items-center gap-x-3 border-t border-[var(--border-card)] py-2.5 first:border-t-0 first:pt-0 last:pb-0"
                    >
                      <PendingBar className="size-4 rounded-full" />
                      <span className="flex min-w-0 flex-col gap-1.5">
                        <PendingBar className="h-3 w-48" />
                        <PendingBar className="h-3 w-80" />
                      </span>
                      <PendingBar className="h-3 w-14" />
                    </li>
                  ))}
                </ul>
              </PendingRegion>
            </Card>
          </div>
        </div>
      </div>
    </AdminPage>
  );
}
