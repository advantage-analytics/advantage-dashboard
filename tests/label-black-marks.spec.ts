import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  LABEL_MARK_META,
  type LabelMark,
  type LabelMarkCode,
  type LabelMarkParams,
  type LabelMarks,
} from "@/lib/services/labels/marks";
import {
  drawsGhosts,
  pointEndedEarly,
  reviewFlag,
} from "@/lib/services/labels/marks-state";
import { reviewStep } from "@/lib/services/labels/review-step";
import {
  runReviewAnswer,
  type ReviewWriteHandlers,
} from "@/components/admin/labels/review-answer";
import type { LabelPoint } from "@/lib/services/labels/session";
import {
  FIXTURE_POINT_IDS,
  ROW_OPERATIONS,
  editContext,
  labelPoint,
  labelSessionFixture,
  labelShot,
} from "./fixtures/label-session";
import { tag } from "./fixtures/html-probe";
import { createLoader } from "./fixtures/vm-modules";

/** What the rail's rows DRAW of the marks: one chip for the point's flag, the open point's current review item (asked in the court panel), nothing for hidden. */

const ROW = "src/components/admin/labels/label-black-point-row.tsx";
const WELL = "src/components/admin/labels/label-black-shot-row.tsx";
const MARK = "src/components/admin/labels/label-black-mark.tsx";
const FORMAT = "src/components/admin/labels/label-black-format.ts";

/** The fixture session's two players, as the console's `sideNames` has them. */
const NAMES = { p1: "Lee", p2: "Vargas" };

type RowProps = {
  point: LabelPoint;
  open: boolean;
  playing: boolean;
  score: string | null;
  edit: Record<string, unknown>;
  marks?: LabelMarks | null;
};
type WellProps = {
  point: LabelPoint;
  edit: Record<string, unknown>;
  marks?: LabelMarks | null;
};

function mark<C extends LabelMarkCode>(
  code: C,
  params: LabelMarkParams[C],
): LabelMark {
  const meta = LABEL_MARK_META[code];
  return { code, tier: meta.tier, scope: meta.scope, params } as LabelMark;
}

const DISPUTED = mark("winner_disputed", {
  scoreWinner: "p2",
  lastStrokeWinner: "p1",
});
const DISPUTED_HOVER =
  "The score says Vargas won, but the last shot says Lee. The ending is wrong more often than the winner.";

/**
 * The fixture's second point — Lee's ace, one kept serve — as it was seeded:
 * unchanged and not yet checked, with the ace's bounce placed so the line
 * does not ask for it. Each test changes what it is about.
 */
function fixturePoint(fields: Partial<LabelPoint> = {}): LabelPoint {
  const seeded = labelSessionFixture().points.find(
    (p) => p.id === FIXTURE_POINT_IDS.P2,
  )!;
  return {
    ...seeded,
    checkedAt: null,
    note: null,
    shots: seeded.shots.map((s) => ({
      ...s,
      // Placed, so no fixture carries "Shot placement" unless a test asks.
      contactX: s.contactX ?? -0.5,
      contactY: s.contactY ?? 1,
      landingX: 0.6,
      landingY: 17.79,
    })),
    ...fields,
  };
}

function marksOf(
  point: LabelPoint,
  pointMarks: LabelMark[],
  shots: Record<string, LabelMark[]> = {},
  suggestions: LabelMarks["suggestions"] = [],
): LabelMarks {
  return {
    points: { [point.id]: pointMarks },
    shots,
    suggestions,
    serveSides: {},
  };
}

function renderRow(point: LabelPoint, marks: LabelMarks | null): string {
  const { BlackPointRow } = createLoader().load(ROW) as {
    BlackPointRow: React.ComponentType<RowProps>;
  };
  return renderToStaticMarkup(
    React.createElement(BlackPointRow, {
      point,
      open: false,
      playing: false,
      score: "15–0",
      edit: editContext(),
      marks,
    }),
  );
}

function renderWell(
  point: LabelPoint,
  marks: LabelMarks | null,
  edit: Record<string, unknown> = {},
): string {
  const { BlackShotsWell } = createLoader().load(WELL) as {
    BlackShotsWell: React.ComponentType<WellProps>;
  };
  return renderToStaticMarkup(
    React.createElement(BlackShotsWell, {
      point,
      edit: { ...editContext(), ...edit },
      marks,
    }),
  );
}

/** The row's tail slot: everything between the two lines and the score. */
function tail(html: string): string {
  const from = html.indexOf("data-row-tail");
  const to = html.indexOf("data-point-score");
  expect(from, "data-row-tail").toBeGreaterThan(-1);
  expect(to).toBeGreaterThan(from);
  return html.slice(from, to);
}

interface Chip {
  state: string;
  /** The accessible name — the hover line. */
  label: string;
  /** The words drawn, or null for the icon-only form. */
  text: string | null;
  /** The opening tag, for its classes. */
  tag: string;
  /** Where the chip starts in the markup it was read from. */
  at: number;
}

const unescape = (s: string) =>
  s
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&");

/** Every chip in a stretch of markup, in order. */
function chips(html: string): Chip[] {
  const starts = [...html.matchAll(/<span[^>]*data-mark-chip=""[^>]*>/g)];
  return starts.map((match, i) => {
    const tag = match[0];
    const at = match.index;
    const body = html.slice(
      at + tag.length,
      i + 1 < starts.length ? starts[i + 1].index : html.length,
    );
    const attr = (name: string) =>
      unescape(new RegExp(`${name}="([^"]*)"`).exec(tag)?.[1] ?? "");
    return {
      state: attr("data-mark-state"),
      label: attr("aria-label"),
      text: /data-mark-text=""[^>]*>([^<]*)</.exec(body)?.[1] ?? null,
      tag,
      at,
    };
  });
}

const pencils = (html: string) => html.match(/data-pencil=""/g)?.length ?? 0;

/**
 * The open point's review step as the court panel asks it (review-step.ts
 * `reviewStep`): its item, question, explanation and answers — data, which
 * the panel draws only with a console that can write.
 */
function review(point: LabelPoint, marks: LabelMarks) {
  const step = reviewStep(point, marks, [point], NAMES, drawsGhosts(marks));
  return step
    ? {
        id: step.item.id,
        tone: step.item.tone,
        question: step.question,
        explanation: step.explanation,
        answers: step.answers,
      }
    : null;
}

