import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { MatchAnalysis, RecoveryClass } from "@/lib/data/match-analysis";
import type { MatchLineProps } from "@/components/dashboard/matches/match-line";
import { analysisStepsView } from "@/components/dashboard/matches/match-detail/analysis-steps";
import { createLoader } from "./fixtures/vm-modules";

/**
 * `AnalysisSteps`: the match page's analysis state drawn as the upload
 * wizard's final screen — card-free column, one `<h1>`, the match line, the
 * four-step stepper. Offline: real components rendered to static markup.
 *
 * `analysis-steps-view.spec.ts` pins which steps are in which state; this
 * pins the markup those steps become, and that a failing step carries the
 * one action `RecoveryAction` would draw on its own.
 */

const COLUMN =
  "src/components/dashboard/matches/match-detail/analysis-steps-column.tsx";

const passthrough = (tag: string) =>
  function Stub(props: Record<string, unknown>) {
    const { children, ...rest } = props;
    const attrs: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(rest))
      if (typeof value !== "function" && typeof value !== "object")
        attrs[key] = value;
    return React.createElement(tag, attrs, children as React.ReactNode);
  };

const loader = createLoader({
  stubs: {
    "next/navigation": { useRouter: () => ({ refresh() {} }) },
    "next/link": { __esModule: true, default: passthrough("a") },
    // Effects never run in a static render; this only keeps the browser
    // client (and its env reads) out of the module graph.
    "@/lib/supabase/client": {
      createClient: () => {
        throw new Error("no Supabase client offline");
      },
    },
  },
});

type ColumnProps = {
  analysis: MatchAnalysis;
  matchId: string;
  match: MatchLineProps;
  snapshotAt?: number;
  canAct?: boolean;
  canDelete?: boolean;
  showSampleLink?: boolean;
  onCancel?: () => void;
  onResend?: () => void;
};
const { AnalysisSteps } = loader.load(COLUMN) as {
  AnalysisSteps: React.ComponentType<ColumnProps>;
};
const { RecoveryAction } = loader.load(
  "src/components/dashboard/matches/match-detail/recovery-action.tsx",
) as {
  RecoveryAction: React.ComponentType<{
    recovery: RecoveryClass;
    jobId: string | undefined;
    matchId: string;
    variant: "card" | "drawer";
    stalled: boolean;
  }>;
};
const { AnalysisStepsPreview } = loader.load(
  "src/app/design/analysis-steps-preview.tsx",
) as { AnalysisStepsPreview: React.ComponentType };

const NOW = Date.parse("2026-09-28T16:00:00Z");
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();
const MATCH_ID = "00000000-0000-4000-8000-000000000000";

const MATCH: MatchLineProps = {
  player: "Maya Chen",
  opponent: "Sofia Alvarez",
  won: false,
  sets: [
    { player1: 4, player2: 6 },
    { player1: 3, player2: 6 },
  ],
};

const BASE: MatchAnalysis = {
  status: "uploading",
  providerId: "splitstep",
  fileName: "IMG_4821.MOV",
  window: "1h 12m",
  jobReference: undefined,
  jobId: "00000000-0000-4000-8000-000000000001",
};

const CASES: { id: string; analysis: MatchAnalysis }[] = [
  {
    id: "uploading",
    analysis: {
      ...BASE,
      status: "uploading",
      uploadPercent: 42.6,
      startedAt: minutesAgo(12),
    },
  },
  {
    id: "processing",
    analysis: {
      ...BASE,
      status: "processing",
      progressPercent: 40,
      jobReference: "ss_7f3a92c1",
    },
  },
  {
    id: "failed retry",
    analysis: {
      ...BASE,
      status: "failed",
      recovery: "retry",
      errorCode: "INTERNAL_ERROR",
      note: "The video could not be downloaded.",
      attemptsUsed: 1,
      jobReference: "ss_7f3a92c1",
    },
  },
  {
    id: "failed upload_again",
    analysis: {
      ...BASE,
      status: "failed",
      recovery: "upload_again",
      failNote: "Failed to fetch",
      jobId: undefined,
    },
  },
  {
    id: "stalled retry",
    analysis: {
      ...BASE,
      status: "uploaded",
      updatedAt: minutesAgo(20),
      recovery: "retry",
    },
  },
];

