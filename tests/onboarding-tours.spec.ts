import { expect, test } from "@playwright/test";

import {
  TOURS,
  TOUR_COLUMN,
  TOUR_TARGET_VIEW,
  TOUR_TARGETS,
  firstReportTourEligible,
  resolveSteps,
  soloDestination,
} from "@/lib/onboarding/tours";

/**
 * The first-run tours' pure rules (design §5, §7–§9): the step lists, the
 * missing-target skip, the solo onboarding destination, first-report
 * eligibility and the getting-set-up steps.
 */

test.describe("TOURS", () => {
  for (const tour of ["sample", "first-report"] as const) {
    test(`"${tour}" walks scoreboard, insight, head-to-head, shots, film`, () => {
      expect(TOURS[tour].map((step) => step.target)).toEqual([...TOUR_TARGETS]);
    });

    test(`"${tour}" switches to each body step's view; the rail's scoreboard needs none`, () => {
      const tabs = Object.fromEntries(
        TOURS[tour].map((step) => [step.target, step.tab]),
      );
      expect(tabs).toEqual({
        scoreboard: undefined,
        insight: "statistics",
        "head-to-head": "statistics",
        shots: "shots",
        film: "film",
      });
    });

    test(`"${tour}" has a title and a one-sentence body on every step`, () => {
      for (const step of TOURS[tour]) {
        expect(step.title.length).toBeGreaterThan(0);
        expect(step.body).toMatch(/^[A-Z][^.!?]*\.$/);
      }
    });
  }

  test("a step that lives in a view switches to that view; the rail's steps live in none", () => {
    // `TOUR_TARGET_VIEW` is what lets the runner tell "out of view" from
    // "never rendered": a Statistics section is only out of view while Film
    // shows, so it must name the view its step switches to.
    expect(TOUR_TARGET_VIEW).toEqual({
      scoreboard: null,
      insight: "statistics",
      "head-to-head": "statistics",
      shots: null,
      film: null,
    });
    for (const tour of ["sample", "first-report"] as const) {
      for (const step of TOURS[tour]) {
        const home = TOUR_TARGET_VIEW[step.target];
        if (home !== null) expect(step.tab).toBe(home);
      }
    }
  });

  test("each tour and hint stamps its own users column", () => {
    expect(TOUR_COLUMN).toEqual({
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
    });
  });

  test("the first-report copy speaks about the player's own match", () => {
    for (const step of TOURS["first-report"]) {
      expect(`${step.title} ${step.body}`).toMatch(/\byour\b/i);
    }
  });
});

test.describe("resolveSteps", () => {
  test("every target present keeps the whole tour in order", () => {
    expect(resolveSteps("sample", TOUR_TARGETS)).toEqual([...TOURS.sample]);
  });

  test("a dropped target is skipped and the rest keep tour order", () => {
    const steps = resolveSteps("first-report", [
      "shots",
      "scoreboard",
      "head-to-head",
      "insight",
    ]);
    expect(steps.map((step) => step.target)).toEqual([
      "scoreboard",
      "insight",
      "head-to-head",
      "shots",
    ]);
  });

  test("no target present resolves to no steps", () => {
    expect(resolveSteps("sample", [])).toEqual([]);
  });
});

test.describe("soloDestination", () => {
  test("video goes to the upload wizard", () => {
    expect(soloDestination("video")).toBe("/dashboard/matches/new");
  });

  test("SwingVision goes to the wizard with the import pre-selected", () => {
    expect(soloDestination("swing-vision")).toBe(
      "/dashboard/matches/new?source=swing-vision",
    );
  });

  test("not recording yet goes to the sample tour", () => {
    expect(soloDestination("none")).toBe("/dashboard/matches/sample?tour=1");
  });

  test("a skipped recording question goes to the sample tour", () => {
    expect(soloDestination(null)).toBe("/dashboard/matches/sample?tour=1");
  });
});

test.describe("firstReportTourEligible", () => {
  const eligible = {
    workspaceKind: "personal",
    isCreator: true,
    matchProgramId: null,
    statsPublished: true,
    finishedMatchCount: 1,
    doneAt: null,
  } as const;

  test("personal workspace, own personal match with a report, one finished match, not done: eligible", () => {
    expect(firstReportTourEligible(eligible)).toBe(true);
  });

  test("a match filed under a program is not eligible, whatever the workspace", () => {
    expect(
      firstReportTourEligible({ ...eligible, matchProgramId: "program-1" }),
    ).toBe(false);
  });

  test("a match with no published statistics has no report to tour", () => {
    // `stats_unavailable` passes the page's short-circuit but has no
    // `match_stats` rows: the tour would open over the no-statistics note.
    expect(
      firstReportTourEligible({ ...eligible, statsPublished: false }),
    ).toBe(false);
  });

  test("an unreadable count or seen-state never opens the tour", () => {
    expect(
      firstReportTourEligible({ ...eligible, finishedMatchCount: null }),
    ).toBe(false);
    expect(firstReportTourEligible({ ...eligible, doneAt: undefined })).toBe(
      false,
    );
  });

  test("a team workspace is not eligible", () => {
    expect(
      firstReportTourEligible({ ...eligible, workspaceKind: "team" }),
    ).toBe(false);
  });

  test("a viewer who did not create the match is not eligible", () => {
    expect(firstReportTourEligible({ ...eligible, isCreator: false })).toBe(
      false,
    );
  });

  test("zero or several finished matches are not eligible", () => {
    expect(
      firstReportTourEligible({ ...eligible, finishedMatchCount: 0 }),
    ).toBe(false);
    expect(
      firstReportTourEligible({ ...eligible, finishedMatchCount: 2 }),
    ).toBe(false);
  });

  test("a tour already done is not eligible", () => {
    expect(
      firstReportTourEligible({
        ...eligible,
        doneAt: "2026-10-01T12:00:00Z",
      }),
    ).toBe(false);
  });
});