/** A review's answers' words, in order. */
const answers = (r: ReturnType<typeof review>) =>
  r?.answers.map((a) => a.label);

/** Handlers that record each write the console would make, by name. */
function recorder(calls: unknown[][]): ReviewWriteHandlers {
  const record =
    (name: string) =>
    (...args: unknown[]) =>
      calls.push([name, ...args]);
  return {
    patchShot: record("shot"),
    patchPoint: record("point"),
    splitPoint: record("split"),
    removeShotsAfter: record("remove"),
    dismissSuggestion: record("dismiss"),
    setChecked: record("checked"),
    addShot: record("add"),
  };
}

/** One mark of every code, on the fixture's point and its one stroke. */
const EVERY_HIDDEN: LabelMark[] = [
  mark("phantom_strokes_dropped", { eventIds: [41], hitter: "p2" }),
  mark("score_frozen", {}),
  mark("serve_fault", {}),
];
const HIDDEN_ON_SHOT: LabelMark[] = [
  mark("out_ball_rally_continued", { nextHitter: "p2" }),
  mark("geometry_discarded", {}),
];
// The one vendor-ball hint left visible since 2026-11-05 ("Winner or error?"
// and "Net or out?" hidden, "Ending unknown" counted; marks.ts).
const EVERY_HINT: LabelMark[] = [mark("ending_suspect_line", {})];
const CLOSE_LINE = mark("ending_suspect_line", {});

test.describe("the chip on the point row", () => {
  test("open: its words, and the hover with the fixture's names", () => {
    const point = fixturePoint();
    const html = renderRow(point, marksOf(point, [DISPUTED]));
    const [chip, ...rest] = chips(tail(html));
    expect(rest).toHaveLength(0);
    expect(chip.state).toBe("open");
    // The chip asks the item the mark sits under, not the mark's own label.
    expect(chip.text).toBe("How did the last ball end?");
    // The accessible name is the tooltip's two lines as one.
    expect(chip.label).toBe(`How did the last ball end? ${DISPUTED_HOVER}`);
    expect(chip.tag).toContain('role="img"');
    // Untouched and unchecked: no pencil.
    expect(pencils(html)).toBe(0);
    // The chips sit only in the tail.
    expect(chips(html)).toHaveLength(1);
  });

  test("settled by a change: no words, and one pencil", () => {
    const point = fixturePoint({ status: "edited" });
    const html = renderRow(point, marksOf(point, [DISPUTED]));
    const [chip, ...rest] = chips(tail(html));
    expect(rest).toHaveLength(0);
    expect(chip.state).toBe("settled");
    expect(chip.text).toBeNull();
    const { pointSentence } = createLoader().load(FORMAT) as {
      pointSentence: (point: LabelPoint, names: typeof NAMES) => string;
    };
    expect(chip.label).toBe(
      `Check the ending · settled. You changed the ending to ${pointSentence(point, NAMES)}.`,
    );
    // The roll-up's pencil and the row's own are ONE pencil, after the chip.
    expect(pencils(html)).toBe(1);
    const t = tail(html);
    expect(t.indexOf('data-pencil=""')).toBeGreaterThan(chip.at);
  });

  test("three open marks on one question are one chip with that question", () => {
    const point = fixturePoint();
    const html = renderRow(
      point,
      marksOf(point, [
        DISPUTED,
        mark("last_call_overruled", { vendorCall: "out", eventId: 201 }),
        mark("last_shot_unresolved", {}),
      ]),
    );
    const all = chips(tail(html));
    expect(all).toHaveLength(1);
    expect(all[0].state).toBe("open");
    // Item 4, asked as the vendor called the last ball.
    expect(all[0].text).toBe("Was the last ball out?");
    // One item: the chip counts items, not marks.
    expect(all[0].tag).toContain('data-mark-count="1"');
    // The hover is the question over every open mark's evidence.
    expect(all[0].label.startsWith("Was the last ball out? ")).toBe(true);
    expect(all[0].label).toContain(DISPUTED_HOVER);
  });

  test("two open amber items are one chip: the first asked, the others in its hover", () => {
    const point = fixturePoint();
    const html = renderRow(
      point,
      marksOf(point, [DISPUTED, mark("pick_winner", {})]),
    );
    const all = chips(tail(html));
    expect(all).toHaveLength(1);
    expect(all[0].state).toBe("open");
    expect(all[0].text).toBe("How did the last ball end?");
    expect(all[0].tag).toContain('data-mark-count="2"');
    expect(all[0].tag).toContain("rail-amber");
    expect(all[0].label).toBe("How did the last ball end? Also: Who won?");
  });
});

