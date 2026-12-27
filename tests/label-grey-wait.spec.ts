import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import {
  INITIAL_SAVE_STATUS,
  saveStatusReducer,
  saveStatusView,
} from "@/components/admin/labels/save-status";
import { applyLabelPointPatch } from "@/lib/services/labels/edit";
import {
  amberFirst,
  tickAmberFirst,
  waitingCodes,
} from "@/lib/services/labels/grey-wait";
import type { LabelMarks } from "@/lib/services/labels/marks";
import { reviewFlag } from "@/lib/services/labels/marks-state";
import { openReviewItems } from "@/lib/services/labels/review-step";
import type { LabelPoint } from "@/lib/services/labels/session";

import { labelSessionFixture } from "./fixtures/label-session";

/** A point asks amber and grey down the rally; one tick never takes both. */

const mark = (code: string, tier: string, scope = "point") =>
  ({ code, tier, scope, params: {} }) as LabelMarks["points"][string][0];
const points = labelSessionFixture().points;
const point = points[3];

const marks = (...point4: LabelMarks["points"][string]): LabelMarks => ({
  points: { [point.id]: point4 },
  shots: {
    "s-p4-serve": [mark("net_hit_contradicts_height", "hint", "shot")],
  },
  suggestions: [],
  serveSides: {},
});
const both = marks(mark("pick_winner", "count"));
const greyOnly = marks();
const tones = (p: LabelPoint, m: LabelMarks) =>
  openReviewItems(p, m, points).map((item) => item.tone);

test.describe("a point's amber and grey questions are asked together", () => {
  test("only its own amber questions count", () => {
    expect(amberFirst(point, both, points)).toBe(true);
    // Another point's amber flag holds nothing back here.
    const elsewhere = {
      ...greyOnly,
      points: { [points[2].id]: both.points[point.id] },
    };
    expect(amberFirst(point, elsewhere, points)).toBe(false);
    expect(amberFirst(point, null, points)).toBe(false);
  });

  test("the point asks both", () => {
    expect(new Set(tones(point, both))).toEqual(new Set(["score", "data"]));
    expect(tones(point, greyOnly)).not.toEqual([]);
  });

  test("no row, key or step leaves the grey ones out", () => {
    for (const file of [
      "label-console.tsx",
      "label-black-rail.tsx",
      "label-black-shot-row.tsx",
    ]) {
      const source = readFileSync(
        `src/components/admin/labels/${file}`,
        "utf8",
      );
      expect(source, file).not.toContain("greyHidden");
    }
  });

  test("the list wears amber chips only while a point is amber, but for the open one", () => {
    const read = (file: string) =>
      readFileSync(`src/components/admin/labels/${file}`, "utf8");
    expect(read("label-black-point-row.tsx")).toContain(
      'edit.amberLeft && !open && drawn?.tone === "data" && drawn.text !== null',
    );
    expect(read("label-console.tsx")).toContain(
      "amberLeft={greyHeld && greyFlagsWait(flagStops.score)}",
    );
  });
});

test.describe("a tick on a point with both", () => {
  test("answers the amber questions and leaves the grey ones open", () => {
    const tick = tickAmberFirst(point, both, points);
    expect(tick).toMatchObject({ kind: "settle" });
    if (tick.kind !== "settle") return;
    const after = {
      ...(tick.patch ? applyLabelPointPatch(point, tick.patch) : point),
      dismissed: [...point.dismissed, ...tick.dismiss],
    };
    expect(reviewFlag(after, both, points)).toMatchObject({
      tone: "data",
      state: "open",
    });
    expect(new Set(tones(after, both))).toEqual(new Set(["data"]));
  });

  test("takes the grey ones where nothing amber hides them", () => {
    expect(tickAmberFirst(point, greyOnly, points)).toEqual({ kind: "tick" });
  });

  test("the row's tick says the grey ones come next", () => {
    expect(
      readFileSync(
        "src/components/admin/labels/label-black-point-row.tsx",
        "utf8",
      ),
    ).toContain('"Data flags come next"');
  });

  test("the note is no failed save, and hides none", () => {
    const note = { type: "note", text: "Read this" } as const;
    const shown = saveStatusReducer(INITIAL_SAVE_STATUS, note);
    expect(shown.pending).toBe(0);
    expect(saveStatusView(shown, 0)).toEqual({ tone: "note", text: note.text });
    const failed = saveStatusReducer(
      saveStatusReducer(INITIAL_SAVE_STATUS, { type: "start" }),
      { type: "failure", message: "Offline." },
    );
    expect(saveStatusReducer(failed, note)).toBe(failed);
  });

  test("is an ordinary tick with no grey one open", () => {
    const plain = { ...points[1], checkedAt: null };
    const none: LabelMarks = {
      points: {},
      shots: {},
      suggestions: [],
      serveSides: {},
    };
    if (waitingCodes(plain, none, points).size === 0) {
      expect(tickAmberFirst(plain, none, points)).toEqual({ kind: "tick" });
    }
    expect(
      tickAmberFirst(
        { ...point, checkedAt: "2026-12-26T00:00:00Z" },
        greyOnly,
        points,
      ).kind,
    ).not.toBe("settle");
  });
});
