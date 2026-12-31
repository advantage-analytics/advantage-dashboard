import { readdirSync, readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { isFault, pointSummary } from "@/components/admin/labels/label-format";
import { USER_REVIEW_ACTIONS } from "@/components/admin/labels/label-row-parts";
import { RAIL_MIN_PX } from "@/components/admin/labels/label-layout";
import { labelScores } from "@/lib/services/labels/score";
import type {
  LabelPoint,
  LabelSession,
  LabelShot,
} from "@/lib/services/labels/session";
import { count, inner, tag, text } from "./fixtures/html-probe";
import {
  FIXTURE_POINT_IDS,
  labelSessionFixture,
  editContext as sharedEditContext,
  labelPoint,
  labelShot,
  noop,
  ROW_OPERATIONS as OPERATIONS,
} from "./fixtures/label-session";
import { elements, findByProp, trayButtons } from "./fixtures/react-tree";
import { createLoader, renderFunction } from "./fixtures/vm-modules";

/** The points rail's rows: a point's two lines, its row, the game band and the shots well. */

type Names = { p1: string; p2: string };

const FORMAT = "src/components/admin/labels/label-black-format.ts";
const ROW = "src/components/admin/labels/label-black-point-row.tsx";
const BAND = "src/components/admin/labels/label-game-band.tsx";

function format() {
  return createLoader().load(FORMAT) as {
    pointSentence: (point: LabelPoint, names: Names) => string;
    pointDetail: (point: LabelPoint, fileOffset?: number) => string;
    formatClockTime: (seconds: number) => string;
  };
}

/** The frame's two players. */
const FRAME: Names = { p1: "Ace", p2: "Goodman" };
/** The fixture session's. */
const NAMES: Names = { p1: "Lee", p2: "Vargas" };

const shot = (id: string, fields: Partial<LabelShot>) =>
  labelShot(id, "p", fields);
const point = (fields: Partial<LabelPoint>) =>
  labelPoint("p", 0, { vendorRallyIds: [], ...fields });

test.describe("the two lines", () => {
  test("an error: the last stroke, who made it, and the deciding shot", () => {
    const { pointSentence, pointDetail } = format();
    const error = point({
      pointIndex: 16,
      winner: "p1",
      ending: "error",
      endedBy: "p2",
      shots: [
        shot("a", {
          stroke: "first_serve",
          spin: "flat",
          landingX: 0.4,
          contactX: -0.6,
          videoTime: 765.4,
        }),
        shot("b", { hitter: "p2", stroke: "backhand", videoTime: 766.2 }),
        // A tombstone is not the rally's last stroke, and is not counted.
        shot("x", {
          stroke: "overhead",
          status: "deleted",
          statusBeforeDelete: "kept",
          videoTime: 766.9,
        }),
        shot("c", {
          hitter: "p2",
          stroke: "forehand",
          spin: "flat",
          contactX: 2.4,
          landingX: 3.1,
          videoTime: 767.8,
        }),
      ],
    });
    expect(pointSentence(error, FRAME)).toBe("Forehand error by Goodman");
    expect(pointSentence({ ...error, errorKind: "forced" }, FRAME)).toBe(
      "Forehand forced error by Goodman",
    );
    expect(pointSentence({ ...error, errorKind: "unforced" }, FRAME)).toBe(
      "Forehand unforced error by Goodman",
    );
    expect(pointDetail(error)).toBe(
      "Flat Down the Line · 12:45 · 3 shot rally",
    );
  });

  test("a winner", () => {
    const { pointSentence, pointDetail } = format();
    const winner = point({
      pointIndex: 18,
      winner: "p1",
      ending: "winner",
      endedBy: "p1",
      server: "p2",
      shots: [
        shot("a", { hitter: "p2", stroke: "first_serve", videoTime: 917 }),
        shot("b", {
          stroke: "forehand",
          spin: "topspin",
          contactX: 2.0,
          landingX: -3.0,
          videoTime: 918.1,
        }),
      ],
    });
    expect(pointSentence(winner, FRAME)).toBe("Forehand winner by Ace");
    expect(pointDetail(winner)).toBe(
      "Topspin Crosscourt · 15:17 · 2 shot rally",
    );
    // Nobody named, no stroke named: the sentence still reads.
    expect(
      pointSentence(point({ ending: "winner", endedBy: null }), FRAME),
    ).toBe("Winner");
  });

  test("a double fault names the second serve, and is a serve only", () => {
    const { pointSentence, pointDetail } = format();
    const doubleFault = point({
      pointIndex: 24,
      winner: "p2",
      ending: "double_fault",
      endedBy: "p1",
      shots: [
        shot("a", {
          stroke: "first_serve",
          spin: "flat",
          result: "out",
          landingX: 3.4,
          videoTime: 1150.2,
        }),
        shot("b", {
          stroke: "second_serve",
          spin: "topspin",
          result: "net",
          landingX: 0.5,
          videoTime: 1161,
        }),
      ],
    });
    expect(pointSentence(doubleFault, FRAME)).toBe("Double fault by Ace");
    // A serve's topspin is a Kick, and the serve is named before its box.
    expect(pointDetail(doubleFault)).toBe(
      "Kick Second Serve T · 19:10 · serve only",
    );
  });

  test("lets: counted after the rally, tombstones not", () => {
    const { pointDetail } = format();
    const letServe = (id: string, fields: Partial<LabelShot> = {}) =>
      shot(id, {
        stroke: "first_serve",
        spin: "flat",
        result: "let",
        videoTime: 10,
        ...fields,
      });
    const rally = shot("r", {
      hitter: "p2",
      stroke: "forehand",
      spin: "topspin",
      contactX: 2.0,
      landingX: -3.0,
      videoTime: 12,
    });
    const one = point({
      shots: [
        letServe("a"),
        shot("b", { stroke: "first_serve", videoTime: 11 }),
        rally,
      ],
    });
    expect(pointDetail(one)).toBe(
      "Topspin Crosscourt · 0:10 · 2 shot rally · 1 let",
    );
    const two = point({ shots: [letServe("a"), letServe("b"), rally] });
    expect(pointDetail(two)).toMatch(/ · 2 lets$/);
    const none = point({
      shots: [shot("a", { stroke: "first_serve" }), rally],
    });
    expect(pointDetail(none)).not.toMatch(/let/);
    const deleted = point({
      shots: [
        letServe("a", { status: "deleted", statusBeforeDelete: "kept" }),
        rally,
      ],
    });
    expect(pointDetail(deleted)).not.toMatch(/let/);
  });

  test("a serve-only point, and the endings with no stroke in them", () => {
    const { pointSentence, pointDetail } = format();
    const ace = point({
      ending: "ace",
      endedBy: "p1",
      winner: "p1",
      shots: [
        shot("a", {
          stroke: "first_serve",
          spin: "sidespin",
          landingX: 3.9,
          videoTime: 3723.6,
        }),
      ],
    });
    expect(pointSentence(ace, FRAME)).toBe("Ace by Ace");
    expect(pointDetail(ace)).toBe(
      "Slice First Serve Wide · 1:02:03 · serve only",
    );

    // The server stands in when nobody is named as ending it.
    expect(
      pointSentence(
        point({ ending: "service_winner", endedBy: null, server: "p2" }),
        FRAME,
      ),
    ).toBe("Service winner by Goodman");
    // Ended by the receiver's miss, it is still the server's.
    expect(
      pointSentence(
        point({ ending: "service_winner", endedBy: "p1", server: "p2" }),
        FRAME,
      ),
    ).toBe("Service winner by Goodman");
    expect(pointSentence(point({ ending: "let_replayed" }), FRAME)).toBe(
      "Let, replayed",
    );
    expect(pointSentence(point({ ending: "not_a_point" }), FRAME)).toBe(
      "Not a point",
    );
    // Not labelled yet: the point's number. No stroke: nothing but the rally.
    const blank = point({ pointIndex: 41 });
    expect(pointSentence(blank, FRAME)).toBe("Point 42");
    expect(pointDetail(blank)).toBe("serve only");
    // One stroke that is not a serve is a rally of one, not a serve.
    expect(
      pointDetail(
        point({ shots: [shot("a", { stroke: "backhand", videoTime: 5 })] }),
      ),
    ).toBe("0:05 · 1 shot rally");
    // On a trimmed file the time is the player's: 3723.6 − 3600 → 2:03.
    expect(pointDetail(ace, 3600)).toBe(
      "Slice First Serve Wide · 2:03 · serve only",
    );
  });

  test("the clock: whole seconds, the hour only past it", () => {
    const { formatClockTime } = format();
    expect(formatClockTime(765)).toBe("12:45");
    expect(formatClockTime(765.9)).toBe("12:45");
    expect(formatClockTime(62)).toBe("1:02");
    expect(formatClockTime(0)).toBe("0:00");
    expect(formatClockTime(-3)).toBe("0:00");
    expect(formatClockTime(3723.4)).toBe("1:02:03");
  });
});

// ── The row and the band ───────────────────────────────────────────────────

type RowProps = {
  point: LabelPoint;
  open: boolean;
  playing: boolean;
  playingWindow?: { start: number; end: number } | null;
  score: string | null;
  edit: Record<string, unknown>;
  onToggle?: (pointId: string) => void;
  children?: React.ReactNode;
};

type BandProps = {
  band: unknown;
  points: readonly LabelPoint[];
  names: Names;
  onSetGameType?: (...args: unknown[]) => void;
  onSetGameServer?: (...args: unknown[]) => void;
  tone?: "light" | "dark";
};

function components() {
  return createLoader().load(ROW) as {
    BlackPointRow: React.ComponentType<RowProps>;
    pointChangedByYou: (point: LabelPoint) => boolean;
    pointRowSlide: (editable: boolean, playing: boolean) => string;
  };
}

const editContext = (session: LabelSession, editable = true) =>
  sharedEditContext(
    { editable, operations: editable ? OPERATIONS : undefined },
    session,
  );

function renderRow(
  pointId: string,
  props: Partial<RowProps> = {},
  editable = true,
): string {
  const session = labelSessionFixture();
  const { BlackPointRow } = components();
  const edit = editContext(session, editable);
  const row = session.points.find((p) => p.id === pointId)!;
  return renderToStaticMarkup(
    React.createElement(BlackPointRow, {
      point: row,
      open: false,
      playing: false,
      score: edit.scores.get(pointId)?.scoreBefore ?? null,
      edit,
      ...props,
    }),
  );
}

test.describe("the black point row", () => {
  test("the fixture's edited point: its two lines, its winner, score and tick, and the pencil", () => {
    const html = renderRow(FIXTURE_POINT_IDS.P1);
    const row = tag(html, 'data-row="point"');
    expect(row).toContain(`data-point-id="${FIXTURE_POINT_IDS.P1}"`);
    expect(row).not.toContain("data-playing");

    // Lee's error on the added forehand (no spin recorded), three strokes
    // from the serve at 41:12 — the tombstone between them not counted.
    expect(inner(html, "data-point-sentence")).toBe("Forehand error by Lee");
    expect(inner(html, "data-point-detail")).toBe(
      "Crosscourt · 41:12 · 3 shot rally",
    );

    // Won by Vargas.
    expect(tag(html, "data-winner-mark")).toContain('data-winner-mark="p2"');
    expect(html).toContain('aria-label="Point 1 won by Vargas"');

    // Edited — and a stroke of it edited, added and deleted: the pencil,
    // in the tail slot. The point has a seed, so the pencil is its Reset
    // too: a button named for that.
    const tail = html.slice(
      html.indexOf("data-row-tail"),
      html.indexOf("data-point-score"),
    );
    const pencil = tag(tail, "data-reset-pencil");
    expect(pencil).toMatch(/^<button/);
    expect(pencil).toContain('aria-label="Reset point 1"');
    expect(tail).not.toContain('aria-label="Changed by you"');

    // The score before it.
    expect(inner(html, "data-point-score")).toBe("0–0");

    // Not checked: the tick is there, unpressed.
    const tick = tag(html, "data-check-row");
    expect(tick).toContain('aria-pressed="false"');
    expect(tick).toContain('aria-label="Point 1 checked"');

    // Folded: no strokes under it.
    expect(html).not.toContain("data-shots-for");
  });

  test("a checked, untouched point: the tick is pressed, no pencil", () => {
    const html = renderRow(FIXTURE_POINT_IDS.P2);
    expect(inner(html, "data-point-sentence")).toBe("Ace by Lee");
    expect(inner(html, "data-point-detail")).toBe(
      "Flat First Serve · 41:30 · serve only",
    );
    const tick = tag(html, "data-check-row");
    expect(tick).toContain('aria-pressed="true"');
    // Kept as seeded: nothing changed by the labeller.
    expect(html).not.toContain("data-pencil");
    expect(tag(html, "data-winner-mark")).toContain('data-winner-mark="p1"');
  });

  test("a playing point: marked, the rule drawn, its strokes under it", () => {
    const html = renderRow(FIXTURE_POINT_IDS.P4, {
      playing: true,
      open: true,
      playingWindow: { start: 2500, end: 2512 },
      children: React.createElement("i", { "data-strokes": "" }),
    });
    const row = tag(html, 'data-row="point"');
    expect(row).toContain('data-playing="true"');
    // Nothing labelled on it yet. Its strokes are untimed, and without the
    // session's marks its ghost is a stroke like any other (the second
    // serve still decides, and the rally still counts from it).
    expect(inner(html, "data-point-sentence")).toBe("Point 4");
    expect(inner(html, "data-point-detail")).toBe("Second Serve · serve only");

    const rule = tag(html, "data-playing-rule");
    expect(rule).toContain("var(--film-t, 0) - 2500");
    expect(rule).toContain("/ 12 * 100%");

    // Open: its strokes are handed in under it.
    expect(html).toContain(`data-shots-for="${FIXTURE_POINT_IDS.P4}"`);
    expect(html).toContain("data-strokes");
    // A playing row with no window is marked, with no rule.
    expect(renderRow(FIXTURE_POINT_IDS.P4, { playing: true })).not.toContain(
      "data-playing-rule",
    );
  });

  test("the tail (chip, pencil) slides with the score, never crowded by it", () => {
    const { pointRowSlide } = components();
    const classOf = (html: string, attr: string) =>
      tag(html, attr)
        .match(/class="([^"]*)"/)![1]
        .split(" ");
    const cases: [Partial<RowProps>, boolean][] = [
      [{}, true],
      [{ playing: true }, true],
      [{}, false],
    ];
    for (const [props, editable] of cases) {
      const html = renderRow(FIXTURE_POINT_IDS.P1, props, editable);
      // One constant for both, so they can never drift.
      const slide = pointRowSlide(editable, props.playing ?? false).split(" ");
      expect(classOf(html, "data-row-tail")).toEqual(
        expect.arrayContaining(slide),
      );
      expect(classOf(html, "data-point-score")).toEqual(
        expect.arrayContaining(slide),
      );
    }
    // On reach (hover, focus, the open ⋯) while editable; held when playing.
    const reach = pointRowSlide(true, false);
    expect(reach).toContain("group-hover/row:-translate-x-[26px]");
    expect(reach).toContain(
      "group-has-[[data-row-actions]_[aria-expanded=true]]/row:-translate-x-[26px]",
    );
    expect(reach).toContain(
      "motion-reduce:group-hover/row:-translate-x-[26px]",
    );
    expect(reach).toContain("transition-transform");
    expect(pointRowSlide(true, true)).toMatch(/(^| )-translate-x-\[26px\]/);
    // Read-only: nothing to make room for, so nothing moves.
    expect(pointRowSlide(false, false)).not.toContain("translate-x");
    expect(pointRowSlide(false, true)).not.toContain("translate-x");
  });

  test("read-only: the mark alone, no menu, a tick that cannot be pressed", () => {
    const html = renderRow(FIXTURE_POINT_IDS.P1, {}, false);
    expect(html).toContain('role="img" aria-label="Point 1 won by Vargas"');
    expect(html).not.toContain("data-point-menu");
    expect(tag(html, "data-check-row")).toContain("disabled");
  });

  test("the pencil asks to reset the point, and does not toggle the row", () => {
    const session = labelSessionFixture();
    const { BlackPointRow } = components();
    const asked: unknown[][] = [];
    const edit = {
      ...editContext(session),
      operations: {
        ...OPERATIONS,
        onAskResetPoint: (...args: unknown[]) => asked.push(["reset", ...args]),
      },
    };
    const first = session.points.find((p) => p.id === FIXTURE_POINT_IDS.P1)!;
    const tree = renderFunction<unknown>(BlackPointRow)({
      point: first,
      open: false,
      playing: false,
      score: null,
      edit,
    });
    // The pencil is `PencilMark`'s, so that component is entered.
    const pencil = findByProp(tree, "data-reset-pencil", [
      "PointRowBody",
      "PencilMark",
    ]);
    expect(pencil).not.toBeNull();
    expect(pencil!.props["aria-label"]).toBe("Reset point 1");
    (pencil!.props.onClick as (e: unknown) => void)({
      stopPropagation: () => asked.push(["stopped"]),
    });
    expect(asked).toEqual([["stopped"], ["reset", FIXTURE_POINT_IDS.P1]]);

    // Only its strokes changed: the pencil still resets, for them.
    const shotsOnly = findByProp(
      renderFunction<unknown>(BlackPointRow)({
        point: { ...first, seed: null },
        open: false,
        playing: false,
        score: null,
        edit,
      }),
      "data-reset-pencil",
      ["PointRowBody", "PencilMark"],
    );
    expect(shotsOnly!.props["aria-label"]).toBe("Reset point 1");

    // Nothing to put back — no seed, and no stroke added or deleted — or
    // read-only: the plain indicator. An added or deleted stroke alone is
    // enough for Reset (`pointResetScope`), so they are left out here.
    const unseeded = renderToStaticMarkup(
      React.createElement(BlackPointRow, {
        point: {
          ...first,
          seed: null,
          shots: first.shots
            .filter((s) => s.status !== "added" && s.status !== "deleted")
            .map((s) => ({ ...s, seed: null })),
        },
        open: false,
        playing: false,
        score: null,
        edit: editContext(session),
      }),
    );
    expect(unseeded).toContain('aria-label="Changed by you"');
    expect(unseeded).not.toContain("data-reset-pencil");
    const frozen = renderRow(FIXTURE_POINT_IDS.P1, {}, false);
    expect(frozen).toContain('aria-label="Changed by you"');
    expect(frozen).not.toContain("data-reset-pencil");
  });

  test("what counts as changed by you", () => {
    const { pointChangedByYou } = components();
    expect(pointChangedByYou(point({}))).toBe(false);
    expect(pointChangedByYou(point({ status: "edited" }))).toBe(true);
    expect(pointChangedByYou(point({ status: "added" }))).toBe(true);
    for (const status of ["edited", "added", "deleted"] as const) {
      expect(
        pointChangedByYou(point({ shots: [shot("a", { status })] })),
        status,
      ).toBe(true);
    }
    expect(pointChangedByYou(point({ shots: [shot("a", {})] }))).toBe(false);
  });
});