test.describe("a closed row draws only what can change the score", () => {
  test("hints are the flag's too: a grey chip unless demoted, and one question beside a counted mark", () => {
    const point = fixturePoint();
    const shot = point.shots[0];
    // "No landing on the last shot" alone: a grey, filled chip asking item 4.
    const landing = mark("last_landing_missing", {});
    const greyOnly = renderRow(point, marksOf(point, [landing]));
    const [grey, ...others] = chips(greyOnly);
    expect(others).toHaveLength(0);
    expect(grey.state).toBe("open");
    expect(grey.text).toBe("How did the last ball end?");
    expect(grey.tag).toContain('data-mark-tone="data"');
    expect(grey.tag).toContain("bg-white/[0.10]");
    expect(grey.tag).not.toContain("rail-amber");
    expect(greyOnly).not.toContain("data-point-hint");
    // "Close to the line" alone is a demoted flag: no chip on the closed row,
    // while the open point still asks it.
    const netOnly = marksOf(point, [CLOSE_LINE]);
    expect(renderRow(point, netOnly)).not.toContain("data-mark-chip");
    // The open point still asks it: the court panel's item 4.
    const asked = review(point, netOnly)!;
    expect(asked.id).toBe(4);
    expect(asked.question).toBe("How did the last ball end?");

    // Beside a counted mark on the same item, the hints are that one question.
    const withCount = renderRow(
      point,
      marksOf(point, [DISPUTED, ...EVERY_HINT]),
    );
    const [chip, ...rest] = chips(withCount);
    expect(rest).toHaveLength(0);
    expect(chip.text).toBe("How did the last ball end?");
    expect(chip.tag).toContain('data-mark-count="1"');
    expect(
      chip.label.startsWith(`How did the last ball end? ${DISPUTED_HOVER}`),
    ).toBe(true);
    expect(withCount).not.toContain("data-point-hint");
  });

  test("once checked, the quiet outline is only for a counted mark", () => {
    const point = fixturePoint();
    const shot = point.shots[0];
    const checked = { ...point, checkedAt: "2026-10-12T00:00:00Z" };
    // A hint alone, answered: no chip at all.
    expect(
      renderRow(checked, marksOf(checked, [mark("last_landing_missing", {})])),
    ).not.toContain("data-mark-chip");
    // A flag that would be demoted: none either.
    expect(renderRow(checked, marksOf(checked, [CLOSE_LINE]))).not.toContain(
      "data-mark-chip",
    );
    // A counted mark settled by a change keeps the quiet outline, no words.
    const settled = { ...checked, status: "edited" as const };
    const [quiet, ...rest] = chips(
      renderRow(settled, marksOf(settled, [DISPUTED])),
    );
    expect(rest).toHaveLength(0);
    expect(quiet.state).toBe("checked");
    expect(quiet.text).toBeNull();
  });

  test("a winner the strokes contradict keeps an amber chip once checked", () => {
    // The ace is the server's; the point says the receiver won it.
    const point = fixturePoint({
      winner: "p2",
      checkedAt: "2026-10-12T00:00:00Z",
    });
    const [chip, ...rest] = chips(renderRow(point, marksOf(point, [])));
    expect(rest).toHaveLength(0);
    expect(chip.state).toBe("open");
    expect(chip.tag).toContain('data-mark-tone="score"');
    expect(chip.tag).toContain("rail-amber");
  });

  test("an ending the strokes agree with but the winner cannot have keeps a grey chip once checked", () => {
    // The ace is the server's, the strokes say so, and the point's server is
    // the other player: "Different ending?" has nothing to say.
    const point = fixturePoint({
      winner: "p1",
      ending: "ace",
      endedBy: "p1",
      server: "p2",
      checkedAt: "2026-10-12T00:00:00Z",
    });
    const [chip, ...rest] = chips(renderRow(point, marksOf(point, [])));
    expect(rest).toHaveLength(0);
    expect(chip.state).toBe("open");
    expect(chip.tag).toContain('data-mark-tone="data"');
    expect(chip.tag).not.toContain("rail-amber");
  });

  test("a hidden mark is drawn nowhere: not on the row, not in the well, not on a stroke", () => {
    const point = fixturePoint();
    const shot = point.shots[0];
    const marks = marksOf(point, EVERY_HIDDEN, { [shot.id]: HIDDEN_ON_SHOT });
    const none = marksOf(point, []);
    expect(renderRow(point, marks)).toBe(renderRow(point, none));
    expect(renderWell(point, marks)).toBe(renderWell(point, none));
    for (const html of [renderRow(point, marks), renderWell(point, marks)]) {
      expect(html).not.toContain("data-mark-chip");
      expect(html).not.toContain("data-point-hint");
      for (const words of [
        "shot removed",
        "Score not read",
        "Serve fault?",
        "Out call ignored",
        "No position",
      ]) {
        expect(html, words).not.toContain(words);
      }
    }
    expect(review(point, marks)).toBeNull();
  });
});

test.describe("the open point's current review item", () => {
  test("is asked in the court panel, not the well: its question, evidence and answers — and no chip", () => {
    const point = fixturePoint();
    const shot = point.shots[0];
    const marks = marksOf(
      point,
      [mark("ending_suspect_line", {}), mark("serve_fault", {})], // serve_fault is hidden
    );
    const html = renderWell(point, marks);
    expect(html).not.toContain("data-point-hints");
    expect(html).not.toContain("data-review");
    expect(html).not.toContain("Review · in this order");
    expect(chips(html)).toHaveLength(0);
    const item = review(point, marks)!;
    expect([item.id, item.question]).toEqual([4, "How did the last ball end?"]);
    // The last ball's endings by its hitter, the item's Dismiss (both are
    // hints with a key), then the check tick.
    expect(item.answers.map((a) => [a.kind, a.label])).toEqual([
      ["suggested", "Ace by Lee"],
      ["plain", "Out by Lee"],
      ["plain", "Net by Lee"],
      ["dismiss", "Dismiss"],
      ["plain", "Looks right"],
    ]);
  });

  test("Dismiss stores every member's key, one call a key; Looks right is the check tick's write", async () => {
    const point = fixturePoint();
    const shot = point.shots[0];
    const marks = marksOf(point, [DISPUTED, mark("ending_suspect_line", {})]);
    const item = review(point, marks)!;
    const calls: unknown[][] = [];
    const dismiss = item.answers.find((a) => a.kind === "dismiss")!;
    expect(dismiss.label).toBe("Dismiss");
    await runReviewAnswer(dismiss, point.id, recorder(calls));
    expect(calls).toEqual([
      ["dismiss", point.id, "hint:winner_disputed"],
      ["dismiss", point.id, "hint:ending_suspect_line"],
    ]);

    calls.length = 0;
    const looksRight = item.answers.find((a) => a.id === "looks-right")!;
    expect(looksRight.label).toBe("Looks right");
    await runReviewAnswer(looksRight, point.id, recorder(calls));
    expect(calls).toEqual([["checked", point.id, true]]);
    // A checked point is not offered it.
    const checked = { ...point, checkedAt: "2026-10-12T00:00:00Z" };
    expect(
      review(checked, marks)?.answers.some((a) => a.id === "looks-right") ??
        false,
    ).toBe(false);
  });
});

test.describe("a stroke row's tail", () => {
  test("holds the pencil alone: no chip on a stroke", () => {
    const point = fixturePoint();
    const shot = point.shots[0];
    const edited: LabelPoint = {
      ...point,
      shots: [{ ...shot, status: "edited" }],
    };
    const html = renderWell(
      edited,
      marksOf(edited, [], { [shot.id]: HIDDEN_ON_SHOT }),
      { selectedShotId: shot.id },
    );
    // The cell holds the pencil — and no chip, whatever the marks say of
    // the stroke.
    const resultAt = html.indexOf("data-result-menu");
    const nextRow = html.indexOf("data-row=", resultAt);
    const cell = html.slice(resultAt, nextRow === -1 ? undefined : nextRow);
    expect(cell).toContain("data-shot-marks");
    expect(chips(html)).toHaveLength(0);
    expect(pencils(cell)).toBe(1);
    // An untouched stroke has no slot at all.
    expect(renderWell(point, marksOf(point, []))).not.toContain(
      "data-shot-marks",
    );
  });
});

