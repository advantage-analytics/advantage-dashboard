import { LABEL_NEWS_AT } from "@/lib/labels/first-run";
import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import {
  INITIAL_SAVE_STATUS,
  saveStatusReducer,
  saveStatusView,
} from "@/components/admin/labels/save-status";
import { openFlags } from "@/lib/services/labels/flag-nav";
import type { LabelMarks } from "@/lib/services/labels/marks";
import {
  reviewFlag,
  TICK_KEEPS_DATA_FROM,
} from "@/lib/services/labels/marks-state";
import { openReviewItems } from "@/lib/services/labels/review-step";
import { planUnseen } from "@/lib/services/labels/unseen";
import type { LabelPoint } from "@/lib/services/labels/session";

import { labelSessionFixture } from "./fixtures/label-session";

/** A point asks amber and grey down the rally; a tick answers the amber alone. */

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

test.describe("a tick", () => {
  const at = (checkedAt: string | null, p = point) => ({ ...p, checkedAt });
  const NEW = TICK_KEEPS_DATA_FROM;
  const OLD = new Date(Date.parse(TICK_KEEPS_DATA_FROM) - 1000).toISOString();
  const list = (p: LabelPoint, m: LabelMarks, rule?: "score") =>
    openFlags([p], m, rule).map((flag) => flag.data);

  test("answers the amber questions and leaves the grey ones open", () => {
    expect(list(at(null), both)).toEqual([false]);
    expect(list(at(NEW), both)).toEqual([true]);
    expect(new Set(tones(at(NEW), both))).toEqual(new Set(["data"]));
    expect(reviewFlag(at(NEW), both, points)).toMatchObject({
      tone: "data",
      state: "open",
      demoted: false,
    });
  });

  test("closes no grey question on a point with nothing else", () => {
    expect(list(at(NEW), greyOnly)).toEqual([true]);
    expect(tones(at(NEW), greyOnly)).toEqual(tones(at(null), greyOnly));
  });

  test("each grey question goes as it is dismissed, on the ticked point", () => {
    let p = at(NEW);
    // One a round: dismissing a gap can bring up the point's next one.
    for (let round = 0; round < 12; round++) {
      const [item] = openReviewItems(p, greyOnly, points);
      if (!item) break;
      const keys = item.members.flatMap((m) => m.dismissKey ?? []);
      expect(keys.length).toBeGreaterThan(0);
      p = { ...p, dismissed: [...p.dismissed, ...keys] };
    }
    expect(openReviewItems(p, greyOnly, points)).toEqual([]);
    expect(list(p, greyOnly)).toEqual([]);
  });

  test("made before the rule still settles both, on either list", () => {
    expect(list(at(OLD), both)).toEqual([]);
    expect(list(at(OLD), greyOnly)).toEqual([]);
  });

  test("starts with the release, as its What's new does", () => {
    expect(TICK_KEEPS_DATA_FROM).toBe("2026-12-29T18:00:00Z");
    expect(LABEL_NEWS_AT).toBe(TICK_KEEPS_DATA_FROM);
  });

  test("settles a point with no stroke left: there is no data to ask about", () => {
    const asked = marks(
      mark("winner_guessed", "count"),
      mark("last_shot_untracked", "hint"),
    );
    expect(list(at(NEW), asked)).toEqual([true]);
    const [unseen] = planUnseen([at(null)], NEW);
    expect(unseen.checkedAt).toBe(NEW);
    expect(list(unseen, asked)).toEqual([]);
  });

  test("keeps a serve landing nobody placed, asked behind an amber question", () => {
    const serve = point.shots.find((s) => s.id === "s-p4-serve")!;
    const put = {
      hitter: "p1" as const,
      stroke: "second_serve" as const,
      result: "in" as const,
      status: "kept" as const,
      contactX: 1,
      contactY: 0,
      landingX: -1,
      landingY: 23,
      videoTime: 1,
    };
    const next = { ...put, id: "s-after", videoTime: 3 };
    const p: LabelPoint = {
      ...point,
      winner: "p1",
      ending: "winner",
      endedBy: "p1",
      dismissed: [],
      shots: [
        {
          ...serve,
          ...put,
          seed: {
            ...serve.seed!,
            contact_x: 1,
            contact_y: 0,
            landing_x: -1,
            landing_y: 23,
          },
        },
        {
          ...serve,
          ...next,
          stroke: "forehand",
          hitter: "p2",
          contactY: 23,
          landingY: 5,
        },
      ],
    };
    const doubted = {
      ...marks(mark("result_type_unknown", "count")),
      shots: {},
    };
    const codes = (q: LabelPoint) =>
      openReviewItems(q, doubted, [q]).flatMap((item) =>
        item.members.map((m) => m.mark.code),
      );
    expect(codes(at(null, p))).toContain("shot_after_point_end");
    expect(codes(at(null, p))).not.toContain("serve_in_landing_out");
    expect(codes(at(OLD, p))).toContain("serve_in_landing_out");
    expect(codes(at(NEW, p))).toContain("serve_in_landing_out");
  });

  test("a player's own tick settles the point, as before", () => {
    expect(list(at(NEW), both, "score")).toEqual([]);
    expect(list(at(NEW), greyOnly, "score")).toEqual([]);
  });

  test("goes through on one press, and a finished match goes back to what is left", () => {
    const source = readFileSync(
      "src/components/admin/labels/label-console.tsx",
      "utf8",
    );
    const press = source.slice(
      source.indexOf("toggleOpenPointCheck.current = () => {"),
      source.indexOf("stepToFlag.current = (direction) => {"),
    );
    expect(press).toContain("void setChecked(expanded.id, true);");
    expect(press).toMatch(/if \(!next\) \{[\s\S]*data: flagStops\.data,/);
    expect(press).toContain("if (left) landOnFlag(left);");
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
});