test.describe("the black game band", () => {
  function renderBand(editable: boolean, index = 0): string {
    const session = labelSessionFixture();
    const { LabelGameBand } = createLoader().load(BAND) as {
      LabelGameBand: React.ComponentType<BandProps>;
    };
    const band = labelScores(session.points, session.adScoring).games[index];
    return renderToStaticMarkup(
      React.createElement(LabelGameBand, {
        band,
        points: session.points,
        names: NAMES,
        ...(editable ? { onSetGameType: noop, onSetGameServer: noop } : {}),
      }),
    );
  }

  test("the game, the set's score before it and who serves, with one menu on the name", () => {
    const html = renderBand(true);
    expect(tag(html, "data-game-band")).toContain('data-game-band="1-1"');
    expect(text(html)).toBe("Set 1 · Game 1 0–0 · Lee serves");

    expect(html.match(/data-game-menu/g)).toHaveLength(1);
    expect(tag(html, "data-game-menu")).toContain(
      'aria-label="Set 1 · Game 1 actions"',
    );

    // The second game is Vargas's serve; the first stopped at 15–15, and Lee
    // won its last point, so the running count gives it to Lee.
    expect(text(renderBand(true, 1))).toBe(
      "Set 1 · Game 2 1–0 · Vargas serves",
    );
  });

  test("read-only: the same words, no menus", () => {
    const html = renderBand(false);
    expect(text(html)).toBe("Set 1 · Game 1 0–0 · Lee serves");
    expect(html).not.toContain("data-game-menu");
    expect(html).not.toContain("<button");
  });
});

// ── The shots well (T31) ───────────────────────────────────────────────────

const WELL = "src/components/admin/labels/label-black-shot-row.tsx";

type WellProps = {
  point: LabelPoint;
  edit: Record<string, unknown>;
  playingShotId?: string | null;
  inline?: {
    afterShotId: string | null;
    node: React.ReactNode;
    note?: boolean;
  } | null;
};

function well() {
  return createLoader().load(WELL) as {
    BlackShotsWell: (props: WellProps) => React.ReactElement;
  };
}

/**
 * The frame's open point, as far as the well reads it: a serve with no
 * landing, a return, the forehand the frame lights, and a faulted first
 * serve ahead of them so the numbering and the muting have something to say.
 */
function rally(): LabelPoint {
  return point({
    id: "p-well",
    shots: [
      shot("w-fault", {
        hitter: "p2",
        stroke: "first_serve",
        spin: "flat",
        result: "net",
        contactX: -0.6,
        contactY: 0.72,
        landingX: 0.4,
        landingY: 11.2,
        videoTime: 950.2,
      }),
      shot("w-serve", {
        hitter: "p2",
        stroke: "second_serve",
        spin: "topspin",
        result: "in",
        contactX: -0.65,
        contactY: 0.7,
        videoTime: 958.1,
      }),
      shot("w-return", {
        hitter: "p1",
        stroke: "forehand",
        spin: "backspin",
        result: "in",
        contactX: 1.76,
        contactY: 23.34,
        landingX: 0.77,
        landingY: 3.9,
        videoTime: 958.9,
        status: "edited",
        // Seeded as a backhand: an edited stroke with a seed can be reset.
        seed: {
          hitter: "p1",
          stroke: "backhand",
          result: "in",
          spin: "backspin",
          contact_x: 1.76,
          contact_y: 23.34,
          landing_x: 0.77,
          landing_y: 3.9,
          video_time: 958.9,
        },
      }),
      shot("w-gone", {
        hitter: "p1",
        stroke: "forehand",
        status: "deleted",
        statusBeforeDelete: "kept",
        deleteReason: "not_a_stroke",
        videoTime: 959.6,
      }),
      shot("w-lit", {
        hitter: "p2",
        stroke: "forehand",
        spin: "flat",
        result: "in",
        contactX: -0.31,
        contactY: -1.82,
        landingX: -1.23,
        landingY: 19.59,
        videoTime: 960.3,
      }),
    ],
  });
}

interface Track {
  min: number;
  fr: number;
}

/** `SHOT_TRACKS` read as tracks: each one's floor, and its share of the slack. */
function shotTracks(spec: string, floors: readonly number[]): Track[] {
  const inner = /grid-cols-\[(.+)\]$/.exec(spec)![1];
  // Split on the underscores between tracks, not the ones inside calc().
  const tracks: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of inner) {
    if (ch === "(") depth += 1;
    if (ch === ")") depth -= 1;
    if (ch === "_" && depth === 0) {
      tracks.push(current);
      current = "";
    } else current += ch;
  }
  tracks.push(current);
  return tracks.map((track, i) => {
    const fixed = /^(\d+)px$/.exec(track);
    if (fixed) return { min: Number(fixed[1]), fr: 0 };
    const range = /^minmax\((.+),([\d.]+)fr\)$/.exec(track);
    expect(range, track).not.toBeNull();
    const floor = /^(\d+)px$/.exec(range![1]);
    if (!floor) {
      expect(range![1]).toMatch(/^calc\(var\(--shot-tail,\d+px\)_\+_\d+px\)$/);
    }
    return { min: floor ? Number(floor[1]) : floors[i], fr: Number(range![2]) };
  });
}

function wellEdit(overrides: Record<string, unknown> = {}, editable = true) {
  return { ...editContext(labelSessionFixture(), editable), ...overrides };
}

function renderWell(
  overrides: Record<string, unknown> = {},
  editable = true,
  playingShotId: string | null = null,
): string {
  const { BlackShotsWell } = well();
  return renderToStaticMarkup(
    React.createElement(BlackShotsWell, {
      point: rally(),
      edit: wellEdit(overrides, editable),
      playingShotId,
    }),
  );
}