test.describe("a session with no marks", () => {
  test("the same rows carry nothing: no chip, no review item, and the pencil as before", () => {
    const point = fixturePoint();
    const shot = point.shots[0];
    const marks = marksOf(point, [DISPUTED, mark("serve_fault", {})]);
    expect(renderRow(point, marks)).toContain("data-mark-chip");
    expect(review(point, marks)).not.toBeNull();

    const without = renderRow(point, null);
    expect(without).not.toContain("data-mark-chip");
    expect(without).not.toContain("data-mark-state");
    expect(without).not.toContain(DISPUTED_HOVER);
    expect(pencils(without)).toBe(0);
    // An empty marks object is the same row.
    expect(
      renderRow(point, {
        points: {},
        shots: {},
        suggestions: [],
        serveSides: {},
      }),
    ).toBe(without);

    const well = renderWell(point, null);
    expect(well).not.toContain("data-mark-chip");
    expect(well).not.toContain("data-point-hint");

    // The fixture's edited first point: its one pencil, marks or none.
    const first = labelSessionFixture().points.find(
      (p) => p.id === FIXTURE_POINT_IDS.P1,
    )!;
    expect(pencils(tail(renderRow(first, null)))).toBe(1);
    expect(pencils(tail(renderRow(first, marksOf(first, [DISPUTED]))))).toBe(1);
  });
});