/**
 * `null` = no snapshot: the component's own clock, which starts unset.
 * Rendered as the job's submitter (`canAct`) unless a test says otherwise.
 */
function render(analysis: MatchAnalysis, at: number | null = NOW) {
  const snapshotAt = at ?? undefined;
  return renderToStaticMarkup(
    React.createElement(AnalysisSteps, {
      analysis,
      matchId: MATCH_ID,
      match: MATCH,
      snapshotAt,
      canAct: true,
    }),
  );
}

const escape = (s: string) =>
  renderToStaticMarkup(React.createElement(React.Fragment, null, s));

const count = (html: string, needle: string) => html.split(needle).length - 1;

/** Each `<li …>…</li>` of the stepper, in order. */
function items(html: string): string[] {
  return html.match(/<li[\s>][\s\S]*?<\/li>/g) ?? [];
}

for (const { id, analysis } of CASES) {
  test(`${id}: one <h1>, four steps, the wizard's column and no card`, () => {
    const html = render(analysis);
    const view = analysisStepsView(analysis, NOW);

    expect(count(html, "<h1")).toBe(1);
    expect(html).toMatch(new RegExp(`<h1[^>]*>${escape(view.title)}</h1>`));
    // `<li ` with its space: the keep-open strip's monitor glyph is an SVG
    // with `<line>` elements, which a bare "<li" would count as steps.
    expect(count(html, "<li ")).toBe(4);

    // The wizard's column and title, class for class.
    for (const cls of [
      "max-w-[488px]",
      "px-6",
      "pt-[clamp(64px,18vh,176px)]",
      "text-[24px]",
      "font-light",
      "tracking-[-0.3px]",
    ])
      expect(html).toContain(cls);

    // The match line, 13px ink-600: "{player} vs {opponent} · Lost 4-6, 3-6".
    expect(html).toContain(
      '<p class="text-[13px] text-[var(--ink-600)]">Maya Chen vs Sofia Alvarez · Lost ',
    );

    // Nothing of the old card: no chrome, no eyebrow, no job record.
    for (const gone of [
      "--radius-card",
      "--shadow-card",
      "--border-card",
      "<h2",
      "<dl",
      "Window",
      "Job",
      "IMG_4821.MOV",
    ])
      expect(html).not.toContain(gone);
  });
}

for (const { id, analysis } of CASES.filter((c) =>
  ["failed retry", "failed upload_again", "stalled retry"].includes(c.id),
)) {
  test(`${id}: the failing step carries the headline and RecoveryAction`, () => {
    const html = render(analysis);
    const view = analysisStepsView(analysis, NOW);
    const failing = view.steps.findIndex((s) => s.state === "fail");
    const step = view.steps[failing];
    if (step?.body?.kind !== "failure") throw new Error("no failing step");

    const action = renderToStaticMarkup(
      React.createElement(RecoveryAction, {
        recovery: step.body.recovery,
        jobId: analysis.jobId,
        matchId: MATCH_ID,
        variant: "card",
        stalled: step.body.stalled,
      }),
    );
    // Every one of these classes offers something to press.
    expect(action).not.toBe("");

    const li = items(html)[failing];
    expect(li).toContain(escape(step.body.headline));
    expect(li).toContain(action);
    // …and only there.
    expect(count(html, action)).toBe(1);
    // The raw writer string is never shown.
    expect(html).not.toContain("Failed to fetch");
  });
}

