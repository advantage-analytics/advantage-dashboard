import type { RecordingSource } from "@/app/onboarding/answers";
import type { Viewer, WorkspaceKind } from "@/lib/workspace/types";

/**
 * The first-run report tours, their eligibility and the getting-set-up steps
 * that track them. Pure — no `react` or `next/*` imports, like
 * `src/app/onboarding/steps.ts` — so every rule here is pinned by an offline
 * spec (`tests/onboarding-tours.spec.ts`) without rendering a report.
 *
 * Design: `work/first-run-onboarding/02_design/output/design.md` §5 (steps),
 * §7 (entry points) and §8 (first-report eligibility). The getting-set-up
 * steps (§9) live in the activity tray (`tray-setup.ts`), not here.
 */

export type TourId = "sample" | "first-report";

/**
 * The one-card hints the shell shows once: the workspace switcher in the
 * sidebar and the activity tray in the header. Not tours — one card, no
 * steps — but they stamp a `users` column exactly as a tour does.
 */
export type HintId = "workspace-switcher" | "activity-tray";

/**
 * A question the shell asks once and never again — answered or dismissed,
 * it stamps a `users` column as a tour does. The first-match feedback prompt
 * (`components/dashboard/feedback/first-match-feedback.tsx`) is the one so far.
 */
export type PromptId = "first-match-feedback";

/**
 * The label console's own two (`lib/labels/first-run.ts`): its first-login
 * tour and its What's new dialog.
 */
export type LabelSeenId = "label-tour" | "label-news";

/**
 * The What's new panel, and the hint and tour that open once by themselves on
 * a match (`lib/onboarding/whats-new.ts`).
 */
export type FeatureSeenId = "whats-new" | "playlist-hint" | "check-match-tour";

/** Anything whose seen-state is a `users` column: a tour, a hint or a prompt. */
export type SeenId = TourId | HintId | PromptId | LabelSeenId | FeatureSeenId;

/**
 * The `data-tour="<id>"` attribute values a report renders. Adding these
 * attributes is the only change the tour makes to existing report components.
 */
export const TOUR_TARGETS = [
  "scoreboard",
  "insight",
  "head-to-head",
  "shots",
  "film",
] as const;

export type TourTarget = (typeof TOUR_TARGETS)[number];

/** The report view a step switches to (via `?tab=`) before anchoring. */
export type TourTab = "statistics" | "shots" | "film";

/**
 * The view each target is rendered in, or `null` for the rail, which every
 * view keeps. The runner uses it to tell a target that is merely out of view
 * (the Statistics sections while Film is open) from one the report never
 * rendered: only the latter drops its step before the tour opens.
 */
export const TOUR_TARGET_VIEW: Record<TourTarget, TourTab | null> = {
  scoreboard: null,
  insight: "statistics",
  "head-to-head": "statistics",
  shots: null,
  film: null,
};

/**
 * `users` column each tour or hint stamps when it is finished or skipped.
 * Shared by the `markTourDone` action (the write) and the workspace
 * context's `users` read (`Viewer.*DoneAt`), so the two can never name
 * different columns. Exported from here, a
 * plain module, because the action file is `"use server"` and may export
 * only async functions. The hint columns are also read by
 * `getWorkspaceContext`, which the shell already calls once per request.
 */
export const TOUR_COLUMN = {
  sample: "sample_tour_done_at",
  "first-report": "first_report_tour_done_at",
  "workspace-switcher": "workspace_hint_done_at",
  "activity-tray": "activity_hint_done_at",
  "first-match-feedback": "first_match_feedback_done_at",
  "label-tour": "label_tour_done_at",
  "label-news": "label_news_seen_at",
  "whats-new": "whats_new_seen_at",
  "playlist-hint": "playlist_hint_done_at",
  "check-match-tour": "check_match_tour_done_at",
} as const satisfies Record<SeenId, string>;

export interface TourStep {
  target: TourTarget;
  tab?: TourTab;
  title: string;
  /** One sentence. */
  body: string;
}