test.describe("the hints read off the rows, with their answers", () => {
  type Hint = {
    code: string;
    label: string;
    detail: string;
    actions: { label: string; run: () => void }[];
    dismissKey?: string;
    afterShotId?: string;
  };
  type Hints = (
    point: LabelPoint,
    marks: LabelMarks | null,
    names: typeof NAMES,
    edit?: Record<string, unknown>,
  ) => Hint[];

  /** The ace, stored as Vargas's winner: the rows say otherwise. */
  const stale = () => fixturePoint({ ending: "winner", endedBy: "p2" });

  /** Lee's faulted serve, then a serve typed as a first that went in. */
  const retyped = () => {
    const point = fixturePoint();
    const [ace] = point.shots;
    return {
      ...point,
      shots: [
        { ...ace, id: "s-fault", eventId: 200, result: "net" as const },
        { ...ace, id: "s-second", eventId: 201 },
      ],
    };
  };

  test("the ending the strokes add up to is item 4's answer; a stroke's hint keeps its row under the stroke, and the panel asks its item", () => {
    const html = renderWell(stale(), marksOf(stale(), []));
    // A row under the last ball with its one answer (so Y can take it), and
    // never an item of its own.
    expect(html).toContain('data-point-hint="ending_stale"');
    expect(chips(html)).toHaveLength(0);
    const item = review(stale(), marksOf(stale(), []))!;
    expect(item.id).toBe(4);
    expect(answers(item)).toEqual([
      "Ace by Lee",
      "Out by Lee",
      "Net by Lee",
      "Dismiss",
      "Looks right",
    ]);

    // "Second serve?" names its stroke: the row sits right under that serve,
    // with its answer; the panel asks item 3 with the same answer.
    const serves = renderWell(retyped(), marksOf(retyped(), []));
    expect(tag(serves, 'data-point-hint="second_serve_as_first"')).toContain(
      'data-row="suggested-end"',
    );
    expect(
      serves.indexOf('data-point-hint="second_serve_as_first"'),
    ).toBeGreaterThan(serves.indexOf('data-shot-id="s-second"'));
    expect(serves).toMatch(
      /<button[^>]*data-point-hint-action="second_serve_as_first"[^>]*>[^<]*Make it a second serve/,
    );
    const asked = review(retyped(), marksOf(retyped(), []))!;
    expect([asked.id, asked.question]).toEqual([3, "Are the serves right?"]);
    expect(answers(asked)).toEqual([
      "Make it a second serve",
      "Dismiss",
      "Looks right",
    ]);
  });

  test("with no landing on the last ball, its evidence is the vendor's call alone", () => {
    const placed = stale();
    const point = {
      ...placed,
      shots: placed.shots.map((s) => ({
        ...s,
        landingX: null,
        landingY: null,
      })),
    };
    const [ace] = point.shots;
    const marks = marksOf(point, [
      mark("last_call_overruled", { vendorCall: "out", eventId: ace.eventId! }),
    ]);
    expect(review(point, marks)?.id).toBe(4);
    // The row's chip says it, a line each.
    const [chip] = chips(renderRow(point, marks));
    const lines = [chip.label];
    expect(lines.join(" ")).toContain(
      "The last ball was called out, and its landing isn’t placed.",
    );
    expect(lines.join(" ")).toContain(
      "Place the last bounce to settle Out, Net or In.",
    );
    expect(lines.some((line) => line.includes("by its landing"))).toBe(false);
  });

  test("item 4 asked as the vendor called the last ball: one answer row, its ending's answer in it", async () => {
    const point = stale();
    const [ace] = point.shots;
    const call = mark("last_call_overruled", {
      vendorCall: "out",
      eventId: ace.eventId!,
    });
    const marks = marksOf(point, [call, mark("ending_suspect_line", {})]);
    const html = renderWell(point, marks, { onSelectShot: () => {} });
    // Asked under the last ball too, with its one-click answer, so a point
    // the labeller opened themself (no flag jump, no court-panel step) has it.
    expect(html).toContain('data-point-hint="last_call_overruled"');
    expect(html).toContain("Yes, make it out");
    // With its contact placed, the step asks how the last ball ended.
    const placed = {
      ...point,
      shots: point.shots.map((s) => ({ ...s, contactX: -1, contactY: -0.4 })),
    };
    const item = review(placed, marksOf(placed, [call]))!;
    expect(item.id).toBe(4);
    expect(item.question).toBe("How did the last ball end?");
    expect(item.answers.map((a) => [a.kind, a.label])).toEqual([
      ["plain", "Ace by Lee"],
      ["suggested", "Out by Lee"],
      ["plain", "Net by Lee"],
      ["dismiss", "Dismiss"],
      ["plain", "Looks right"],
    ]);
    // The vendor's call is the suggested answer, written through the
    // console's own shot write.
    const out = item.answers.find((a) => a.kind === "suggested")!;
    const calls: unknown[][] = [];
    await runReviewAnswer(out, placed.id, recorder(calls));
    // A lone serve out settles no ending by itself: the shot write alone.
    expect(calls).toEqual([
      ["shot", ace.id, { result: "out", result_called: true }],
    ]);
  });

  test("the answers are the point patch and the shot patch, through the console's two writes", () => {
    const { pointHints } = createLoader().load(MARK) as { pointHints: Hints };
    const patched: unknown[][] = [];
    const edit = {
      onPatchPoint: (...args: unknown[]) => patched.push(["point", ...args]),
      onPatchShot: (...args: unknown[]) => patched.push(["shot", ...args]),
    };
    const point = stale();
    const [ending] = pointHints(point, marksOf(point, []), NAMES, edit);
    expect(ending.actions.map((a) => a.label)).toEqual(["Make it an ace"]);
    ending.actions[0].run();
    // The rows settle the winner too — Lee's ace — so the patch carries it.
    expect(patched).toEqual([
      ["point", point.id, { ending: "ace", ended_by: "p1", winner: "p1" }],
    ]);

    patched.length = 0;
    const [second] = pointHints(retyped(), marksOf(retyped(), []), NAMES, edit);
    second.actions[0].run();
    expect(patched).toEqual([["shot", "s-second", { stroke: "second_serve" }]]);

    // A last stroke with no result settles no winner: none in the patch.
    patched.length = 0;
    const open = {
      ...point,
      shots: [
        ...point.shots,
        {
          ...point.shots[0],
          id: "s-open",
          eventId: 202,
          hitter: "p2" as const,
          stroke: "backhand" as const,
          result: null,
        },
      ],
      winner: "p1" as const,
    };
    const [hint] = pointHints(open, marksOf(open, []), NAMES, edit);
    hint.actions[0].run();
    expect(patched).toEqual([
      ["point", point.id, { ending: "error", ended_by: "p2" }],
    ]);
  });

  test("“Volley?” sits under its groundstroke, grey, and makes it a volley in one write", () => {
    const { pointHints } = createLoader().load(MARK) as { pointHints: Hints };
    const patched: unknown[][] = [];
    const edit = {
      onPatchShot: (...args: unknown[]) => patched.push(["shot", ...args]),
    };
    const base = fixturePoint();
    const [serve] = base.shots;
    const vendor = (
      id: string,
      eventId: number,
      hitter: "p1" | "p2",
      stroke: "forehand" | "backhand",
      contactY: number,
      videoTime: number,
    ) => {
      const row = {
        ...serve,
        id,
        eventId,
        hitter,
        stroke,
        result: "in" as const,
        contactY,
        videoTime,
      };
      return {
        ...row,
        seed: {
          hitter,
          stroke,
          result: "in" as const,
          spin: row.spin,
          contact_x: row.contactX,
          contact_y: contactY,
          landing_x: row.landingX,
          landing_y: row.landingY,
          video_time: videoTime,
        },
      };
    };
    const point = {
      ...base,
      ending: null,
      endedBy: null,
      winner: null,
      shots: [
        serve,
        vendor("s-ret", 301, "p2", "backhand", 23, (serve.videoTime ?? 0) + 1),
        vendor("s-net", 302, "p1", "backhand", 8, (serve.videoTime ?? 0) + 2),
      ],
    };
    const hints = pointHints(point, marksOf(point, []), NAMES, edit);
    const volley = hints.find((h) => h.code === "groundstroke_at_net")!;
    expect(volley.label).toBe("Volley?");
    expect(volley.afterShotId).toBe("s-net");
    expect(volley.dismissKey).toBe("volley:s-net");
    // Each side named, in one order, with its own key; Y takes the read side.
    expect(volley.actions.map((a) => a.label)).toEqual([
      "Forehand volley",
      "Backhand volley",
    ]);
    const { firstHintAction, volleyKeyAction } = createLoader().load(MARK) as {
      firstHintAction: (h: unknown) => { label: string } | null;
      volleyKeyAction: (
        h: unknown,
        key: string,
        picked: string | null,
      ) => { label: string } | null;
    };
    expect(firstHintAction(volley)?.label).toBe("Backhand volley");
    expect(volleyKeyAction(volley, "f", null)?.label).toBe("Forehand volley");
    expect(volleyKeyAction(volley, "f", "s-ret")).toBeNull();
    volley.actions[1].run();
    expect(patched).toEqual([["shot", "s-net", { stroke: "backhand_volley" }]]);
    // With the console's operations, the answer is stored too: turning it
    // back into a groundstroke after the clip does not ask again.
    patched.length = 0;
    const [withOps] = pointHints(point, marksOf(point, []), NAMES, {
      ...edit,
      operations: {
        onDismissSuggestion: (...args: unknown[]) =>
          patched.push(["dismiss", ...args]),
      },
    } as never).filter((h) => h.code === "groundstroke_at_net");
    withOps.actions[1].run();
    expect(patched).toEqual([
      ["dismiss", point.id, "volley:s-net"],
      ["shot", "s-net", { stroke: "backhand_volley" }],
    ]);
    // The amber question under the same stroke first, then this one.
    const settled = {
      ...point,
      dismissed: hints
        .filter((h) => h !== volley && h.dismissKey)
        .map((h) => h.dismissKey!),
    };
    const html = renderWell(settled, marksOf(settled, []));
    expect(html).toContain('data-point-hint="groundstroke_at_net"');
    expect(html.match(/data-point-hint="/g)).toHaveLength(1);
  });

  test("Was the last ball in? answers with the vendor's call, until the result is changed", () => {
    const { pointHints } = createLoader().load(MARK) as { pointHints: Hints };
    const patched: unknown[][] = [];
    const edit = {
      onPatchShot: (...args: unknown[]) => patched.push(["shot", ...args]),
    };
    const point = fixturePoint();
    const [ace] = point.shots;
    const call = mark("last_call_overruled", {
      vendorCall: "out",
      eventId: ace.eventId!,
    });
    const [hint] = pointHints(point, marksOf(point, [call]), NAMES, edit);
    expect([hint.code, hint.label]).toEqual([
      "last_call_overruled",
      "Was the last ball out?",
    ]);
    expect(hint.actions.map((a) => a.label)).toEqual(["Yes, make it out"]);
    // A question the labeller can answer "no" to, like the rest.
    expect(hint.dismissKey).toBe("hint:last_call_overruled");
    expect(
      pointHints(
        { ...point, dismissed: ["hint:last_call_overruled"] },
        marksOf(point, [call]),
        NAMES,
        edit,
      ).map((h) => h.code),
    ).not.toContain("last_call_overruled");
    hint.actions[0].run();
    expect(patched).toEqual([
      ["shot", ace.id, { result: "out", result_called: true }],
    ]);

    // A net call reads as one.
    const net = mark("last_call_overruled", {
      vendorCall: "net",
      eventId: ace.eventId!,
    });
    const [netHint] = pointHints(point, marksOf(point, [net]), NAMES, edit);
    expect(netHint.actions.map((a) => a.label)).toEqual(["Yes, make it a net"]);
    expect(netHint.label).toBe("Was the last ball in the net?");

    // Once the labeller changed the result, the chip is settled: no answer.
    const answered = {
      ...point,
      shots: [{ ...ace, result: "out" as const }],
    };
    expect(
      pointHints(answered, marksOf(answered, [call]), NAMES, edit).map(
        (h) => h.code,
      ),
    ).not.toContain("last_call_overruled");

    // Another stroke is now last — the called one deleted, or a stroke after
    // it: nothing is offered, so the call is never written to the wrong ball.
    const after = {
      ...point,
      shots: [ace, { ...ace, id: "s-after", eventId: (ace.eventId ?? 0) + 1 }],
    };
    expect(
      pointHints(after, marksOf(after, [call]), NAMES, edit).map((h) => h.code),
    ).not.toContain("last_call_overruled");
    const deleted = {
      ...point,
      shots: [
        { ...ace, status: "deleted" as const },
        { ...ace, id: "s-before", eventId: (ace.eventId ?? 0) - 1 },
      ],
    };
    expect(
      pointHints(deleted, marksOf(deleted, [call]), NAMES, edit).map(
        (h) => h.code,
      ),
    ).not.toContain("last_call_overruled");
    // A phantom swing after it, with no result, does not hide the answer.
    const phantom = {
      ...point,
      shots: [
        ace,
        {
          ...ace,
          id: "s-phantom",
          eventId: (ace.eventId ?? 0) + 1,
          result: null,
        },
      ],
    };
    expect(
      pointHints(phantom, marksOf(phantom, [call]), NAMES, edit).map(
        (h) => h.code,
      ),
    ).toContain("last_call_overruled");

    // "Net or out?" on that last ball, were it a hint (hidden since
    // 2026-11-05), is one question too many beside it — and comes back once
    // the answer is given.
    const netOrOut = {
      ...mark("net_hit_contradicts_height", {}),
      tier: "hint",
    } as LabelMark;
    const both = (p: LabelPoint) =>
      pointHints(p, marksOf(p, [call], { [ace.id]: [netOrOut] }), NAMES, edit)
        .map((h) => h.code)
        .filter((c) =>
          ["last_call_overruled", "net_hit_contradicts_height"].includes(c),
        );
    expect(both(point)).toEqual(["last_call_overruled"]);
    expect(both(answered)).toEqual(["net_hit_contradicts_height"]);
  });

  /** Lee's serve in, Vargas's return long, then two swings at the dead ball. */
  const endedEarly = () => {
    const point = fixturePoint();
    const [ace] = point.shots;
    return {
      ...point,
      shots: [
        { ...ace, videoTime: 1 },
        {
          ...ace,
          id: "s-long",
          eventId: 202,
          hitter: "p2" as const,
          stroke: "backhand" as const,
          result: "out" as const,
          landingY: 25,
          videoTime: 2,
        },
        {
          ...ace,
          id: "s-dead-1",
          eventId: 203,
          hitter: "p2" as const,
          stroke: "forehand" as const,
          result: null,
          landingX: null,
          landingY: null,
          videoTime: 3,
        },
      ],
      winner: "p1" as const,
      ending: "error" as const,
      endedBy: "p2" as const,
    };
  };

  /** Lee's serve in, then another serve of his: a let played on. */
  const letPlayed = () => {
    const point = fixturePoint();
    const [ace] = point.shots;
    return {
      ...point,
      shots: [
        { ...ace, videoTime: 1 },
        { ...ace, id: "s-again", eventId: 202, videoTime: 2 },
      ],
    };
  };

  test("“Point ended here” is a suggestion row under the stroke that ended the point; the panel asks its item first", () => {
    const point = endedEarly();
    const html = renderWell(point, marksOf(point, []));
    const at = (needle: string) => {
      const i = html.indexOf(needle);
      expect(i, needle).toBeGreaterThan(-1);
      return i;
    };
    const ended = at('data-point-hint="shot_after_point_end"');
    expect(ended).toBeGreaterThan(at('data-shot-id="s-long"'));
    expect(ended).toBeLessThan(at('data-shot-id="s-dead-1"'));
    // The panel asks the same thing, item 2: item 4 ("No landing on the last
    // shot") is about a shot that may go, so it waits. No block in the well.
    expect(html).not.toContain("data-review");
    expect(
      reviewFlag(point, marksOf(point, []), [point])!.items.map((i) => i.id),
    ).toEqual([2]);
    expect(review(point, marksOf(point, []))!.id).toBe(2);
    expect(tag(html, 'data-row="suggested-end"')).toContain(
      "bg-[rgb(252,211,77)]/[0.08]",
    );
  });

  test("an untracked last shot asks to be deleted, before the last ball's call; Check match keeps its own check", () => {
    const { pointHints, shownHint, hintTakesNo } = createLoader().load(
      MARK,
    ) as {
      pointHints: Hints;
      shownHint: (
        hints: ReturnType<Hints>,
        point: LabelPoint,
        selected: string | null,
      ) => ReturnType<Hints>[number] | null;
      hintTakesNo: (hint: ReturnType<Hints>[number]) => boolean;
    };
    const calls: unknown[][] = [];
    const edit = {
      onPatchShot: () => {},
      onRemoveShotsAfter: (...args: unknown[]) => calls.push(args),
    };
    const point = labelPoint("p-x", 0, {
      shots: ["first_serve", "forehand", "backhand"].map((stroke, i) =>
        labelShot(`x-${i}`, "p-x", {
          stroke: stroke as "forehand",
          hitter: i % 2 === 0 ? "p1" : "p2",
          videoTime: i + 1,
          eventId: i + 1,
        }),
      ),
    });
    const marks = marksOf(point, [
      {
        code: "last_shot_untracked",
        tier: "count",
        scope: "point",
        params: { eventId: 3 },
      },
    ]);
    const hint = shownHint(pointHints(point, marks, NAMES, edit), point, null)!;
    expect(hint.code).toBe("last_shot_untracked");
    expect(hint.label).toBe("Extra shot at the end?");
    expect(hint.actions.map((a) => a.label)).toEqual(["Yes, delete it"]);
    expect(hintTakesNo(hint)).toBe(true);
    hint.actions[0].run();
    // Everything after the shot before it: the last one alone.
    expect(calls).toEqual([["p-x", "x-1"]]);
    // Deleted, the question goes with it: a second Y never takes another.
    const after = {
      ...point,
      shots: point.shots.map((s) =>
        s.id === "x-2" ? { ...s, status: "deleted" as const } : s,
      ),
    };
    expect(
      pointHints(after, marks, NAMES, edit).map((h) => h.code),
    ).not.toContain("last_shot_untracked");
    expect(
      readFileSync(
        "src/components/dashboard/matches/match-detail/film/clean/clean-point-list.tsx",
        "utf8",
      ),
    ).toContain('hint.code !== "last_shot_untracked"');
  });

  test("Let or fault? wears a key on every answer: L on Let, Y or ⇧Y on Fault, N on No", () => {
    const { BlackEndedSuggestion } = createLoader().load(WELL) as {
      BlackEndedSuggestion: React.ComponentType<Record<string, unknown>>;
    };
    const row = (likely: "Let" | "Fault") =>
      renderToStaticMarkup(
        React.createElement(BlackEndedSuggestion, {
          hint: {
            code: "let_or_fault",
            label: "Let or fault?",
            detail: "",
            dismissKey: "hint:let_or_fault",
            actions: ["Let", "Fault"].map((label) => ({
              label,
              ...(label === "Let" ? { shortcut: "L" } : {}),
              likely: label === likely,
              run: () => {},
            })),
          },
          point: fixturePoint(),
          edit: { editable: true, operations: ROW_OPERATIONS },
          accepted: true,
          asks: true,
          refuseKey: true,
          otherKey: true,
        }),
      )
        .replace(/<[^>]+>/g, "|")
        .replace(/\|+/g, "|");
    expect(row("Let")).toContain("|Let|L|Fault|shift|Y|No|N|");
    expect(row("Fault")).toContain("|Let|L|Fault|Y|No|N|");
  });

  test("“No placement” is grey, and waits for the amber question: the well asks one thing at a time", () => {
    const base = fixturePoint();
    const [serve] = base.shots;
    const point = {
      ...base,
      shots: [
        {
          ...serve,
          stroke: "first_serve" as const,
          result: "in" as const,
          landingX: null,
          landingY: null,
          videoTime: 1,
        },
        {
          ...serve,
          id: "s-back",
          eventId: 202,
          stroke: "forehand" as const,
          result: "in" as const,
          videoTime: 2,
        },
      ],
    };
    const { pointHints } = createLoader().load(MARK) as { pointHints: Hints };
    const others = pointHints(point, marksOf(point, []), NAMES).filter(
      (h) => h.code !== "placement_missing" && h.afterShotId,
    );
    expect(others.length).toBeGreaterThan(0);
    const first = renderWell(point, marksOf(point, []));
    expect(first.match(/data-point-hint="/g)).toHaveLength(1);
    expect(first).not.toContain('data-point-hint="placement_missing"');
    // Answered, the grey one takes its place, with N on its Dismiss.
    const settled = { ...point, dismissed: others.map((h) => h.dismissKey!) };
    const html = renderWell(settled, marksOf(settled, []), {
      operations: ROW_OPERATIONS,
    });
    const row = tag(html, 'data-point-hint="placement_missing"');
    expect(html).toMatch(/Dismiss<span[^>]*><kbd[^>]*>N<\/kbd>/);
    expect(row).toContain("bg-white/[0.06]");
    expect(row).not.toContain("rail-amber");
  });

  test("“Point ended here” can be dismissed, and stays gone once it is", () => {
    const calls: unknown[][] = [];
    const point = endedEarly();
    const edit = {
      operations: {
        ...ROW_OPERATIONS,
        onDismissSuggestion: (...args: unknown[]) => calls.push(args),
      },
    };
    const html = renderWell(point, marksOf(point, []), edit);
    expect(tag(html, "data-suggestion-dismiss")).toContain(
      'aria-label="Dismiss: Did the point end here? 1 shot follows"',
    );
    const { pointHints } = createLoader().load(MARK) as { pointHints: Hints };
    const ended = pointHints(point, marksOf(point, []), NAMES).find(
      (h) => h.code === "shot_after_point_end",
    )!;
    expect(ended.dismissKey).toBe("point_ended:s-long");
    // Dismissed: no row, and the point's own hint is untouched.
    const gone = { ...point, dismissed: ["point_ended:s-long"] };
    const after = renderWell(gone, marksOf(gone, []), edit);
    expect(after).not.toContain('data-point-hint="shot_after_point_end"');
    // Answered, the next open item is the panel's.
    expect(review(gone, marksOf(gone, []))?.id).toBe(4);
    // Read-only: nothing to dismiss with.
    expect(
      renderWell(point, marksOf(point, []), { editable: false }),
    ).not.toContain("data-suggestion-dismiss");
  });

  test("once a later stroke is settled, the question does not move up to an earlier one", () => {
    const point = endedEarly();
    // A second ball out earlier in the rally: s-early, before s-long.
    const [ace, ...rest] = point.shots;
    const early = {
      ...ace,
      id: "s-early",
      eventId: 150,
      stroke: "forehand" as const,
      result: "out" as const,
      videoTime: 1.5,
    };
    const withEarly = { ...point, shots: [ace, early, ...rest] };
    const asked = (p: LabelPoint) =>
      pointEndedEarly(p, true)?.params.shotId ?? null;
    expect(asked(withEarly)).toBe("s-long");
    // Dismissed at s-long: nothing moves up to s-early.
    expect(
      asked({ ...withEarly, dismissed: ["point_ended:s-long"] }),
    ).toBeNull();
    // Resolved by removing what followed (tombstones after it): the same.
    expect(
      asked({
        ...withEarly,
        shots: withEarly.shots.map((s) =>
          s.id === "s-dead-1" || s.id === "s-dead-2"
            ? {
                ...s,
                status: "deleted" as const,
                statusBeforeDelete: "kept" as const,
              }
            : s,
        ),
      }),
    ).toBeNull();
    // Resolved by correcting s-long's call: edited, so s-early stays quiet.
    expect(
      asked({
        ...withEarly,
        shots: withEarly.shots.map((s) =>
          s.id === "s-long"
            ? {
                ...s,
                result: "in" as const,
                landingY: 17.79,
                status: "edited" as const,
              }
            : s,
        ),
      }),
    ).toBeNull();
  });

  test("“Point ended here” offers Remove N and Split here; “Serve after a serve in play” Split here — each only with its write", () => {
    const { pointHints, firstHintAction } = createLoader().load(MARK) as {
      pointHints: Hints;
      firstHintAction: (hint: { actions: { label: string }[] }) => {
        label: string;
      } | null;
    };
    const calls: unknown[][] = [];
    const edit = {
      onRemoveShotsAfter: (...args: unknown[]) =>
        calls.push(["remove", ...args]),
      operations: {
        ...ROW_OPERATIONS,
        onSplitPoint: (...args: unknown[]) => calls.push(["split", ...args]),
        onDismissSuggestion: (...args: unknown[]) =>
          calls.push(["dismiss", ...args]),
      },
    };
    const point = endedEarly();
    const hints = pointHints(point, marksOf(point, []), NAMES, edit);
    const ended = hints.find((h) => h.code === "shot_after_point_end")!;
    expect(ended.label).toBe("Did the point end here? 1 shot follows");
    expect(ended.actions.map((a) => a.label)).toEqual([
      "Yes, remove 1",
      "Split here",
    ]);
    // The accept key answers yes, not the split the row draws first.
    expect(firstHintAction(ended)?.label).toBe("Yes, remove 1");
    ended.actions[0].run();
    ended.actions[1].run();
    expect(calls).toEqual([
      ["remove", point.id, "s-long"],
      // Split answers the question for good, then splits.
      ["dismiss", point.id, "point_ended:s-long"],
      ["split", point.id, "s-dead-1"],
    ]);
    // The last swing has no landing: that hint rides beside it, with no answer.
    expect(hints.map((h) => h.code)).toEqual([
      "shot_after_point_end",
      "last_landing_missing",
    ]);
    expect(hints[1].actions).toEqual([]);

    calls.length = 0;
    const let_ = letPlayed();
    const again = pointHints(let_, marksOf(let_, []), NAMES, edit).find(
      (h) => h.code === "serve_after_serve_in",
    )!;
    expect(again.actions.map((a) => a.label)).toEqual(["Split here"]);
    again.actions[0].run();
    expect(calls).toEqual([["split", let_.id, "s-again"]]);

    // Only the writes the console has.
    const removeOnly = pointHints(point, marksOf(point, []), NAMES, {
      onRemoveShotsAfter: edit.onRemoveShotsAfter,
    });
    expect(
      removeOnly
        .find((h) => h.code === "shot_after_point_end")!
        .actions.map((a) => a.label),
    ).toEqual(["Yes, remove 1"]);
    const splitOnly = pointHints(point, marksOf(point, []), NAMES, {
      operations: edit.operations,
    });
    expect(
      splitOnly
        .find((h) => h.code === "shot_after_point_end")!
        .actions.map((a) => a.label),
    ).toEqual(["Split here"]);
    expect(
      pointHints(let_, marksOf(let_, []), NAMES, {}).find(
        (h) => h.code === "serve_after_serve_in",
      )!.actions,
    ).toEqual([]);

    // Drawn: the words with the count, and a button for each answer. The
    // point's own hint leads the well; "Point ended here" follows its stroke.
    const html = renderWell(point, marksOf(point, []), edit);
    // How the point ended is the panel's once this is answered.
    const kept = { ...point, dismissed: ["point_ended:s-long"] };
    expect(answers(review(kept, marksOf(kept, [])))).toEqual([
      "Winner by Vargas",
      "Out by Vargas",
      "Net by Vargas",
      "Dismiss",
      "Looks right",
    ]);
    const answered = { ...point, dismissed: ["point_ended:s-long"] };
    expect(
      reviewStep(answered, marksOf(answered, []), [answered], NAMES, true)
        ?.then ?? null,
    ).toBeNull();
    expect(tag(html, "data-suggestion-text")).toContain(
      "Did the point end here? 1 shot follows",
    );
    // The yes first, the answer the accept key gives; then the split.
    const buttons = [
      ...html.matchAll(
        /<button[^>]*data-point-hint-action="([^"]*)"[^>]*aria-label="([^":]*):/g,
      ),
    ].map((m) => [m[1], m[2]]);
    expect(buttons).toEqual([
      ["shot_after_point_end", "Yes, remove 1"],
      ["shot_after_point_end", "Split here"],
    ]);
  });

  test("nothing without marks, and no button where the console cannot write", () => {
    expect(renderWell(stale(), null)).not.toContain("data-point-hint");
    expect(renderWell(retyped(), null)).not.toContain("data-point-hint");
    const readOnly = renderWell(stale(), marksOf(stale(), []), {
      editable: false,
    });
    expect(readOnly).not.toContain("data-point-hint-action");
    expect(readOnly).not.toContain("<button");
    // Read-only, the step is still the item: the panel draws no answers
    // without a console that writes (label-court-panel.spec.ts).
    expect(review(stale(), marksOf(stale(), []))?.id).toBe(4);
    // The rows in step with the ending: no hint at all.
    const inStep = renderWell(fixturePoint(), marksOf(fixturePoint(), []));
    expect(inStep).not.toContain("data-point-hint");
    expect(review(fixturePoint(), marksOf(fixturePoint(), []))).toBeNull();
  });
});

test("L answers “Let or fault?” with its Let, and no other question", () => {
  const { letHintAction } = createLoader().load(MARK) as {
    letHintAction: (
      hint: unknown,
      selected?: unknown,
    ) => { label: string } | null;
  };
  const actions = [{ label: "Let", shortcut: "L" }, { label: "Fault" }];
  expect(letHintAction({ code: "let_or_fault", actions })?.label).toBe("Let");
  expect(letHintAction({ code: "groundstroke_at_net", actions })).toBeNull();
  expect(letHintAction(null)).toBeNull();
  // With another serve selected L is that serve's; a rally shot has no let.
  const hint = { code: "let_or_fault", afterShotId: "s2", actions };
  const picked = (id: string, stroke: string) =>
    letHintAction(hint, { id, stroke })?.label ?? null;
  expect(picked("s2", "second_serve")).toBe("Let");
  expect(picked("s3", "forehand")).toBe("Let");
  expect(picked("s1", "first_serve")).toBeNull();
});