test("stalled retry: before the clock's first tick, only the server's classification makes it stalled", () => {
  const stalled = CASES.find((c) => c.id === "stalled retry")!.analysis;
  // Server-classified (`recovery` set): stopped from the first render, never
  // "Sending" for ten seconds and then flipped.
  const classified = analysisStepsView(stalled, null);
  expect(classified.failure?.recovery).toBe(stalled.recovery);
  expect(render(stalled, null)).toMatch(
    new RegExp(`<h1[^>]*>${escape(classified.title)}</h1>`),
  );
  // Not yet classified: a clock that has not started claims nothing.
  const unclassified = { ...stalled, recovery: undefined };
  const html = render(unclassified, null);
  const view = analysisStepsView(unclassified, null);
  expect(view.steps.some((s) => s.state === "fail")).toBe(false);
  expect(html).toMatch(new RegExp(`<h1[^>]*>${escape(view.title)}</h1>`));
  expect(html).not.toContain("<button");
});

test("the clock is only ever set from a timer: once after mount, then on an interval", () => {
  const source = readFileSync(COLUMN, "utf8");
  expect(source).toContain("useState<number | null>(null)");
  // One read of the wall clock, inside the tick the timers share — never in
  // render. The first tick fires right after mount so timing lines show at once.
  expect(count(source, "Date.now()")).toBe(1);
  expect(source).toMatch(/const tick = \(\) => setClock\(Date\.now\(\)\)/);
  expect(source).toMatch(/setTimeout\(tick, 0\)/);
  expect(source).toMatch(/setInterval\(tick, TICK_MS\)/);
  // The live row, merged over the server's, gated on the server status.
  expect(source).toMatch(/isLiveUpdating\(serverAnalysis\.status\)/);
  expect(source).toMatch(/withLiveAnalysis\(serverAnalysis,/);
});

test("/design renders every variant through the column, with no card", () => {
  const html = renderToStaticMarkup(React.createElement(AnalysisStepsPreview));
  const variants = count(html, 'id="analysis-stepper-');
  expect(variants).toBeGreaterThanOrEqual(15);
  // One column — one <h1>, one match line — per variant.
  expect(count(html, 'aria-label="Analysis progress"')).toBe(variants);
  expect(count(html, "<h1")).toBe(variants);
  expect(count(html, "Maya Chen vs Sofia Alvarez · Won ")).toBe(variants);
  for (const gone of ["--radius-card", "--shadow-card", "--border-card", "<dl"])
    expect(html).not.toContain(gone);
});

// ── The timing line and the quiet actions (T6) ──────────────────────────────

const QUEUED: MatchAnalysis = {
  ...BASE,
  status: "queued",
  queuedAt: minutesAgo(12),
  reservedSeconds: 5340,
};
const PROCESSING: MatchAnalysis = {
  ...BASE,
  status: "processing",
  queuedAt: minutesAgo(40),
  vendorStartedAt: minutesAgo(18),
  reservedSeconds: 5340,
};
const CANCELLED: MatchAnalysis = {
  ...BASE,
  status: "cancelled",
  updatedAt: minutesAgo(4),
  reservedSeconds: 5340,
};

function renderWith(analysis: MatchAnalysis, canAct = true) {
  return renderToStaticMarkup(
    React.createElement(AnalysisSteps, {
      analysis,
      matchId: MATCH_ID,
      match: MATCH,
      snapshotAt: NOW,
      canAct,
      onCancel: () => {},
      onResend: () => {},
    }),
  );
}

const META =
  '<p class="text-[11px] leading-4 text-[var(--ink-600)] tabular-nums">';

/** The quiet action's button and the line its `aria-describedby` names. */
function quietAction(li: string, label: string) {
  const button = li.match(
    new RegExp(`<button[^>]*>${escape(label)}</button>`),
  )?.[0];
  if (!button) throw new Error(`no "${label}" action`);
  const describedBy = button.match(/aria-describedby="([^"]+)"/)?.[1];
  if (!describedBy) throw new Error("action is not described");
  const line = li.match(
    new RegExp(`<p id="${describedBy}"[^>]*>([^<]*)</p>`),
  )?.[1];
  return { button, line };
}