export const TOURS: Record<TourId, readonly TourStep[]> = {
  sample: [
    {
      target: "scoreboard",
      title: "Scoreboard",
      body: "The score set by set, with who served and who won each game.",
    },
    {
      target: "insight",
      tab: "statistics",
      title: "Match summary",
      body: "A short read of the match that names the one thing that decided it.",
    },
    {
      target: "head-to-head",
      tab: "statistics",
      title: "Head-to-head",
      body: "Each player's serve, return and rally numbers side by side.",
    },
    {
      target: "shots",
      tab: "shots",
      title: "Serve placement",
      body: "Where every serve landed, split by first and second serve.",
    },
    {
      target: "film",
      tab: "film",
      title: "Film",
      body: "The match video, with a point list so you can jump straight to any rally.",
    },
  ],
  "first-report": [
    {
      target: "scoreboard",
      title: "Your scoreboard",
      body: "Your score set by set, with who served and who won each game.",
    },
    {
      target: "insight",
      tab: "statistics",
      title: "Your summary",
      body: "A short read of your match that names the one thing that decided it.",
    },
    {
      target: "head-to-head",
      tab: "statistics",
      title: "Head-to-head",
      body: "Your serve, return and rally numbers set against your opponent's.",
    },
    {
      target: "shots",
      tab: "shots",
      title: "Your serve placement",
      body: "Where each of your serves landed, split by first and second serve.",
    },
    {
      target: "film",
      tab: "film",
      title: "Your film",
      body: "Your match video, with a point list so you can jump straight to any rally.",
    },
  ],
};

/**
 * The tour's steps whose target is on the page, in tour order. A report with
 * no film or no points drops those steps; when nothing is present the result
 * is empty and the tour never opens. The runner passes every target it has
 * not seen missing from its own view (`TOUR_TARGET_VIEW`), and calls again as
 * a step's target turns out never to appear — so the count a step prints can
 * shrink, but never names a step the report has already been seen to lack.
 */
export function resolveSteps(
  tour: TourId,
  presentTargets: Iterable<TourTarget>,
): TourStep[] {
  const present = new Set<TourTarget>(presentTargets);
  return TOURS[tour].filter((step) => present.has(step.target));
}

/**
 * Where a solo player lands when onboarding finishes, by how they record:
 * straight into the upload wizard (pre-selecting SwingVision for an import),
 * or — with nothing to upload yet — into the sample report's tour.
 */
export function soloDestination(
  recordingSource: RecordingSource | null,
): string {
  switch (recordingSource) {
    case "video":
      return "/dashboard/matches/new";
    case "swing-vision":
      return "/dashboard/matches/new?source=swing-vision";
    default:
      return "/dashboard/matches/sample?tour=1";
  }
}

/**
 * Has this player seen a report of any kind — the sample's tour, or their
 * own first report? Either counts: a player who has read their own first
 * report has nothing to learn from the sample, and `firstReportTourDoneAt`
 * is also settled for anyone with more than one finished match (see
 * `Viewer`), so a veteran reads as seen by construction. Both columns ride
 * the workspace context, so this costs no read. The one rule behind the
 * tray's "Tour a sample report" step and the analysis page's "While you
 * wait, see a sample report" line.
 */
export function hasSeenAReport(
  viewer: Pick<Viewer, "sampleTourDoneAt" | "firstReportTourDoneAt">,
): boolean {
  return (
    viewer.sampleTourDoneAt !== null || viewer.firstReportTourDoneAt !== null
  );
}

export interface FirstReportTourFacts {
  workspaceKind: WorkspaceKind;
  /** The viewer created the match being shown. */
  isCreator: boolean;
  /** `matches.program_id` of the match being shown: `null` for a personal match. */
  matchProgramId: string | null;
  /** The match being shown has published statistics — a report to tour. */
  statsPublished: boolean;
  /**
   * Finished (analysed) matches the viewer has created, or `null` when the
   * count could not be read.
   */
  finishedMatchCount: number | null;
  /**
   * `users.first_report_tour_done_at` (`Viewer.firstReportTourDoneAt`): `null`
   * when never finished; `undefined` when not known, which never opens it.
   */
  doneAt: string | null | undefined;
}

/**
 * Whether the match page mounts the first-report tour: a personal match the
 * viewer filed, in their personal workspace, with a report to read — exactly
 * one finished match is what keeps players with a history from ever seeing
 * it. A match whose statistics were never published (`stats_unavailable`)
 * has no report to tour, so it is not the first one. Either fact the page
 * could not read answers "no": a tour that waits for the next report is
 * harmless, one pushed at someone who already dismissed it is not.
 */
export function firstReportTourEligible({
  workspaceKind,
  isCreator,
  matchProgramId,
  statsPublished,
  finishedMatchCount,
  doneAt,
}: FirstReportTourFacts): boolean {
  return (
    workspaceKind === "personal" &&
    isCreator &&
    matchProgramId === null &&
    statsPublished &&
    finishedMatchCount === 1 &&
    doneAt === null
  );
}
