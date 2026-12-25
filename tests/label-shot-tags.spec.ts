import { editLabelShot } from "@/lib/services/labels/edit-session";
import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { LABEL_SHORTCUT_GROUPS } from "@/components/admin/labels/label-shortcuts";
import {
  SHOT_KINDS_ADMIN_ONLY,
  labellerShotPatchError,
  applyLabelShotPatch,
  labelShotStatusAfterPatch,
  parseLabelShotPatch,
} from "@/lib/services/labels/edit";
import { toLabelShot, type LabelShotRow } from "@/lib/services/labels/rows";
import {
  LABEL_SHOT_TAGS,
  type LabelPoint,
} from "@/lib/services/labels/session";
import {
  editContext,
  labelPoint,
  labelSessionFixture,
  labelShot,
} from "./fixtures/label-session";
import { createLoader } from "./fixtures/vm-modules";

/**
 * Shot kinds on labelled strokes (`label_shots.tags`): approach, lob, drop
 * shot, passing. The labeller's answer key for the report's net-game rules.
 * A tag is not a value field: it never moves a stroke's kept / edited status,
 * which measures the vendor's reading.
 */

const SEED = {
  hitter: "p1" as const,
  stroke: "forehand" as const,
  result: "in" as const,
  spin: "topspin" as const,
  contact_x: 1,
  contact_y: -8,
  landing_x: 0.5,
  landing_y: 18,
  video_time: 100,
};

test.describe("the tags patch", () => {
  test("takes the four kinds, deduplicated, in the vocabulary's order", () => {
    expect(LABEL_SHOT_TAGS).toEqual([
      "approach",
      "lob",
      "drop_shot",
      "passing",
    ]);
    const parsed = parseLabelShotPatch({
      tags: ["passing", "approach", "passing"],
    });
    expect(parsed).toEqual({
      ok: true,
      patch: { tags: ["approach", "passing"] },
    });
    expect(parseLabelShotPatch({ tags: [] })).toEqual({
      ok: true,
      patch: { tags: [] },
    });
  });

  test("refuses anything that is not a list of known kinds", () => {
    for (const tags of [["smash"], "lob", null, [1], ["Lob"]]) {
      const parsed = parseLabelShotPatch({ tags });
      expect(parsed, JSON.stringify(tags)).toEqual({
        error: "Tags must list shot kinds: approach, lob, drop_shot, passing.",
      });
    }
  });

  test("never moves the status: a tagged kept stroke stays kept", () => {
    const current = { ...SEED, status: "kept" as const, seed: SEED };
    expect(labelShotStatusAfterPatch(current, { tags: ["lob"] })).toBe("kept");
    // With a seed the status is read off the values alone, the tag ignored;
    // a real value change still edits.
    expect(
      labelShotStatusAfterPatch(
        { ...current, status: "edited" },
        { tags: ["lob"] },
      ),
    ).toBe("kept");
    expect(
      labelShotStatusAfterPatch(current, { tags: ["lob"], spin: "flat" }),
    ).toBe("edited");
  });

  test("the console's optimistic apply writes the list", () => {
    const shot = labelShot("s", "p", { stroke: "forehand" });
    const next = applyLabelShotPatch(shot, { tags: ["approach"] });
    expect(next.tags).toEqual(["approach"]);
    expect(next.status).toBe("kept");
    expect(applyLabelShotPatch(next, { tags: [] }).tags).toEqual([]);
  });
});

test.describe("the stored row", () => {
  const row = (tags: unknown): LabelShotRow =>
    ({
      id: "s",
      label_point_id: "p",
      event_id: 1,
      after_event_id: null,
      status: "kept",
      status_before_delete: null,
      delete_reason: null,
      hitter: "p1",
      stroke: "forehand",
      result: "in",
      spin: null,
      contact_x: null,
      contact_y: null,
      landing_x: null,
      landing_y: null,
      video_time: null,
      tags,
      site_removal: null,
      site_removal_restored_at: null,
    }) as LabelShotRow;

  test("reads the column in order, and a read without it as none", () => {
    expect(toLabelShot(row(["passing", "lob"])).tags).toEqual([
      "lob",
      "passing",
    ]);
    expect(toLabelShot(row(null)).tags).toEqual([]);
    expect(toLabelShot(row(undefined)).tags).toEqual([]);
  });
});