/** The markup of the stroke row for `shotId`, up to the next row. */
function shotRow(html: string, shotId: string): string {
  const at = html.indexOf(`data-shot-id="${shotId}"`);
  expect(at, shotId).toBeGreaterThan(-1);
  const start = html.lastIndexOf("<div", at);
  const candidates = [
    html.indexOf('<div data-row="shot"', at),
    html.indexOf("data-well-tombstone", at),
    html.indexOf("data-add-shot", at),
  ]
    .filter((i) => i > -1)
    .map((i) => html.lastIndexOf("<", i));
  return html.slice(start, Math.min(html.length, ...candidates));
}

test.describe("the black shots well", () => {
  test("one row a live stroke and the tombstone between them, with no Add shot after", () => {
    const html = renderWell();
    expect(tag(html, "data-shots-well")).toContain('data-shots-well="p-well"');

    // Four live strokes, numbered 1…4; the
    // tombstone between them takes no number.
    const ids = [...html.matchAll(/data-shot-id="([^"]+)"/g)].map((m) => m[1]);
    expect(ids).toEqual(["w-fault", "w-serve", "w-return", "w-lit"]);
    for (const [index, id] of ids.entries()) {
      expect(shotRow(html, id)).toContain(
        `aria-label="Shot ${index + 1} time: `,
      );
    }
    expect(html).toContain('data-tombstone-id="w-gone"');
    expect(html.indexOf('data-tombstone-id="w-gone"')).toBeGreaterThan(
      html.indexOf('data-shot-id="w-return"'),
    );
    expect(html.indexOf('data-tombstone-id="w-gone"')).toBeLessThan(
      html.indexOf('data-shot-id="w-lit"'),
    );

    expect(html).not.toContain("data-add-shot");
  });

  test("the gap's Add wears A alone where A fills it, and its No wears N while no other question takes it", () => {
    const { BlackShotsWell } = well();
    const html = (selectedShotId: string | null, gap: boolean) =>
      renderToStaticMarkup(
        React.createElement(BlackShotsWell, {
          point: rally(),
          edit: wellEdit({ selectedShotId }),
          marks: {
            points: {},
            shots: {},
            serveSides: {},
            suggestions: gap
              ? [
                  {
                    kind: "missing_shot",
                    key: "missing_shot:1",
                    pointId: "p-well",
                    afterShotId: "w-serve",
                    beforeShotId: "w-return",
                    hitter: "p2",
                    videoTime: null,
                  },
                ]
              : [],
          },
        } as never),
      );
    const wears = (markup: string, attr: string, key = "A") => {
      const at = markup.indexOf(attr);
      expect(at, attr).toBeGreaterThan(-1);
      return new RegExp(`<kbd[^>]*>${key}<`).test(
        markup.slice(at, markup.indexOf("</button>", at)),
      );
    };
    // N is one row's at a time: the point's own question before the gap's. Add
    // never wears Y: adding a shot has its own key (the user, 2026-12-27).
    const gapKeys = (selected: string | null) => {
      const markup = html(selected, true);
      const row = markup.slice(markup.indexOf("data-shot-suggestion="));
      const own = /data-point-hint/.test(markup);
      return {
        own,
        y: wears(row, "data-suggestion-add", "Y"),
        a: wears(row, "data-suggestion-add"),
        n: wears(row, "data-suggestion-dismiss", "N"),
      };
    };
    for (const selected of [null, "w-serve", "w-return"]) {
      const { own, y, a, n } = gapKeys(selected);
      expect(y, String(selected)).toBe(false);
      expect(n, String(selected)).toBe(!own);
      expect(a, String(selected)).toBe(selected !== "w-return");
    }
  });

  test("a point with no shots keeps its Add shot, in a writable session alone", () => {
    const added: [string, string | null][] = [];
    const { BlackShotsWell } = well();
    const tree = BlackShotsWell({
      point: { ...rally(), shots: [] },
      edit: wellEdit({
        operations: {
          ...OPERATIONS,
          onAddShot: (pointId: string, after: string | null) =>
            added.push([pointId, after]),
        },
      }),
    });
    // The well's outer grid holds one child: the column of rows.
    const column = (tree.props as { children: React.ReactElement }).children;
    const children = React.Children.toArray(
      (column.props as { children: React.ReactNode }).children,
    ) as React.ReactElement<Record<string, unknown>>[];
    const button = children.find((el) => el.props["data-add-shot"] === "");
    expect(button).toBeDefined();
    (button!.props.onClick as () => void)();
    expect(added).toEqual([["p-well", null]]);

    // Frozen: no button. Editable with nothing to ask: none either.
    expect(renderWell({}, false)).not.toContain("data-add-shot");
    expect(renderWell({ operations: undefined })).not.toContain(
      "data-add-shot",
    );
  });

  test("a stroke row: its tracks, its words, and the pencil on a changed one", () => {
    const html = renderWell();
    const row = shotRow(html, "w-return");
    const open = tag(row, 'data-row="shot"');

    // The tracks: the well's one set (`SHOT_TRACKS`), the word columns
    // fractions with floors so the row reads edge to edge at every rail
    // width, and the floors still fitting the rail's narrowest.
    const { SHOT_TRACKS, SHOT_FLOORS_PX, SHOT_GAPS_PX, SHOT_PADDING_PX } =
      createLoader().load(WELL) as {
        SHOT_TRACKS: string;
        SHOT_FLOORS_PX: readonly number[];
        SHOT_GAPS_PX: number;
        SHOT_PADDING_PX: number;
      };
    expect(open).toContain(SHOT_TRACKS);
    const tracks = shotTracks(SHOT_TRACKS, SHOT_FLOORS_PX);
    expect(tracks).toHaveLength(7);
    expect(tracks.map((t) => t.min)).toEqual([...SHOT_FLOORS_PX]);
    expect(tracks[0]).toEqual({ min: 22, fr: 0 });
    expect(SHOT_GAPS_PX).toBe((tracks.length - 1) * 8);
    expect(
      tracks.reduce((sum, t) => sum + t.min, 0) +
        SHOT_GAPS_PX +
        SHOT_PADDING_PX,
    ).toBeLessThanOrEqual(RAIL_MIN_PX);

    // The time's floor holds an hour-long match's time whole: nine 6px mono
    // figures.
    expect(SHOT_FLOORS_PX[1]).toBeGreaterThanOrEqual("1:02:03.4".length * 6);

    // Number · time to the tenth · player · stroke · spin · direction ·
    // result, and no coordinates.
    expect(text(row)).toBe("3 15:58.9 Lee Forehand Backspin Middle In");
    // Edited, with a seed: the pencil closes the row, and is its Reset.
    const result = row.slice(row.indexOf("data-result-menu"));
    const pencil = tag(result, "data-reset-pencil");
    expect(pencil).toMatch(/^<button/);
    expect(pencil).toContain('aria-label="Reset shot 3"');
    expect(result).not.toContain('aria-label="Changed by you"');
    // A kept stroke has none.
    expect(shotRow(html, "w-lit")).not.toContain("data-pencil");

    // A serve's topspin is a Kick; with no landing the row says to place it.
    const serve = shotRow(html, "w-serve");
    expect(text(serve)).toContain("Vargas Second serve Kick");
    expect(serve.slice(serve.indexOf('data-calculated="placement"'))).toContain(
      "Place landing",
    );

    // The faulted first serve is marked as one.
    const fault = shotRow(html, "w-fault");
    expect(tag(fault, 'data-row="shot"')).toContain("data-fault");
    expect(serve).not.toContain("data-fault");
  });

  test("an end not placed: the row names it in the direction's place, the hit first", () => {
    const { unplacedEnd } = createLoader().load(WELL) as {
      unplacedEnd: (shot: LabelShot) => "hit" | "landing" | null;
    };
    const base: LabelShot = {
      ...labelSessionFixture().points[0].shots[1],
      stroke: "forehand",
      result: "in",
      unclear: [],
      contactX: 1,
      contactY: 0,
      landingX: 1,
      landingY: 20,
    };
    const noHit = { contactX: null, contactY: null };
    const noLanding = { landingX: null, landingY: null };
    expect(unplacedEnd(base)).toBeNull();
    expect(unplacedEnd({ ...base, ...noHit })).toBe("hit");
    expect(unplacedEnd({ ...base, ...noLanding })).toBe("landing");
    expect(unplacedEnd({ ...base, ...noHit, ...noLanding })).toBe("hit");
    // The video cannot say: nothing to place.
    expect(
      unplacedEnd({
        ...base,
        ...noLanding,
        unclear: ["landing_x", "landing_y"],
      }),
    ).toBeNull();
    // A let and a fault go without a landing.
    const serve = { ...base, ...noLanding, stroke: "first_serve" as const };
    expect(unplacedEnd({ ...serve, result: "let" })).toBeNull();
    expect(unplacedEnd({ ...serve, result: "net" })).toBeNull();
    expect(unplacedEnd({ ...serve, result: "in" })).toBe("landing");

    // Read-only, there is nobody to place it: a dash.
    expect(renderWell()).toContain('data-unplaced="landing"');
    expect(renderWell({}, false)).not.toContain("data-unplaced");
  });

  test("the selected row is lit and carries its editors; no other row does", () => {
    const html = renderWell({ selectedShotId: "w-lit" });
    const lit = shotRow(html, "w-lit");
    const open = tag(lit, 'data-row="shot"');
    expect(open).toContain("data-selected");
    // Player, Stroke, Spin and Result are menus; Time is an input.
    expect(lit.match(/data-select-editor/g)).toHaveLength(4);
    expect(lit.match(/<input/g)).toHaveLength(1);

    for (const id of ["w-fault", "w-serve", "w-return"]) {
      const row = shotRow(html, id);
      expect(row, id).not.toContain("data-select-editor");
      expect(row, id).not.toContain("<input");
      // Text a keyboard can open.
      expect(row, id).toContain('role="button"');
    }

    // The playing stroke is marked too, without editors.
    const playing = shotRow(renderWell({}, true, "w-lit"), "w-lit");
    expect(tag(playing, 'data-row="shot"')).toContain('data-playing="true"');
    expect(playing).not.toContain("data-select-editor");

    // Read-only: nothing to open, even on the selected row.
    const frozen = renderWell({ selectedShotId: "w-lit" }, false);
    expect(frozen).not.toContain("data-select-editor");
    expect(frozen).not.toContain("<input");
    expect(frozen).not.toContain('role="button"');
  });

  test("quiet selection: the selected row's fields read as text, a box only where reached for", () => {
    const html = renderWell({ selectedShotId: "w-lit" });
    const lit = shotRow(html, "w-lit");
    const classes = (openTag: string) =>
      /class="([^"]*)"/.exec(openTag)![1].split(" ");

    // Player, Stroke, Spin: the trigger is transparent at rest, and the box
    // comes back on hover, keyboard focus and an open menu — the boxed
    // variant's exact border and ground, the open menu's blue.
    for (const field of ["player", "stroke", "spin"]) {
      const trigger = classes(tag(lit, `aria-label="Shot 4 ${field}"`));
      for (const want of [
        "border-transparent",
        "bg-transparent",
        "hover:border-white/20",
        "hover:bg-white/[0.14]",
        "focus-visible:border-white/20",
        "focus-visible:bg-white/[0.08]",
        "aria-expanded:border-[var(--blue)]",
        "aria-expanded:bg-white/[0.08]",
        "duration-150",
        "motion-reduce:transition-none",
        // Brighter than a resting row's words: these can be edited.
        "text-white/90",
        // The same geometry, so nothing shifts when the box shows.
        "-ml-[5px]",
        "w-[calc(100%+7px)]",
        "h-[26px]",
      ]) {
        expect(trigger, `${field}: ${want}`).toContain(want);
      }
      // No box at rest.
      expect(trigger, field).not.toContain("border-white/20");
      expect(trigger, field).not.toContain("bg-white/[0.08]");
      expect(trigger, field).not.toContain("text-white");
    }

    // Time: the field's box, transparent at rest; hover (unless focused, so it
    // never covers the blue), focus-within (the input is focused for as long
    // as a draft is typed) and an invalid draft bring it back.
    for (const label of ["Shot 4 time"]) {
      const at = lit.indexOf(`aria-label="${label}"`);
      expect(at, label).toBeGreaterThan(-1);
      const input = lit.slice(lit.lastIndexOf("<input", at));
      const wrapperAt = lit.lastIndexOf("<span", lit.lastIndexOf("<input", at));
      const wrapper = classes(
        lit.slice(wrapperAt, lit.indexOf(">", wrapperAt)),
      );
      for (const want of [
        "border-transparent",
        "bg-transparent",
        "not-focus-within:hover:border-white/20",
        "hover:bg-white/[0.08]",
        "focus-within:border-[var(--blue)]",
        "focus-within:bg-white/[0.08]",
        "data-[invalid]:focus-within:border-[var(--danger)]",
        "data-[invalid]:bg-white/[0.08]",
        "duration-150",
        "motion-reduce:transition-none",
        "-ml-[4px]",
        "w-[calc(100%+9px)]",
      ]) {
        expect(wrapper, `${label}: ${want}`).toContain(want);
      }
      expect(wrapper, label).not.toContain("border-white/20");
      expect(wrapper, label).not.toContain("bg-white/[0.08]");
      const inputClasses = classes(input.slice(0, input.indexOf(">") + 1));
      expect(inputClasses, label).toContain("text-white/90");
      expect(inputClasses, label).not.toContain("text-white");
    }

    // The direction is derived, not an editor: no editor's ink.
    expect(tag(lit, 'data-calculated="placement"')).not.toContain(
      "text-white/90",
    );
  });

  test("the boxed field is unchanged for any editor not asked to be quiet", () => {
    const { SelectEditor, TextEditor } = createLoader().load(
      "src/components/admin/labels/label-cells.tsx",
    ) as {
      SelectEditor: (props: Record<string, unknown>) => React.ReactElement;
      TextEditor: (props: Record<string, unknown>) => React.ReactElement;
    };
    const classes = (openTag: string) =>
      /class="([^"]*)"/.exec(openTag)![1].split(" ");

    const select = classes(
      tag(
        renderToStaticMarkup(
          React.createElement(SelectEditor, {
            label: "Game type",
            value: "a",
            options: [{ value: "a", label: "A" }],
            onChange: noop,
          }),
        ),
        'aria-label="Game type"',
      ),
    );
    for (const want of [
      "border-white/20",
      "bg-white/[0.08]",
      "text-white",
      "hover:bg-white/[0.14]",
      "aria-expanded:border-[var(--blue)]",
    ]) {
      expect(select, want).toContain(want);
    }
    expect(select).not.toContain("border-transparent");
    expect(select).not.toContain("text-white/90");

    const field = renderToStaticMarkup(
      React.createElement(TextEditor, {
        label: "Time",
        text: "1:00.0",
        parse: (t: string) => t,
        onCommit: noop,
      }),
    );
    const box = classes(tag(field, "<span"));
    for (const want of [
      "border-white/20",
      "bg-white/[0.08]",
      "focus-within:border-[var(--blue)]",
    ]) {
      expect(box, want).toContain(want);
    }
    expect(box).not.toContain("border-transparent");
    const input = classes(tag(field, "<input"));
    expect(input).toContain("text-white");
    expect(input).not.toContain("text-white/90");
  });

  test("times read on the playing file's clock, not the analysis clock", () => {
    // The vendor's trimmed copy starts at the job's `start_time_seconds`
    // (Gimena v Vicente: 852.08), so every stored time sits that far ahead of
    // the player. 940 here: the fault at 950.2 is 0:10.2 in the player.
    const untrimmed = renderWell();
    expect(shotRow(untrimmed, "w-fault")).toContain("15:50.2");

    const html = renderWell({ fileOffset: 940 });
    expect(shotRow(html, "w-fault")).toContain(
      'aria-label="Shot 1 time: 0:10.2"',
    );
    expect(shotRow(html, "w-lit")).toContain(
      'aria-label="Shot 4 time: 0:20.3"',
    );
    expect(html).not.toContain("15:50.2");
    // The tombstone's Undo names the same clock.
    expect(html).toContain("Undo delete shot at 0:19.6");

    // The editor takes the player's time and stores the analysis clock's.
    const all = elements(
      well().BlackShotsWell({
        point: rally(),
        edit: wellEdit({ fileOffset: 852.0812548480718 }),
      }),
    );
    const editor = all.find(
      (el) => el.props.label === "Shot 3 time" && "parse" in el.props,
    )!;
    const parse = editor.props.parse as (text: string) => unknown;
    expect(parse("0:01.7")).toBe(853.781);
    expect(parse("")).toBeNull();
    expect(parse("abc")).toBeUndefined();
  });

  test("a click selects the stroke, and each editor sends its patch", () => {
    const patches: [string, unknown][] = [];
    const selected: string[] = [];
    const { BlackShotsWell } = well();
    const all = elements(
      BlackShotsWell({
        point: rally(),
        edit: wellEdit({
          onPatchShot: (id: string, patch: unknown) =>
            patches.push([id, patch]),
          onSelectShot: (id: string, target?: string) =>
            selected.push(target ? `${id}:${target}` : id),
        }),
      }),
    );

    const row = all.find((el) => el.props["data-shot-id"] === "w-return");
    (row!.props.onClick as () => void)();
    expect(selected).toEqual(["w-return"]);

    const commit = (label: string, value: unknown) => {
      const input = all.find(
        (el) => el.props.label === label && "parse" in el.props,
      );
      expect(input, label).toBeDefined();
      (input!.props.onCommit as (v: unknown) => void)(value);
    };
    const pick = (label: string, value: string) => {
      const editor = all.find(
        (el) =>
          el.props.label === label &&
          "options" in el.props &&
          // The editor, not the cell that mounts it.
          !("text" in el.props),
      );
      expect(editor, label).toBeDefined();
      (editor!.props.onChange as (v: string) => void)(value);
    };

    commit("Shot 3 time", 959.4);
    pick("Shot 3 player", "p2");
    pick("Shot 3 stroke", "backhand");
    pick("Shot 3 spin", "topspin");
    expect(patches).toEqual([
      ["w-return", { video_time: 959.4 }],
      ["w-return", { hitter: "p2" }],
      ["w-return", { stroke: "backhand" }],
      ["w-return", { spin: "topspin" }],
    ]);
  });

  test("a click selects and seeks; a keyboard focus selects without seeking", () => {
    const calls: unknown[][] = [];
    const exits: string[] = [];
    const rowOf = (selectedShotId: string | null = null) => {
      const all = elements(
        well().BlackShotsWell({
          point: rally(),
          edit: wellEdit({
            selectedShotId,
            onSelectShot: (...args: unknown[]) => calls.push(args),
            onExitReview: () => exits.push("exit"),
          }),
        }),
      );
      const row = all.find((el) => el.props["data-shot-id"] === "w-return")!;
      return {
        click: () => (row.props.onClick as () => void)(),
        focus: () => (row.props.onFocus as () => void)(),
        press: () => (row.props.onPointerDown as () => void)(),
      };
    };

    // A click: the stroke alone, so the console's `selectShot` seeks.
    rowOf().click();
    expect(calls).toEqual([["w-return"]]);
    // Tab into a cell: selected, the film left where it is.
    calls.length = 0;
    rowOf().focus();
    expect(calls).toEqual([["w-return", undefined, { seek: false }]]);
    // A press focuses a cell before its click: that focus is the click's
    // selection and seeks, once. The click then lands on the row selected,
    // so it makes no second seek and cancels nothing.
    calls.length = 0;
    const pressed = rowOf();
    pressed.press();
    pressed.focus();
    expect(calls).toEqual([["w-return"]]);
    rowOf("w-return").click();
    expect(calls).toEqual([["w-return"]]);
    expect(exits).toEqual(["exit"]);
    // The press is spent: the next keyboard focus does not seek.
    calls.length = 0;
    rowOf().focus();
    expect(calls).toEqual([["w-return", undefined, { seek: false }]]);
  });

  test("a click on the time cell selects the row and leaves the film where it is", () => {
    const calls: unknown[][] = [];
    const rowOf = (selectedShotId: string | null = null) => {
      const all = elements(
        well().BlackShotsWell({
          point: rally(),
          edit: wellEdit({
            selectedShotId,
            onSelectShot: (...args: unknown[]) => calls.push(args),
          }),
        }),
      );
      const row = all.find((el) => el.props["data-shot-id"] === "w-return")!;
      const rowIndex = all.indexOf(row);
      // The row's own time cell: the first quiet wrapper after the row.
      const time = all
        .slice(rowIndex)
        .find((el) => "data-select-quiet" in el.props)!;
      type Handler = (event?: unknown) => void;
      const on = (el: typeof row) =>
        el.props as unknown as Record<
          "onClick" | "onFocus" | "onPointerDown",
          Handler
        >;
      return { row: on(row), time: on(time), timeElement: time };
    };
    let stopped = 0;
    const stop = { stopPropagation: () => stopped++ };

    // The click: selected without a seek, and it goes no further — the row's
    // seeking click never sees it.
    rowOf().time.onClick(stop);
    expect(calls).toEqual([["w-return", undefined, { seek: false }]]);
    expect(stopped).toBe(1);
    // The cell holds the time editor.
    const { timeElement } = rowOf();
    expect(
      elements(timeElement).some(
        (el) => el.props.label === "Shot 3 time" && "parse" in el.props,
      ),
    ).toBe(true);

    // A press on the time cell is not a seeking press: the focus it gives
    // the cell selects without a seek too.
    calls.length = 0;
    const inTime = {
      closest: (selector: string) =>
        selector === "[data-select-quiet]" ? {} : null,
    };
    const pressed = rowOf();
    pressed.row.onPointerDown({ target: inTime });
    pressed.row.onFocus();
    expect(calls).toEqual([["w-return", undefined, { seek: false }]]);

    // Any other cell still seeks: a press there, its focus, then the click.
    calls.length = 0;
    const elsewhere = { closest: () => null };
    const other = rowOf();
    other.row.onPointerDown({ target: elsewhere });
    other.row.onFocus();
    expect(calls).toEqual([["w-return"]]);
    calls.length = 0;
    rowOf().row.onClick();
    expect(calls).toEqual([["w-return"]]);
  });

  test("the tray: only under the selected row, and only where the console writes", () => {
    const html = renderWell({ selectedShotId: "w-return" });
    // One tray in the well, under the selected stroke.
    expect(count(html, /data-shot-tray=""/g)).toBe(1);
    const edited = shotRow(html, "w-return");
    const tray = tag(edited, "data-shot-tray");
    expect(tray).toContain('role="group"');
    expect(tray).toContain('aria-label="Shot 3 actions"');
    // Below the row, after its every cell: it covers nothing.
    expect(edited.indexOf("data-shot-tray")).toBeGreaterThan(
      edited.indexOf("data-calculated"),
    );
    expect(edited.indexOf("data-shot-tray")).toBeGreaterThan(
      edited.indexOf('aria-label="Shot 3 landed at'),
    );
    // Split · Add · Reset, a spacer, then Delete last.
    const keys = [...edited.matchAll(/data-shot-action="(\w+)"/g)].map(
      (m) => m[1],
    );
    expect(keys).toEqual(["split", "add", "reset", "delete"]);
    const spacer = edited.indexOf("data-shot-tray-spacer");
    expect(spacer).toBeGreaterThan(edited.indexOf('data-shot-action="reset"'));
    expect(spacer).toBeLessThan(edited.indexOf('data-shot-action="delete"'));
    // Each a real button, named for the stroke.
    for (const [key, label] of [
      ["split", "Split point at shot 3"],
      ["add", "Add shot after shot 3"],
      ["reset", "Reset shot 3"],
      ["delete", "Delete shot 3"],
    ]) {
      const button = tag(edited, `data-shot-action="${key}"`);
      expect(button).toMatch(/^<button type="button"/);
      expect(button).toContain(`aria-label="${label}"`);
    }
    expect(tag(edited, 'data-shot-action="reset"')).toContain(
      'aria-keyshortcuts="R"',
    );
    // The keys the console already takes, on the buttons as in Check match.
    expect(tag(edited, 'data-shot-action="split"')).toContain(
      'aria-keyshortcuts="X"',
    );
    expect(tag(edited, 'data-shot-action="add"')).toContain(
      'aria-keyshortcuts="A"',
    );
    expect(tag(edited, 'data-shot-action="delete"')).toContain(
      'aria-keyshortcuts="Backspace"',
    );
    // Delete a step quieter than the others, and the one that never gives way.
    expect(tag(edited, 'data-shot-action="delete"')).toContain("text-white/55");
    expect(tag(edited, 'data-shot-action="delete"')).toContain("shrink-0");
    expect(tag(edited, 'data-shot-action="add"')).toContain("text-white/70");
    expect(tag(edited, 'data-shot-action="add"')).toContain("min-w-0");
    expect(
      text(
        edited.slice(
          edited.lastIndexOf("<div", edited.indexOf("data-shot-tray")),
        ),
      ),
    ).toBe("Split here X Add shot A Reset shot R Delete delete");
    // No In · Out · Net toggle: the call is the Result cell's menu now.
    expect(edited).not.toContain("data-shot-call");

    // The selected row's number is the number, never swapped for a trigger.
    const lane = edited.indexOf("data-shot-number");
    expect(edited.slice(lane)).toMatch(
      /^data-shot-number=""[^>]*><span[^>]*>3</,
    );
    expect(tag(edited, "data-shot-number")).not.toContain("opacity");
    expect(html).not.toContain("data-shot-menu");
    expect(html).not.toContain("data-shot-lane");
    expect(html).not.toContain("data-shot-actions");

    // A row at rest (or under the pointer): its number and its wash, no tray
    // and nothing that waits for hover.
    const kept = shotRow(html, "w-lit");
    expect(kept).not.toContain("data-shot-tray");
    expect(kept).not.toContain("data-shot-action");
    expect(kept).not.toContain("group-hover/row:opacity");
    expect(tag(kept, 'data-row="shot"')).toContain("hover:bg-white/[0.06]");
    expect(renderWell({})).not.toContain("data-shot-tray");

    // Read-only, or with no operations: no tray, though the row is selected.
    for (const frozen of [
      renderWell({ selectedShotId: "w-return" }, false),
      renderWell({ selectedShotId: "w-return", operations: undefined }),
    ]) {
      expect(frozen).toContain('data-selected=""');
      expect(frozen).not.toContain("data-shot-tray");
      expect(frozen).not.toContain("data-shot-action");
      expect(frozen).not.toMatch(/aria-label="Shot \d+ actions"/);
    }

    // A tombstone selected: never a tray.
    expect(renderWell({ selectedShotId: "w-gone" })).not.toContain(
      "data-shot-tray",
    );
  });

  test("each tray button asks the console, and none selects the row", () => {
    const asked: unknown[][] = [];
    const selected: string[] = [];
    const { BlackShotRow } = createLoader().load(WELL) as {
      BlackShotRow: (props: Record<string, unknown>) => React.ReactElement;
    };
    const point = rally();
    const row = BlackShotRow({
      shot: point.shots.find((s) => s.id === "w-return"),
      number: 3,
      point,
      pointNumber: 7,
      edit: wellEdit({
        selectedShotId: "w-return",
        onSelectShot: (id: string) => selected.push(id),
        operations: {
          ...OPERATIONS,
          onSplitPoint: (...args: unknown[]) => asked.push(["split", ...args]),
          onAddShot: (...args: unknown[]) => asked.push(["add", ...args]),
          onAskDeleteShot: (...args: unknown[]) =>
            asked.push(["delete", ...args]),
          onAskResetShot: (...args: unknown[]) =>
            asked.push(["reset", ...args]),
        },
      }),
    });
    const event = { stopPropagation: () => asked.push(["stopped"]) };
    // A click anywhere in the tray stops there.
    const tray = findByProp(row, "data-shot-tray", ["ShotTray"]);
    expect(tray).not.toBeNull();
    expect(tray!.props.role).toBe("group");
    (tray!.props.onClick as (e: unknown) => void)(event);
    // Its buttons, in order, each stopping the click and asking once.
    const buttons = trayButtons(row);
    expect(buttons.map((b) => b.key)).toEqual([
      "split",
      "add",
      "reset",
      "delete",
    ]);
    for (const button of buttons) button.click(event);
    // The pencil in the marks slot is the same ask as the tray's Reset.
    const pencil = findByProp(row, "data-reset-pencil", ["PencilMark"]);
    expect(pencil).not.toBeNull();
    (pencil!.props.onClick as (e: unknown) => void)(event);
    expect(asked).toEqual([
      ["stopped"],
      ["stopped"],
      ["split", "p-well", "w-return"],
      ["stopped"],
      ["add", "p-well", "w-return"],
      ["stopped"],
      ["reset", "w-return", 3, 7],
      ["stopped"],
      ["delete", "w-return", 3, 7],
      ["stopped"],
      ["reset", "w-return", 3, 7],
    ]);
    expect(selected).toEqual([]);

    // Not selected: the same row has no tray at all.
    const rest = BlackShotRow({
      shot: point.shots.find((s) => s.id === "w-return"),
      number: 3,
      point,
      pointNumber: 7,
      edit: wellEdit({}),
    });
    expect(findByProp(rest, "data-shot-tray", ["ShotTray"])).toBeNull();
    expect(trayButtons(rest)).toEqual([]);
  });

  test("the tray's actions run on a click, never on a double click's second", () => {
    const { ShotTray } = createLoader().load(WELL) as {
      ShotTray: (props: Record<string, unknown>) => React.ReactElement;
    };
    let ran = 0;
    const tray = ShotTray({
      number: 3,
      actions: [
        { key: "add", label: "Add shot", ariaLabel: "Add", run: () => ran++ },
      ],
    });
    const add = elements(tray).find(
      (element) => element.props["data-shot-action"] === "add",
    )!;
    const click = (detail: number) =>
      (add.props.onClick as (e: unknown) => void)({
        detail,
        stopPropagation: () => {},
      });
    click(2);
    expect(ran).toBe(0);
    click(1);
    // The keyboard's own click counts none.
    click(0);
    expect(ran).toBe(2);
  });

  test("a missing spin or stroke is picked in the tray: one click writes it, and never selects the row", () => {
    const { BlackShotRow } = createLoader().load(WELL) as {
      BlackShotRow: (props: Record<string, unknown>) => React.ReactElement;
    };
    const point = rally();
    const selected: string[] = [];
    const press = (
      over: Record<string, unknown>,
      value: string,
      detail = 1,
    ) => {
      const patched: unknown[][] = [];
      const row = BlackShotRow({
        shot: { ...point.shots.find((s) => s.id === "w-return"), ...over },
        number: 3,
        point,
        pointNumber: 7,
        edit: wellEdit({
          selectedShotId: "w-return",
          onSelectShot: (id: string) => selected.push(id),
          onPatchShot: (...args: unknown[]) => patched.push(args),
          operations: OPERATIONS,
        }),
      });
      const button = elements(row).find(
        (element) =>
          typeof element.type === "function" &&
          element.props["data-shot-choice"] === value,
      );
      let stopped = 0;
      (button!.props.onClick as (e: unknown) => void)({
        detail,
        stopPropagation: () => (stopped += 1),
      });
      expect(stopped).toBe(1);
      return { patched, tray: trayButtons(row).map((b) => b.key) };
    };
    // Add stays beside four spins; five strokes leave room for Delete alone.
    expect(press({ stroke: "forehand", spin: null }, "topspin")).toEqual({
      patched: [["w-return", { spin: "topspin" }]],
      tray: ["add", "delete"],
    });
    const stroke = press({ stroke: null, spin: null }, "backhand_volley");
    expect(stroke.tray).toEqual(["delete"]);
    expect(stroke.patched[0][0]).toBe("w-return");
    expect(stroke.patched[0][1]).toMatchObject({ stroke: "backhand_volley" });
    // A double click's second click: by then the spins stand where it was.
    const double = press({ stroke: "forehand", spin: null }, "topspin", 2);
    expect(double.patched).toEqual([]);
    expect(selected).toEqual([]);
  });

  test("an override from the Result menu writes the call alone: the landing stays", () => {
    const { shotResultPatch } = createLoader().load(WELL) as {
      shotResultPatch: (
        value: string | null,
        derived?: string | null,
      ) => unknown;
    };
    // An override is flagged the labeller's call, so it outranks the landing
    // even where it equals the vendor's seed.
    for (const value of ["out", "in", "net"]) {
      expect(shotResultPatch(value, null)).toEqual({
        result: value,
        result_called: true,
      });
    }
    // The menu's first item, what the landing reads, hands the call back.
    expect(shotResultPatch("in", "in")).toEqual({
      result: "in",
      result_called: false,
    });
    expect(shotResultPatch("net", "in")).toEqual({
      result: "net",
      result_called: true,
    });
    // Read-only: a selected row has no tray, and its result no trigger.
    const frozen = renderWell({ selectedShotId: "w-return" }, false);
    expect(frozen).not.toContain("data-shot-call");
    expect(frozen).not.toContain('aria-haspopup="menu"');
  });

  test("the tray's actions come and go with their conditions", () => {
    const added: [string, string | null][] = [];
    const { BlackShotRow, shotTrayActions } = createLoader().load(WELL) as {
      BlackShotRow: (props: Record<string, unknown>) => React.ReactElement;
      shotTrayActions: (args: Record<string, unknown>) => {
        key: string;
        label: string;
        ariaLabel: string;
        run: () => void;
      }[];
    };
    const point = rally();
    const lit = point.shots.find((s) => s.id === "w-lit")!;
    const edited = point.shots.find((s) => s.id === "w-return")!;
    const operations = {
      ...OPERATIONS,
      onAddShot: (pointId: string, after: string | null) =>
        added.push([pointId, after]),
    };
    const keys = (shot: LabelShot, withPoint: boolean) =>
      shotTrayActions({
        shot,
        number: 4,
        point: withPoint ? point : undefined,
        pointNumber: 7,
        operations,
      }).map((action) => action.key);
    // Seeded and edited: all four.
    expect(keys(edited, true)).toEqual(["split", "add", "reset", "delete"]);
    // A kept stroke: no Reset, so Add sits between Split and Delete.
    expect(keys(lit, true)).toEqual(["split", "add", "delete"]);
    // No point to split or add to: Reset and Delete alone.
    expect(keys(edited, false)).toEqual(["reset", "delete"]);
    expect(keys(lit, false)).toEqual(["delete"]);

    // The rendered tray follows the same list.
    const litRow = BlackShotRow({
      shot: lit,
      number: 4,
      point,
      pointNumber: 7,
      edit: wellEdit({ selectedShotId: "w-lit", operations }),
    });
    const buttons = trayButtons(litRow);
    expect(buttons.map((b) => [b.key, b.label, b.ariaLabel])).toEqual([
      ["split", "Split here", "Split point at shot 4"],
      ["add", "Add shot", "Add shot after shot 4"],
      ["delete", "Delete", "Delete shot 4"],
    ]);
    buttons.find((b) => b.key === "add")!.click({ stopPropagation: () => {} });
    // The well's own Add shot, placed after this stroke rather than at the end.
    expect(added).toEqual([["p-well", "w-lit"]]);
    const noPoint = BlackShotRow({
      shot: lit,
      number: 4,
      pointNumber: 7,
      edit: wellEdit({ selectedShotId: "w-lit", operations }),
    });
    expect(trayButtons(noPoint).map((b) => b.key)).toEqual(["delete"]);

    // A reviewer in the film room (tray B, 2026-12-16): Split on the left,
    // Delete alone at the right edge, and no Add shot.
    const reviewerRow = BlackShotRow({
      shot: lit,
      number: 4,
      point,
      pointNumber: 7,
      edit: wellEdit({
        selectedShotId: "w-lit",
        operations,
        permissions: USER_REVIEW_ACTIONS,
      }),
    });
    expect(trayButtons(reviewerRow).map((b) => b.key)).toEqual([
      "split",
      "add",
      "delete",
    ]);

    // Where the console cannot write, no tray and no Add shot row either.
    for (const html of [
      renderWell({ selectedShotId: "w-lit", operations: undefined }),
      renderWell({ selectedShotId: "w-lit" }, false),
    ]) {
      expect(html).not.toContain("data-shot-tray");
      expect(html).not.toContain("data-add-shot");
    }
  });
  test("the error toggle: on a missed last stroke alone, after Reset and before Delete, saying the stored kind", () => {
    /** The frame's rally, its last stroke (edited, so it can reset) missed. */
    const errorRally = (fields: Partial<LabelPoint> = {}): LabelPoint => {
      const base = rally();
      return {
        ...base,
        winner: "p1",
        ending: "error",
        endedBy: "p2",
        shots: base.shots.map((s) =>
          s.id === "w-lit"
            ? {
                ...s,
                result: "out",
                landingY: 25,
                status: "edited",
                seed: {
                  hitter: "p2",
                  stroke: "backhand",
                  result: "in",
                  spin: "flat",
                  contact_x: -0.31,
                  contact_y: -1.82,
                  landing_x: -1.23,
                  landing_y: 19.59,
                  video_time: 960.3,
                },
              }
            : s,
        ),
        ...fields,
      };
    };
    const render = (
      point: LabelPoint,
      overrides: Record<string, unknown>,
      editable = true,
    ) =>
      renderToStaticMarkup(
        React.createElement(well().BlackShotsWell, {
          point,
          edit: wellEdit(overrides, editable),
        }),
      );

    const html = render(errorRally(), { selectedShotId: "w-lit" });
    const row = shotRow(html, "w-lit");
    expect(count(html, /data-error-kind=/g)).toBe(1);
    // Reset shot, the toggle, the spacer, then Delete shot.
    const toggle = row.indexOf("data-error-kind=");
    expect(row.indexOf('data-shot-action="reset"')).toBeGreaterThan(-1);
    expect(toggle).toBeGreaterThan(row.indexOf('data-shot-action="reset"'));
    expect(row.indexOf("data-shot-tray-spacer")).toBeGreaterThan(toggle);
    expect(
      text(row.slice(row.lastIndexOf("<div", row.indexOf("data-shot-tray")))),
    ).toBe("Split here X Add shot A Reset shot R Error type E Delete delete");
    const button = tag(row, 'data-error-kind=""');
    expect(button).toMatch(/^<button type="button"/);
    expect(button).toContain('aria-label="Shot 4: mark the error forced"');
    expect(button).toContain('aria-keyshortcuts="E"');
    // The key hint: the same keycap Check match draws.
    expect(row).toMatch(/<kbd[^>]*bg-white\/\[0\.08\][^>]*>E<\/kbd>/);

    // Marked, it says the stored kind.
    for (const [kind, word] of [
      ["forced", "Forced"],
      ["unforced", "Unforced"],
    ] as const) {
      const marked = shotRow(
        render(errorRally({ errorKind: kind }), { selectedShotId: "w-lit" }),
        "w-lit",
      );
      expect(text(marked)).toContain(`Reset shot R ${word} E Delete`);
      expect(tag(marked, `data-error-kind="${kind}"`)).toContain(
        `aria-label="Shot 4: ${kind} error. Switch it"`,
      );
    }

    // Any other stroke of the same point: the tray, no toggle.
    const earlier = render(errorRally(), { selectedShotId: "w-return" });
    expect(earlier).toContain("data-shot-tray");
    expect(earlier).not.toContain("data-error-kind");
    // The same stroke on a point it won (a winner): no toggle, even with a
    // kind still stored from before.
    const won = rally();
    for (const point of [won, { ...won, errorKind: "forced" as const }]) {
      const html = render(point, { selectedShotId: "w-lit" });
      expect(html).toContain("data-shot-tray");
      expect(html).not.toContain("data-error-kind");
    }
    // Read-only, or nothing to write the point with: no toggle.
    expect(
      render(errorRally(), { selectedShotId: "w-lit" }, false),
    ).not.toContain("data-error-kind");
    expect(
      render(errorRally(), {
        selectedShotId: "w-lit",
        onPatchPoint: undefined,
      }),
    ).not.toContain("data-error-kind");
  });

  test("the error toggle moves the kind on: forced, unforced, forced", () => {
    const { BlackShotRow } = createLoader().load(WELL) as {
      BlackShotRow: (props: Record<string, unknown>) => React.ReactElement;
    };
    for (const [stored, next] of [
      [null, "forced"],
      ["forced", "unforced"],
      ["unforced", "forced"],
    ] as const) {
      const patched: [string, unknown][] = [];
      const base = rally();
      const point = {
        ...base,
        winner: "p1" as const,
        ending: "error" as const,
        endedBy: "p2" as const,
        errorKind: stored,
        shots: base.shots.map((s) =>
          s.id === "w-lit" ? { ...s, result: "out" as const } : s,
        ),
      };
      const row = BlackShotRow({
        shot: point.shots.find((s) => s.id === "w-lit"),
        number: 4,
        point,
        pointNumber: 7,
        edit: wellEdit({
          selectedShotId: "w-lit",
          onPatchPoint: (id: string, patch: unknown) =>
            patched.push([id, patch]),
        }),
      });
      const buttons = elements(row).filter(
        (element) =>
          typeof element.type === "function" &&
          "data-error-kind" in element.props,
      );
      expect(buttons).toHaveLength(1);
      let stopped = 0;
      const click = (detail: number) =>
        (buttons[0].props.onClick as (e: unknown) => void)({
          detail,
          stopPropagation: () => (stopped += 1),
        });
      // A double click on the spin that stood here marks nothing.
      click(2);
      expect(patched).toEqual([]);
      click(1);
      expect(patched).toEqual([["p-well", { error_kind: next }]]);
      // Neither click reaches the row under it.
      expect(stopped).toBe(2);
    }
  });

  test("while the rail asks forced or unforced: no tray, the question, and the shots before the last two step back", () => {
    const base = rally();
    const live = base.shots.filter((s) => s.status !== "deleted");
    const first = live[0];
    // Three earlier strokes ahead of the miss and the one before it.
    const point = {
      ...base,
      winner: "p1" as const,
      ending: "error" as const,
      endedBy: "p2" as const,
      shots: [
        first,
        ...["x-1", "x-2", "x-3"].map((id, i) => ({
          ...first,
          id,
          shotIndex: i + 1,
          stroke: "forehand" as const,
          hitter: i % 2 === 0 ? ("p2" as const) : ("p1" as const),
          videoTime: (first.videoTime ?? 0) + (i + 1) / 10,
        })),
        {
          ...live.at(-1)!,
          id: "x-miss",
          shotIndex: 9,
          result: "out" as const,
        },
      ],
    } as LabelPoint;
    const draw = (errorAskedShotId: string | null, errorWalking = true) =>
      renderToStaticMarkup(
        React.createElement(well().BlackShotsWell, {
          point,
          edit: wellEdit({
            selectedShotId: "x-miss",
            errorAskedShotId,
            errorWalking: errorWalking && errorAskedShotId !== null,
          }),
          inline: errorAskedShotId
            ? {
                afterShotId: "x-miss",
                node: React.createElement("i", { "data-asked": "" }),
              }
            : null,
        }),
      );
    const asked = draw("x-miss");
    expect(asked).toContain('data-asked=""');
    expect(asked).not.toContain("data-shot-tray");
    expect(asked).not.toContain("data-review-inline-wash");
    expect(count(asked, /data-shot-id="/g)).toBe(5);
    // Every shot but the miss and the one before it.
    expect(count(asked, /data-earlier=""/g)).toBe(3);
    for (const id of ["x-3", "x-miss"]) {
      expect(tag(asked, `data-shot-id="${id}"`)).not.toContain("data-earlier");
    }
    // Come back to by hand: still asked, nothing dimmed.
    const byHand = draw("x-miss", false);
    expect(byHand).toContain('data-asked=""');
    expect(byHand).not.toContain("data-earlier");
    const plain = draw(null);
    expect(plain).toContain("data-shot-tray");
    expect(plain).not.toContain("data-earlier");
    expect(count(plain, /data-shot-id="/g)).toBe(5);
  });

  test("a stroke the labeller added and then deleted leaves no row", () => {
    const { BlackShotsWell } = well();
    const point = rally();
    const withdrawn = {
      ...point,
      shots: point.shots.map((s) =>
        s.id === "w-gone" ? { ...s, statusBeforeDelete: "added" as const } : s,
      ),
    };
    const html = renderToStaticMarkup(
      React.createElement(BlackShotsWell, {
        point: withdrawn,
        edit: wellEdit({}),
      }),
    );
    expect(html).not.toContain('data-tombstone-id="w-gone"');
  });

  test("a deleted stroke is one line, with Undo", () => {
    const restored: string[] = [];
    const operations = {
      ...OPERATIONS,
      onRestoreShot: (id: string) => restored.push(id),
    };
    const html = renderWell({ operations });
    const at = html.indexOf('data-tombstone-id="w-gone"');
    const line = html.slice(
      html.lastIndexOf("<div", at),
      html.indexOf('<div data-row="shot"', at),
    );
    const open = tag(line, "data-tombstone-id");
    expect(open).toContain('data-row="deleted-shot"');
    expect(text(line)).toMatch(/^– Deleted shot( · .+)? Undo$/);
    const undo = tag(line, "data-undo-delete");
    expect(undo).toMatch(/aria-label="Undo delete shot( at [\d:.]+)?"/);

    // Undo asks for the restore, and is not a row click.
    const { BlackDeletedShot } = createLoader().load(WELL) as {
      BlackDeletedShot: (props: Record<string, unknown>) => React.ReactElement;
    };
    const gone = rally().shots.find((s) => s.id === "w-gone");
    const tree = BlackDeletedShot({
      shot: gone,
      edit: wellEdit({ operations }),
    });
    const button = (
      React.Children.toArray(
        (tree.props as { children: React.ReactNode }).children,
      ) as React.ReactElement<Record<string, unknown>>[]
    ).at(-1)!;
    const rendered = (button.type as (p: unknown) => React.ReactElement)(
      button.props,
    ) as React.ReactElement<Record<string, unknown>>;
    let stopped = 0;
    (rendered.props.onClick as (e: unknown) => void)({
      stopPropagation: () => (stopped += 1),
    });
    expect(restored).toEqual(["w-gone"]);
    expect(stopped).toBe(1);

    // Read-only, or with nothing to ask: the line, no Undo.
    for (const frozen of [
      renderWell({}, false),
      renderWell({ operations: undefined }),
    ]) {
      expect(frozen).toContain('data-tombstone-id="w-gone"');
      expect(frozen).not.toContain("data-undo-delete");
    }
  });

  test("a trailing run of strokes removed as dead balls after the point: Undo N from each but the last puts the run back in one call", () => {
    const { BlackShotsWell, deadBallRunStart } = well() as unknown as {
      BlackShotsWell: React.ComponentType<Record<string, unknown>>;
      deadBallRunStart: (shots: LabelShot[]) => number;
    };
    const dead = (id: string, videoTime: number) =>
      shot(id, {
        hitter: "p1",
        stroke: "forehand",
        status: "deleted",
        statusBeforeDelete: "kept",
        deleteReason: "dead_ball_after_point",
        videoTime,
      });
    const base = rally();
    const point = {
      ...base,
      shots: [
        ...base.shots,
        dead("w-d1", 970),
        dead("w-d2", 971),
        dead("w-d3", 972),
      ],
    };
    // The run is the last three rows; w-gone, before a live row and with
    // another reason, is not in it.
    expect(deadBallRunStart(point.shots)).toBe(base.shots.length);
    expect(deadBallRunStart(base.shots)).toBe(base.shots.length);
    // A double fault's tail, hit after the fault, is a run the same way.
    const afterFault = {
      ...point,
      shots: point.shots.map((s) =>
        s.id.startsWith("w-d")
          ? { ...s, deleteReason: "dead_ball_after_fault" as const }
          : s,
      ),
    };
    expect(deadBallRunStart(afterFault.shots)).toBe(base.shots.length);

    const restored: unknown[][] = [];
    const single: string[] = [];
    const edit = wellEdit({
      operations: {
        ...OPERATIONS,
        onRestoreShot: (id: string) => single.push(id),
      },
      onRestoreShots: (...args: unknown[]) => restored.push(args),
    });
    const html = renderToStaticMarkup(
      React.createElement(BlackShotsWell, { point, edit }),
    );
    const undoOf = (id: string) => {
      const at = html.indexOf(`data-tombstone-id="${id}"`);
      const line = html.slice(at, html.indexOf("</button>", at));
      return [
        tag(line, "data-undo-delete"),
        text(line.slice(line.lastIndexOf(">") + 1)),
      ];
    };
    expect(undoOf("w-d1")[0]).toContain('data-undo-count="3"');
    expect(undoOf("w-d1")[0]).toContain(
      'aria-label="Undo delete of the 3 shots after the point"',
    );
    expect(undoOf("w-d1")[1]).toBe("Undo 3");
    expect(undoOf("w-d2")[0]).toContain('data-undo-count="2"');
    expect(undoOf("w-d2")[1]).toBe("Undo 2");
    // The last of the run, and w-gone outside it: the plain Undo.
    expect(undoOf("w-d3")[0]).not.toContain("data-undo-count");
    expect(undoOf("w-d3")[1]).toBe("Undo");
    expect(undoOf("w-gone")[1]).toBe("Undo");

    // Undo 3 asks for the whole run at once, on the point; Undo on the
    // last row is the single restore.
    const tree = elements(React.createElement(BlackShotsWell, { point, edit }));
    const clickUndo = (id: string) => {
      const row = tree.find((e) => e.props["data-tombstone-id"] === id)!;
      const button = elements(row.props.children).find(
        (e) => "data-undo-delete" in e.props,
      )!;
      (button.props.onClick as (e: unknown) => void)({
        stopPropagation: noop,
      });
    };
    clickUndo("w-d1");
    clickUndo("w-d3");
    expect(restored).toEqual([["p-well", ["w-d1", "w-d2", "w-d3"]]]);
    expect(single).toEqual(["w-d3"]);

    // With no batched restore to call, every row keeps its own Undo.
    const alone = renderToStaticMarkup(
      React.createElement(BlackShotsWell, {
        point,
        edit: wellEdit({ onRestoreShots: undefined }),
      }),
    );
    expect(alone).not.toContain("data-undo-count");
    expect(count(alone, /data-undo-delete/g)).toBe(4);
    // A live row after the tombstones, or another reason among them, ends
    // the run before it starts.
    const broken = {
      ...point,
      shots: [
        ...point.shots.slice(0, -1),
        { ...point.shots.at(-1)!, deleteReason: "other" },
      ],
    };
    expect(deadBallRunStart(broken.shots)).toBe(broken.shots.length);
  });

  test("a deleted point is the same line in the rail", () => {
    const { BlackDeletedPoint } = createLoader().load(ROW) as {
      BlackDeletedPoint: (props: Record<string, unknown>) => React.ReactElement;
    };
    const point = { ...rally(), id: "p-gone", status: "deleted" };
    const html = renderToStaticMarkup(
      React.createElement(BlackDeletedPoint, { point, edit: wellEdit() }),
    );
    const open = tag(html, "data-tombstone-id");
    expect(open).toContain('data-row="deleted-point"');
    expect(open).toContain('data-tombstone-id="p-gone"');
    expect(text(html)).toMatch(/^– Deleted point( · .+)? Undo$/);
    expect(tag(html, "data-undo-delete")).toContain(
      `aria-label="Undo delete point ${point.pointIndex + 1}"`,
    );
    const frozen = renderToStaticMarkup(
      React.createElement(BlackDeletedPoint, {
        point,
        edit: wellEdit({}, false),
      }),
    );
    expect(frozen).toContain("Deleted point");
    expect(frozen).not.toContain("data-undo-delete");
  });
});

/**
 * Tailwind emits a class only when it can read it WHOLE in the source: a
 * utility whose arbitrary value is put together by a template interpolation —
 * `grid-cols-[22px_${tail}]`, `right-[${inset}px]`, `w-[calc(${a}+4px)]` —
 * is never generated, and the element silently loses the rule (the shot row
 * lost its grid this way). A constant holding the whole class, interpolated
 * as a unit, is fine; so is a selector string such as
 * `[data-point-id="${id}"]`, whose bracket does not follow a utility's `-`.
 */
const INTERPOLATED_ARBITRARY_CLASS = /[A-Za-z0-9]-\[[^\]\s"'`]*\$\{/;

test("no labels component builds an arbitrary-value class from an interpolation", () => {
  for (const [source, expected] of [
    ["`grid ${TRACKS} grid-cols-[22px_${tail}_auto]`", true],
    ["`right-[${inset}px]`", true],
    ["`w-[calc(${width}px_+_4px)]`", true],
    ["`relative grid ${SHOT_TRACKS} items-center h-[34px]`", false],
    ['`[data-point-id="${id}"]`', false],
    ["[`Shot ${lit} of ${count}`, name]", false],
    ['cn("w-[22px]", `text-${tone}`)', false],
  ] as const) {
    expect(INTERPOLATED_ARBITRARY_CLASS.test(source), source).toBe(expected);
  }
  const dir = "src/components/admin/labels";
  for (const file of readdirSync(dir)) {
    const lines = readFileSync(`${dir}/${file}`, "utf8").split("\n");
    lines.forEach((line, index) => {
      expect(
        INTERPOLATED_ARBITRARY_CLASS.test(line),
        `${file}:${index + 1}: ${line.trim()}`,
      ).toBe(false);
    });
  }
});

test.describe("a let serve in the row's summary", () => {
  const at = (id: string, over: Partial<LabelShot>) =>
    labelShot(id, "p-let", { result: "in", ...over });
  const letServe = at("let", { stroke: "first_serve", result: "let" });
  const firstServe = at("first", { stroke: "first_serve" });

  test("a let is not a fault", () => {
    expect(isFault(letServe)).toBe(false);
    expect(isFault({ stroke: "second_serve", result: "let" })).toBe(false);
    expect(isFault({ stroke: "first_serve", result: "out" })).toBe(true);
  });

  test("the rally leaves the let out", () => {
    const rally = [
      letServe,
      firstServe,
      at("fh", { stroke: "forehand" }),
      at("bh", { stroke: "backhand" }),
    ];
    expect(pointSummary({ shots: rally }).rally).toBe(3);
    expect(pointSummary({ shots: [letServe, firstServe] }).rally).toBe(1);
  });

  test("a stray let on a rally stroke is not a let: the rally still counts it", () => {
    const rally = [
      firstServe,
      at("fh", { stroke: "forehand", result: "let" }),
      at("bh", { stroke: "backhand" }),
    ];
    expect(pointSummary({ shots: rally }).rally).toBe(3);
  });
});

test.describe("a serve's result menu", () => {
  type MenuOption = {
    value: string;
    label: string;
    description?: string;
    group?: string;
    divider?: boolean;
  };
  function row() {
    return createLoader().load(WELL) as {
      BlackShotRow: (props: Record<string, unknown>) => React.ReactElement;
      shotResultMenu: (
        shot: LabelShot,
      ) => { derived: string | null; options: MenuOption[] } | null;
      shotResultPatch: (
        value: string | null,
        derived?: string | null,
      ) => unknown;
      strokeChangePatch: (shot: LabelShot, stroke: string | null) => unknown;
      RESULT_LANDED: string;
      RESULT_LET: string;
      RESULT_UNPLACED: string;
      RESULT_NONE: string;
    };
  }
  const shotOf = (id: string) => rally().shots.find((s) => s.id === id)!;

  test("the menu: the landing's result, a hairline, the other calls, then Let", () => {
    const { shotResultMenu, RESULT_LANDED, RESULT_LET } = row();
    expect(RESULT_LANDED).toBe("From where it landed");
    expect(RESULT_LET).toBe(
      "Replayed. Not a fault, so the next serve is still a first serve.",
    );
    // Landed on the server's own side: Net, from `deriveShotResult`.
    const menu = shotResultMenu(shotOf("w-fault"));
    expect(menu!.derived).toBe("net");
    expect(menu!.options).toEqual([
      {
        value: "net",
        label: "Net",
        description: "From where it landed",
        group: "Serve result",
      },
      { value: "in", label: "In", group: "Serve result", divider: true },
      { value: "out", label: "Out", group: "Serve result" },
      {
        value: "let",
        label: "Let",
        description:
          "Replayed. Not a fault, so the next serve is still a first serve.",
        group: "Serve result",
        divider: true,
      },
    ]);
    // A calculated item: No result is not offered.
    expect(menu!.options.map((o) => o.label)).not.toContain("No result");

    // A rally stroke: "Result", and never a Let.
    const rallyMenu = shotResultMenu(shotOf("w-lit"));
    expect(rallyMenu!.options.map((o) => o.value)).toEqual([
      rallyMenu!.derived,
      ...["in", "out", "net"].filter((v) => v !== rallyMenu!.derived),
    ]);
    expect(rallyMenu!.options.every((o) => o.group === "Result")).toBe(true);
    // No stroke type yet: no menu.
    expect(shotResultMenu({ ...shotOf("w-lit"), stroke: null })).toBeNull();
  });

  test("an out landing says how far past its line", () => {
    const { shotResultMenu } = row();
    // A forehand from the far baseline, 0.3 m outside the near singles line.
    const wide = {
      ...shotOf("w-lit"),
      contactX: 0,
      contactY: 23,
      landingX: 4.415,
      landingY: 5,
    };
    expect(shotResultMenu(wide)!.options[0]).toEqual({
      value: "out",
      label: "Out",
      description: "From where it landed · 0.3 m wide",
      group: "Result",
    });
    // 1.2 m past the near baseline.
    const long = { ...wide, landingX: 0, landingY: -1.2 };
    expect(shotResultMenu(long)!.options[0].description).toBe(
      "From where it landed · 1.2 m long",
    );
  });

  test("no landing to read: No result takes the calculated item's slot, then every call", () => {
    const { shotResultMenu, RESULT_UNPLACED, RESULT_NONE } = row();
    expect(RESULT_UNPLACED).toBe("Its landing is not placed yet");
    for (const result of [null, "let" as const, "in" as const]) {
      const bare = shotResultMenu({ ...shotOf("w-serve"), result });
      expect(bare!.derived).toBeNull();
      expect(bare!.options).toEqual([
        {
          value: RESULT_NONE,
          label: "No result",
          description: "Its landing is not placed yet",
          group: "Serve result",
        },
        { value: "in", label: "In", group: "Serve result", divider: true },
        { value: "out", label: "Out", group: "Serve result" },
        { value: "net", label: "Net", group: "Serve result" },
        {
          value: "let",
          label: "Let",
          description:
            "Replayed. Not a fault, so the next serve is still a first serve.",
          group: "Serve result",
          divider: true,
        },
      ]);
    }
  });

  test("picking No result writes a null result", () => {
    const { shotResultPatch, RESULT_NONE } = row();
    expect(RESULT_NONE).not.toBe("let");
    expect(shotResultPatch(RESULT_NONE)).toEqual({
      result: null,
      result_called: false,
    });
  });

  test("the trigger says which of No result and Let is stored", () => {
    const { BlackShotsWell } = well();
    const render = (result: "let" | null, returned = false) => {
      const point = rally();
      // The serve as the point's last stroke, unless it was returned.
      const served = point.shots.findIndex((s) => s.id === "w-serve");
      point.shots = point.shots
        .slice(0, returned ? undefined : served + 1)
        .map((s) => (s.id === "w-serve" ? { ...s, result } : s));
      const html = renderToStaticMarkup(
        React.createElement(BlackShotsWell, {
          point,
          edit: wellEdit({ selectedShotId: "w-serve" }),
          playingShotId: null,
        }),
      );
      const r = shotRow(html, "w-serve");
      return text(r.slice(r.indexOf("data-result-menu")));
    };
    // Null selects No result's sentinel, so the trigger reads its label
    // rather than the select's empty placeholder.
    expect(render(null)).toContain("No result");
    expect(render("let")).toContain("Let");
    expect(render("let")).not.toContain("No result");
    // Returned, an empty result reads In: the receiver played it
    // (`playedOnResult`).
    expect(render(null, true)).toContain("In");
    expect(render(null, true)).not.toContain("No result");
  });

  test("retyping a let serve to a rally stroke takes the calculated result with it", () => {
    const { strokeChangePatch } = row();
    const letFault = { ...shotOf("w-fault"), result: "let" as const };
    // Off a serve: the let goes, the landing's result (Net) comes back.
    expect(strokeChangePatch(letFault, "forehand")).toEqual({
      stroke: "forehand",
      result: "net",
      result_called: false,
    });
    // Still a serve: the let stays.
    expect(strokeChangePatch(letFault, "second_serve")).toEqual({
      stroke: "second_serve",
    });
    // No landing to read: the let is cleared to no result.
    const bareLet = { ...shotOf("w-serve"), result: "let" as const };
    expect(strokeChangePatch(bareLet, "forehand")).toEqual({
      stroke: "forehand",
      result: null,
      result_called: false,
    });
    // Not a let: the stroke alone, as before.
    expect(strokeChangePatch(shotOf("w-fault"), "forehand")).toEqual({
      stroke: "forehand",
    });
  });

  test("a selected row's result is its Result select; unselected, a word a keyboard can open", () => {
    const html = renderWell({ selectedShotId: "w-fault" });
    const serve = shotRow(html, "w-fault");
    expect(serve).toContain("data-result-menu");
    expect(serve).not.toContain('data-calculated="result"');
    // Player, Stroke, Spin and now the result: four menus.
    expect(serve.match(/data-select-editor/g)).toHaveLength(4);
    const trigger = tag(serve, 'aria-label="Shot 1 result"');
    expect(trigger).toMatch(/^<button/);
    expect(trigger).toContain('aria-haspopup="menu"');
    // The trigger keeps the shared -5px nudge (the word does not move on
    // select), and the clipping cell reaches 5px into the gap to hold it, or
    // the trigger's left edge is cut off (a let read as "et").
    expect(trigger).toContain("-ml-[5px]");
    const cell = tag(serve, "data-result-menu");
    expect(cell).toContain("overflow-hidden");
    expect(cell).toContain("-ml-[5px]");
    expect(cell).toContain("pl-[5px]");
    // A rally stroke's result cell reaches the same 5px.
    expect(tag(shotRow(html, "w-lit"), "data-result-menu")).toContain(
      "pl-[5px]",
    );
    expect(text(serve.slice(serve.indexOf("data-result-menu")))).toContain(
      "Net",
    );

    // Unselected, a serve's result is text a keyboard can open.
    const other = shotRow(html, "w-serve");
    expect(other).toContain("data-result-menu");
    expect(other).toContain('aria-label="Shot 2 result: In"');

    // Selected with no landing: the trigger still says the stored result.
    const bare = shotRow(renderWell({ selectedShotId: "w-serve" }), "w-serve");
    expect(text(bare.slice(bare.indexOf("data-result-menu")))).toContain("In");

    // A rally stroke is a Result select too.
    const lit = shotRow(renderWell({ selectedShotId: "w-lit" }), "w-lit");
    expect(lit).toContain("data-result-menu");
    expect(lit).not.toContain('data-calculated="result"');
    expect(tag(lit, 'aria-label="Shot 4 result"')).toContain(
      'aria-haspopup="menu"',
    );
    expect(lit.match(/data-select-editor/g)).toHaveLength(4);
  });

  test("every typed row has its Result select", () => {
    {
      const html = renderWell({ selectedShotId: "w-fault" });
      for (const id of ["w-fault", "w-serve", "w-return", "w-lit"]) {
        const r = shotRow(html, id);
        expect(r, id).toContain("data-result-menu");
        expect(r, id).not.toContain('data-calculated="result"');
      }
      expect(
        shotRow(html, "w-fault").match(/data-select-editor/g),
      ).toHaveLength(4);
    }
  });

  test("picking Let or the calculated result patches the stroke's result", () => {
    const patches: [string, unknown][] = [];
    const { BlackShotsWell } = well();
    const all = elements(
      BlackShotsWell({
        point: rally(),
        edit: wellEdit({
          selectedShotId: "w-fault",
          onPatchShot: (id: string, patch: unknown) =>
            patches.push([id, patch]),
        }),
      }),
    );
    const cell = all.find(
      (el) => el.props.label === "Shot 1 result" && "onChange" in el.props,
    );
    expect(cell).toBeDefined();
    const onChange = cell!.props.onChange as (v: string) => void;
    onChange("let");
    onChange("net");
    expect(patches).toEqual([
      ["w-fault", { result: "let", result_called: true }],
      // Net is the calculated item here: the call goes back to the landing.
      ["w-fault", { result: "net", result_called: false }],
    ]);
    expect(row().shotResultPatch("let")).toEqual({
      result: "let",
      result_called: true,
    });
  });

  test("a let reads in the same ink as any other result, with the pencil", () => {
    const { BlackShotsWell } = well();
    const withResult = (result: "let" | "in") => {
      const point = rally();
      point.shots[0] = { ...point.shots[0], result, status: "edited" };
      return point;
    };
    const render = (result: "let" | "in", selected: boolean) =>
      renderToStaticMarkup(
        React.createElement(BlackShotsWell, {
          point: withResult(result),
          edit: wellEdit(selected ? { selectedShotId: "w-fault" } : {}),
        }),
      );
    // Only the word differs between a let and an in: same classes on the
    // cell, the word and (selected) the trigger.
    const cell = (html: string) =>
      shotRow(html, "w-fault")
        .replace(/\b(Let|In)\b/g, "")
        .replace(/"(let|in)"/g, '""');

    const letRow = shotRow(render("let", false), "w-fault");
    expect(letRow).not.toContain("rail-amber");
    expect(letRow).toMatch(/<span class="truncate">Let<\/span>/);
    expect(letRow).toContain("data-shot-marks");
    // A let is not a fault: the row's ink is the plain one.
    expect(tag(letRow, "data-result-menu")).toContain("text-white/50");
    expect(cell(render("let", false))).toBe(cell(render("in", false)));

    // A fault keeps its dimmed ink.
    const fault = shotRow(renderWell({}), "w-fault");
    expect(tag(fault, "data-result-menu")).toContain("text-white/35");
    expect(fault).not.toContain("data-shot-marks");

    // Selected, the trigger takes quiet selection's white/90, as any value.
    const selected = render("let", true);
    const letTrigger = tag(selected, 'aria-label="Shot 1 result"');
    expect(shotRow(selected, "w-fault")).not.toContain("rail-amber");
    expect(letTrigger).toContain("text-white/90");
    expect(letTrigger).toContain("border-transparent");
    expect(tag(selected, 'aria-label="Shot 1 result"')).toBe(
      tag(render("in", true), 'aria-label="Shot 1 result"'),
    );
  });

  test("while the menu is open, it says so, and nothing covers it", () => {
    const { BlackShotRow } = row();
    const render = (resultMenuOpen: boolean) =>
      renderToStaticMarkup(
        React.createElement(BlackShotRow, {
          shot: shotOf("w-fault"),
          number: 1,
          pointNumber: 7,
          resultMenuOpen,
          edit: wellEdit({ selectedShotId: "w-fault" }),
        }),
      );
    const open = render(true);
    expect(tag(open, "data-menu-open")).toContain("data-menu-open");
    expect(tag(open, 'aria-label="Shot 1 result"')).toContain(
      'aria-expanded="true"',
    );
    // No overlay over the result: the row's actions are in the tray under
    // it, after every cell.
    expect(open).not.toContain("data-shot-actions");
    expect(open.indexOf("data-shot-tray")).toBeGreaterThan(
      open.indexOf("data-result-menu"),
    );

    const closed = render(false);
    expect(closed).not.toContain('data-menu-open=""');

    // Not the selected row (its editor is unmounted): a menu flag left over
    // does not say the menu is open.
    const deselected = renderToStaticMarkup(
      React.createElement(BlackShotRow, {
        shot: shotOf("w-fault"),
        number: 1,
        pointNumber: 7,
        resultMenuOpen: true,
        edit: wellEdit({ selectedShotId: "w-lit" }),
      }),
    );
    expect(deselected).not.toContain('data-menu-open=""');
    expect(tag(closed, 'aria-label="Shot 1 result"')).toContain(
      'aria-expanded="false"',
    );
  });
});

test("a tray button lays its icon and label out in one line: its classes are separate tokens", () => {
  // A missing space once read `min-w-0inline-flex`, so the button fell back to
  // display:block and every icon sat on its own line above its label.
  const html = renderWell({ selectedShotId: "w-lit" });
  const buttons = [
    ...html.matchAll(/<button[^>]*data-shot-action="[a-z]+"[^>]*>/g),
  ].map((m) => m[0]);
  expect(buttons.length).toBeGreaterThan(0);
  for (const button of buttons) {
    const classes = /class="([^"]*)"/.exec(button)![1].split(/\s+/);
    expect(classes, button).toContain("inline-flex");
    expect(classes, button).toContain("items-center");
    expect(
      classes.some((c) => c === "min-w-0" || c === "shrink-0"),
      button,
    ).toBe(true);
  }
});

test.describe("the inline review note in the well", () => {
  const note = React.createElement("div", { "data-test-note": "" }, "Fix it");
  const render = (selectedShotId: string | null, afterShotId: string) => {
    const { BlackShotsWell } = well();
    return renderToStaticMarkup(
      React.createElement(BlackShotsWell, {
        point: rally(),
        edit: wellEdit({ selectedShotId }),
        playingShotId: null,
        inline: { afterShotId, node: note, note: true },
      }),
    );
  };

  test("right under the selected stroke it takes that row's wash; anywhere else, none", () => {
    const washed = render("w-lit", "w-lit");
    const wrap = washed.slice(washed.indexOf("data-review-inline-wash"));
    expect(wrap.slice(0, wrap.indexOf(">"))).toContain("bg-white/[0.12]");
    expect(wrap).toContain("data-test-note");
    // Under a stroke that is not selected: the note alone.
    expect(render(null, "w-lit")).not.toContain("data-review-inline-wash");
    expect(render("w-serve", "w-lit")).not.toContain("data-review-inline-wash");
  });
});

test.describe("a landing filled from the next air stroke", () => {
  const rowHtml = (
    fields: Partial<LabelShot>,
    nextFields: Partial<LabelShot> | null,
  ) => {
    const { BlackShotRow } = createLoader().load(WELL) as {
      BlackShotRow: React.ComponentType<Record<string, unknown>>;
    };
    const base = labelSessionFixture().points[0].shots[1];
    return renderToStaticMarkup(
      React.createElement(BlackShotRow, {
        shot: {
          ...base,
          hitter: "p2",
          stroke: "backhand",
          contactX: 2,
          contactY: 20,
          landingX: null,
          landingY: null,
          ...fields,
        },
        next: nextFields && {
          ...base,
          id: "next",
          hitter: "p1",
          stroke: "overhead",
          contactX: -1,
          contactY: 6,
          ...nextFields,
        },
        number: 4,
        pointNumber: 7,
        edit: wellEdit({}),
      }),
    );
  };

  test("the direction is read from it; without one the landing is still to place", () => {
    expect(rowHtml({}, {})).toContain(">Middle<");
    expect(rowHtml({}, {})).not.toContain("data-unplaced");
    expect(rowHtml({}, { stroke: "forehand" })).toContain("Place landing");
    expect(rowHtml({}, null)).toContain("Place landing");
  });

  test("the row after it in the rail names the stroke it reads", () => {
    const { BlackShotRow } = createLoader().load(WELL) as {
      BlackShotRow: (props: Record<string, unknown>) => React.ReactElement;
    };
    const base = labelSessionFixture().points[0].shots[1];
    const all = elements(
      BlackShotRow({
        shot: {
          ...base,
          hitter: "p2",
          stroke: "backhand",
          contactX: 2,
          contactY: 20,
          landingX: null,
          landingY: null,
        },
        next: {
          ...base,
          id: "n",
          hitter: "p1",
          stroke: "overhead",
          contactX: -1,
          contactY: 6,
        },
        nextNumber: 9,
        number: 4,
        pointNumber: 7,
        edit: wellEdit({}),
      }),
    );
    const said = all.flatMap((el) =>
      Array.isArray(el.props.detail) ? (el.props.detail as string[]) : [],
    );
    expect(said.join()).toContain("No bounce: shot 9 met the ball");
  });

  test("the Result menu says a landing met in the air calls nothing", () => {
    const { shotResultMenu } = createLoader().load(WELL) as {
      shotResultMenu: (
        shot: LabelShot,
        filledFrom?: number | null,
      ) => { options: { description?: string }[] } | null;
    };
    const base = labelSessionFixture().points[0].shots[1];
    const shot = {
      ...base,
      stroke: "backhand" as const,
      landingX: null,
      landingY: null,
    };
    expect(shotResultMenu(shot, 5)!.options[0].description).toBe(
      "Shot 5 met it in the air, so its landing calls nothing",
    );
    expect(shotResultMenu(shot)!.options[0].description).toBe(
      "Its landing is not placed yet",
    );
  });
});
