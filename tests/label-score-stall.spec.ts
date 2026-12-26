import { expect, test } from "@playwright/test";

import {
  SCORE_STALLED_LABEL,
  scoreStalledDetail,
  THIN_TRACKING_LABEL,
} from "@/lib/services/labels/marks-copy";
import { createElement, type ComponentType } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { labelSessionFixture } from "./fixtures/label-session";
import { createLoader } from "./fixtures/vm-modules";

/**
 * A match whose vendor game score hardly moved (marks.ts `scoreStalled`) says
 * so beside the grey count: every game wants checking, not only the marks.
 */
const { LabelConsole } = createLoader().load(
  "src/components/admin/labels/label-console.tsx",
) as { LabelConsole: ComponentType<Record<string, unknown>> };

const page = (scoreStalled?: unknown) =>
  renderToStaticMarkup(
    createElement(LabelConsole, {
      session: labelSessionFixture(),
      video: null,
      marks: {
        points: {},
        shots: {},
        suggestions: [],
        serveSides: {},
        ...(scoreStalled ? { scoreStalled } : {}),
      },
      onSaveShot: async () => ({ ok: true, status: "edited" }),
      onSavePoint: async () => ({ ok: true, status: "edited" }),
    }),
  );

test("the rail says the score was read off the video", () => {
  const html = page({ points: 38, gameChanges: 0, stalledPoints: 38 });
  expect(html).toContain(SCORE_STALLED_LABEL);
  expect(html).not.toContain(THIN_TRACKING_LABEL);
});

test("it says nothing on a match whose score followed it", () => {
  expect(page()).not.toContain(SCORE_STALLED_LABEL);
});

test("its detail counts the changes in words", () => {
  expect(scoreStalledDetail(0, 38)).toContain("never changed over 38 points");
  expect(scoreStalledDetail(1, 38)).toContain("changed once over");
  expect(scoreStalledDetail(3, 38)).toContain("changed 3 times over");
});