test.describe("the console", () => {
  const WELL = "src/components/admin/labels/label-black-shot-row.tsx";
  const { BlackShotsWell } = createLoader().load(WELL) as {
    BlackShotsWell: (props: {
      point: LabelPoint;
      edit: Record<string, unknown>;
    }) => React.ReactElement;
  };

  test("draws no kinds: a stored one stays in the data (2026-12-23)", () => {
    const point = labelPoint("p", 0, {
      id: "p-tags",
      vendorRallyIds: [],
      shots: [
        labelShot("t-rally", "p", {
          stroke: "backhand",
          result: "in",
          videoTime: 11,
          tags: ["approach", "lob"],
        }),
      ],
    });
    const html = renderToStaticMarkup(
      React.createElement(BlackShotsWell, {
        point,
        edit: {
          ...editContext({}, labelSessionFixture()),
          selectedShotId: "t-rally",
        },
      }),
    );
    expect(html).toContain("data-shot-tray");
    for (const gone of ["Approach", "Lob", "Drop shot", "Passing", "Kind"]) {
      expect(html, gone).not.toContain(gone);
    }
  });

  test("lists no key for them, and L is the let", () => {
    const rows = LABEL_SHORTCUT_GROUPS.flatMap((g) =>
      g.items.map((i) => `${i.keys.join("")} ${i.action}`),
    );
    for (const gone of ["G Approach", "L Lob", "P Passing shot"]) {
      expect(rows).not.toContain(gone);
    }
    expect(rows).toContain("L Let");
  });
});

test.describe("the labeller's actions refuse shot kinds", () => {
  const read = (file: string) =>
    readFileSync(path.resolve(__dirname, "..", file), "utf8");

  test("a patch carrying tags is refused; anything else passes", () => {
    expect(labellerShotPatchError({ tags: ["lob"] })).toBe(
      SHOT_KINDS_ADMIN_ONLY,
    );
    // Even an empty list: clearing kinds is an admin's too.
    expect(labellerShotPatchError({ tags: [] })).toBe(SHOT_KINDS_ADMIN_ONLY);
    expect(labellerShotPatchError({ stroke: "forehand", tags: ["lob"] })).toBe(
      SHOT_KINDS_ADMIN_ONLY,
    );
    expect(labellerShotPatchError({ stroke: "forehand" })).toBeNull();
    expect(labellerShotPatchError({ unclear: ["landing_x"] })).toBeNull();
    expect(labellerShotPatchError(null)).toBeNull();
  });

  test("both labeller shot writes check before writing; the admin's do not", () => {
    const labeller = read("src/app/label/actions.ts");
    for (const name of ["updateLabelShot", "updateLabelShots"]) {
      const start = labeller.indexOf(`export async function ${name}(`);
      expect(start, name).toBeGreaterThan(-1);
      const body = labeller.slice(start, labeller.indexOf("\n}\n", start));
      const check = body.indexOf("labellerShotPatchError(");
      expect(check, `${name} checks`).toBeGreaterThan(-1);
      expect(check, `${name} checks before writing`).toBeLessThan(
        body.indexOf("withLabelOp("),
      );
    }
    expect(read("src/app/admin/labels/actions.ts")).not.toContain(
      "labellerShotPatchError",
    );
  });

  test("a labeller on the admin's action is refused in the shared write", async () => {
    let opened = false;
    const deps = (kind: "admin" | "labeller") => ({
      requireLabelActor: async () => ({ id: "someone", kind }),
      createAdminClient: () => {
        opened = true;
        throw new Error("the write was reached");
      },
    });
    const shot = "33333333-3333-4333-8333-333333333333";
    expect(
      await editLabelShot(shot, { tags: ["lob"] }, deps("labeller")),
    ).toEqual({ error: SHOT_KINDS_ADMIN_ONLY });
    expect(opened).toBe(false);
    await expect(
      editLabelShot(shot, { tags: ["lob"] }, deps("admin")),
    ).rejects.toThrow("the write was reached");
  });
});