test("queued: the timing line 8px under the note, then the Cancel group 20px below", () => {
  const li = items(renderWith(QUEUED))[2];
  // The note and its meta, grouped at gap-2 (8px).
  expect(li).toContain(
    `<div class="flex flex-col gap-2"><p class="${"text-[12px] leading-[1.55] text-[var(--ink-600)]"}">`,
  );
  expect(li).toContain(
    `${META}Waiting 12 min · Takes about an hour once it starts</p>`,
  );

  const { button, line } = quietAction(li, "Cancel analysis");
  expect(line).toBe("1h 29m goes back to this month&#x27;s analysis time");
  // 20px below, the pair 8px apart.
  expect(li).toContain('<div class="mt-5 flex flex-col items-start gap-2">');
  // 12/500 ink-700, red on hover — a text action, no chrome.
  for (const cls of [
    'type="button"',
    "cursor-pointer",
    "text-[12px]",
    "font-medium",
    "text-[var(--ink-700)]",
    "hover:text-[var(--danger)]",
  ])
    expect(button).toContain(cls);
  for (const chrome of ["bg-", "border", "shadow", "px-", "py-", "h-8", "h-9"])
    expect(button).not.toContain(chrome);
  // The consequence line: 11px ink-600.
  expect(li).toMatch(
    /<p id="[^"]+" class="text-\[11px\] leading-4 text-\[var\(--ink-600\)\] tabular-nums">/,
  );
  expect(li).not.toContain("Send for analysis again");
});

test("processing: the started line, and no Cancel group", () => {
  const html = renderWith(PROCESSING);
  expect(html).toContain(
    `${META}Started 18 min ago · Usually done in about an hour</p>`,
  );
  expect(html).not.toContain("Cancel analysis");
  expect(html).not.toContain("<button");
});

test("cancelled: a stopped step, its timing, and the resend action in blue", () => {
  const html = renderWith(CANCELLED);
  expect(html).toMatch(/<h1[^>]*>Analysis cancelled<\/h1>/);
  const li = items(html)[2];
  // The grey stopped mark, never the Failed chip's red.
  expect(li).toContain('<span class="sr-only">Cancelled:</span>');
  expect(li).not.toContain("--danger");
  expect(li).toContain("Your video is still stored. Nothing was charged.");
  expect(li).toContain(`${META}Cancelled 4 min ago · 1h 29m returned</p>`);

  const { button, line } = quietAction(li, "Send for analysis again");
  expect(line).toBe("Uses about 1h 29m of this month&#x27;s analysis time");
  expect(button).toContain("hover:text-[var(--blue-hover)]");
  expect(html).not.toContain("Cancel analysis");
});

test("before the clock ticks, the timing line keeps only its clock-free segment", () => {
  const html = render(QUEUED, null);
  expect(html).toContain(`${META}Takes about an hour once it starts</p>`);
  expect(html).not.toContain("Waiting 12 min");
  // The Cancel group needs no clock.
  expect(html).toContain("Cancel analysis");
});

// ── Cancel and resend, wired (T7) ───────────────────────────────────────────

/** The column with the dialog swapped for a marker that prints its props. */
const wired = createLoader({
  stubs: {
    "next/navigation": { useRouter: () => ({ refresh() {} }) },
    "next/link": { __esModule: true, default: passthrough("a") },
    "@/lib/supabase/client": {
      createClient: () => {
        throw new Error("no Supabase client offline");
      },
    },
    "@/components/dashboard/matches/match-detail/cancel-analysis-dialog": {
      CancelAnalysisDialog: (props: {
        jobId: string;
        reservedSeconds: number | undefined;
        open: boolean;
      }) =>
        React.createElement("span", {
          "data-cancel-dialog": props.jobId,
          "data-open": String(props.open),
          "data-reserved": String(props.reservedSeconds),
        }),
      requestResubmit: async () => ({ ok: true }),
    },
  },
}).load(COLUMN) as { AnalysisSteps: React.ComponentType<ColumnProps> };

function renderWired(analysis: MatchAnalysis, canAct = true) {
  return renderToStaticMarkup(
    React.createElement(wired.AnalysisSteps, {
      analysis,
      matchId: MATCH_ID,
      match: MATCH,
      snapshotAt: NOW,
      canAct,
    }),
  );
}

test("queued, no caller handlers: the Cancel action, and no dialog (or router) until it is asked", () => {
  const html = renderWired(QUEUED);
  const li = items(html)[2];
  const { button } = quietAction(li, "Cancel analysis");
  expect(button).not.toContain("disabled");
  // The dialog mounts on the first "Cancel analysis" — a closed column never
  // reads the app router, so it renders offline and on /design without one.
  expect(html).not.toContain("data-cancel-dialog");
});

test("the Cancel action opens the dialog for this job; resend posts the resubmit route with no confirm", () => {
  const source = readFileSync(COLUMN, "utf8");
  // The default Cancel handler is the dialog's open state, and nothing else.
  expect(source).toContain(
    "onCancel={onCancel ?? (() => setCancelOpen(true))}",
  );
  expect(source).toMatch(
    /\{jobId && cancelOpen !== null && \(\s*<CancelAnalysisDialog\s+jobId=\{jobId\}\s+reservedSeconds=\{analysis\.reservedSeconds\}\s+open=\{cancelOpen\}\s+onOpenChange=\{setCancelOpen\}/,
  );
  // Resend: straight to the request, refreshed on success, refusal kept.
  expect(source).toMatch(
    /function ResendAction[\s\S]*?useRouter\(\)[\s\S]*?requestResubmit\(jobId\)[\s\S]*?setError\(result\.error\)[\s\S]*?router\.refresh\(\)/,
  );
  // Only the dialog and the resend action read the router, never the column.
  const column = source.slice(
    source.indexOf("export function AnalysisSteps"),
    source.indexOf("function StepBody"),
  );
  expect(column).not.toContain("useRouter");
});

test("cancelled: the resend action is live, with no dialog mounted", () => {
  const html = renderWired(CANCELLED);
  const { button } = quietAction(items(html)[2], "Send for analysis again");
  expect(button).not.toContain("disabled");
  expect(button).not.toContain("aria-busy");
  expect(html).not.toContain("data-cancel-dialog");
  expect(html).not.toContain('role="alert"');
});

test("no job id: no dialog to open", () => {
  const html = renderWired({ ...QUEUED, jobId: undefined });
  expect(html).not.toContain("data-cancel-dialog");
});

test("queued, with no app router mounted: the column still renders its Cancel action", () => {
  // No next/navigation stub: a router read anywhere in the closed column would
  // throw "expected app router to be mounted" (the uploading-parity spec's
  // failure before T7 moved it into the dialog and the resend action).
  const { AnalysisSteps } = createLoader({
    stubs: {
      "next/link": { __esModule: true, default: passthrough("a") },
      "@/lib/supabase/client": {
        createClient: () => {
          throw new Error("no Supabase client offline");
        },
      },
    },
  }).load(COLUMN) as { AnalysisSteps: React.ComponentType<ColumnProps> };
  const html = renderToStaticMarkup(
    React.createElement(AnalysisSteps, {
      analysis: QUEUED,
      matchId: MATCH_ID,
      match: MATCH,
      snapshotAt: NOW,
      canAct: true,
    }),
  );
  expect(html).toContain("Cancel analysis");
});

// ── Only the job's submitter is offered the actions ─────────────────────────
// The cancel and resubmit routes act for `created_by` alone and answer anyone
// else "Job not found", so a coach or teammate viewing the match reads the
// same steps with nothing under them.

test("another viewer: a queued job shows its note and timing, but no Cancel", () => {
  for (const html of [renderWith(QUEUED, false), renderWired(QUEUED, false)]) {
    const li = items(html)[2];
    expect(li).toContain(
      `${META}Waiting 12 min · Takes about an hour once it starts</p>`,
    );
    expect(html).not.toContain("Cancel analysis");
    expect(html).not.toContain("data-cancel-dialog");
  }
});

test("another viewer: a cancelled job offers no resend", () => {
  for (const html of [
    renderWith(CANCELLED, false),
    renderWired(CANCELLED, false),
  ]) {
    expect(html).toMatch(/<h1[^>]*>Analysis cancelled<\/h1>/);
    expect(html).not.toContain("Send for analysis again");
  }
});

test("canAct defaults to false: no caller flag, no actions", () => {
  const html = renderToStaticMarkup(
    React.createElement(AnalysisSteps, {
      analysis: QUEUED,
      matchId: MATCH_ID,
      match: MATCH,
      snapshotAt: NOW,
    }),
  );
  expect(html).not.toContain("Cancel analysis");
});

test("the match page offers the actions only to the job's creator", () => {
  const page = readFileSync(
    "src/app/dashboard/matches/(detail)/[matchId]/page.tsx",
    "utf8",
  );
  expect(page).toMatch(
    /const canAct =\s+analysis\.createdBy !== undefined &&\s+analysis\.createdBy === workspace\?\.viewer\.id;/,
  );
  expect(page).toMatch(
    /<AnalysisSteps\s+analysis=\{analysis\}\s+canAct=\{canAct\}/,
  );
  const loader = readFileSync("src/lib/data/match-analysis-server.ts", "utf8");
  expect(loader).toContain("createdBy: row.created_by ?? undefined");
});

// ── The sample-report line (first-run onboarding) ───────────────────────────
// Offered to a first-time personal player (the page's `showSampleLink`) while
// they wait on their own match (`canAct`, and the view's `waiting`). A team
// workspace, a viewer who did not file the match, or a job that stopped moving
// — paused, stalled, failed, cancelled, stats pending — reads the steps with
// no such line.

const SAMPLE_LINE = "While you wait, see a sample report";

function renderSample(
  showSampleLink: boolean | undefined,
  canAct: boolean,
  analysis: MatchAnalysis = QUEUED,
) {
  return renderToStaticMarkup(
    React.createElement(AnalysisSteps, {
      analysis,
      matchId: MATCH_ID,
      match: MATCH,
      snapshotAt: NOW,
      canAct,
      showSampleLink,
    }),
  );
}

test("personal + canAct: the sample-report line links to the tour sample", () => {
  const html = renderSample(true, true);
  expect(html).toMatch(
    /<a href="\/dashboard\/matches\/sample\?tour=1"[^>]*>While you wait, see a sample report<\/a>/,
  );
  expect(html.split(SAMPLE_LINE)).toHaveLength(2);
});

test("team (showSampleLink off), or personal without canAct: no sample-report line", () => {
  expect(renderSample(false, true)).not.toContain(SAMPLE_LINE);
  expect(renderSample(undefined, true)).not.toContain(SAMPLE_LINE);
  expect(renderSample(true, false)).not.toContain(SAMPLE_LINE);
  expect(renderSample(false, false)).not.toContain(SAMPLE_LINE);
});

test("the line shows while the job moves: uploading, in line, analysing", () => {
  const uploading = CASES.find((c) => c.id === "uploading")!.analysis;
  for (const analysis of [uploading, QUEUED, PROCESSING]) {
    expect(renderSample(true, true, analysis), analysis.status).toContain(
      SAMPLE_LINE,
    );
  }
});

test("no line once nothing is being waited on, even for a first-time player", () => {
  const byId = (id: string) => CASES.find((c) => c.id === id)!.analysis;
  const paused: MatchAnalysis = {
    ...BASE,
    status: "uploading",
    uploadPercent: 27.6,
    updatedAt: minutesAgo(30),
  };
  const processed: MatchAnalysis = { ...BASE, status: "processed" };
  for (const analysis of [
    CANCELLED,
    byId("failed retry"),
    byId("stalled retry"),
    paused,
    processed,
  ]) {
    expect(renderSample(true, true, analysis), analysis.status).not.toContain(
      SAMPLE_LINE,
    );
  }
});

test("the match page offers the line only to a personal player who has never seen a report", () => {
  const page = readFileSync(
    "src/app/dashboard/matches/(detail)/[matchId]/page.tsx",
    "utf8",
  );
  expect(page).toContain(
    'showSampleLink={workspaceKind === "personal" && neverSeenAReport}',
  );
  // The tray's own rule (`hasSeenAReport`), not a second copy of it.
  expect(page).toContain("!hasSeenAReport(workspace.viewer)");
});

// ── Delete under a failed step ──────────────────────────────────────────────
// A failed match has no report, so no ⋯ menu: the failed step carries the one
// Delete, for the match's creator alone (`DELETE /api/matches/[id]` takes a
// match from its creator only). Option A on the 2026-12-03 canvas.

function renderDelete(analysis: MatchAnalysis, canDelete: boolean) {
  return renderToStaticMarkup(
    React.createElement(AnalysisSteps, {
      analysis,
      matchId: MATCH_ID,
      match: MATCH,
      snapshotAt: NOW,
      canAct: true,
      canDelete,
    }),
  );
}

const byCase = (id: string) => {
  const found = CASES.find((c) => c.id === id);
  if (!found) throw new Error(`no case ${id}`);
  return found.analysis;
};

test("failed, for the match's creator: Delete match under the recovery, as a quiet danger action", () => {
  for (const id of ["failed retry", "failed upload_again"]) {
    const li =
      items(renderDelete(byCase(id), true)).find((item) =>
        item.includes("Delete match"),
      ) ?? "";
    const { button, line } = quietAction(li, "Delete match");
    expect(button, id).toContain("hover:text-[var(--danger)]");
    expect(line, id).toBe("Removes the match and its details for good.");
    // After RecoveryAction, never in place of it.
    expect(li.indexOf("Delete match"), id).toBeGreaterThan(
      li.indexOf("</a>") > -1 ? li.indexOf("</a>") : li.indexOf("</button>"),
    );
  }
});

test("Delete is never offered to another viewer, under a stalled step, or before a failure", () => {
  expect(renderDelete(byCase("failed upload_again"), false)).not.toContain(
    "Delete match",
  );
  for (const id of ["stalled retry", "uploading", "processing"]) {
    expect(renderDelete(byCase(id), true), id).not.toContain("Delete match");
  }
});

test("the match page offers Delete to whoever may manage the match, and the dialog mounts only once asked", () => {
  const page = readFileSync(
    "src/app/dashboard/matches/(detail)/[matchId]/page.tsx",
    "utf8",
  );
  expect(page).toContain("canDelete={canManage}");
  expect(renderDelete(byCase("failed upload_again"), true)).not.toContain(
    "Delete this match?",
  );
});

// ─── Somebody else's upload ────────────────────────────────────────────────

test("a match somebody else uploaded shows its state and offers nothing to press", () => {
  for (const { id, analysis } of CASES) {
    const html = renderToStaticMarkup(
      React.createElement(AnalysisSteps, {
        analysis: { ...analysis, note: undefined, uploadedByOther: true },
        matchId: MATCH_ID,
        match: MATCH,
        snapshotAt: NOW,
        // Even a caller that got this wrong cannot offer the action.
        canAct: true,
      }),
    );
    expect(html, id).not.toMatch(/<button|<a /);
    // The tab it is uploading from is not this reader's.
    expect(html, id).not.toContain("Keep this tab open");
    if (analysis.status === "failed" || analysis.status === "uploaded") {
      expect(html, id).toContain("Analysis stopped");
      expect(html, id).toContain("Whoever uploaded this video");
    }
  }
});
