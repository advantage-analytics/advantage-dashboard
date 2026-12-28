import type { RowCheckFacts } from "@/lib/data/match-change";
import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { MatchAnalysis } from "@/lib/data/match-analysis";
import { createLoader } from "./fixtures/vm-modules";

/**
 * `RowLifecycle`: the Matches list's Analysis cell. Every row leads with the
 * stepper's mark at its compact size, so each lifecycle word pins the mark it
 * wears — read back from the mark's own screen-reader word and its classes.
 * Offline: the real component rendered to static markup.
 */

const loader = createLoader();
const { RowLifecycle } = loader.load(
  "src/components/dashboard/matches/row-state.tsx",
) as {
  RowLifecycle: React.ComponentType<{
    analysis?: MatchAnalysis;
    label: string;
    verification?: { verifiedAt: string } | null;
    verificationPending?: boolean;
    check?: RowCheckFacts;
  }>;
};
const { VERIFICATION_PENDING, VERIFIED_BY_ADVANTAGE } = loader.load(
  "src/lib/data/match-verification.ts",
) as { VERIFICATION_PENDING: string; VERIFIED_BY_ADVANTAGE: string };

const render = (analysis: MatchAnalysis) =>
  renderToStaticMarkup(
    React.createElement(RowLifecycle, { analysis, label: "Maya v Sofia" }),
  );

const CASES: {
  word: string;
  analysis: MatchAnalysis;
  sr: string;
  /** A class only this mark draws. */
  cls: string;
}[] = [
  {
    word: "Cancelled",
    analysis: { status: "cancelled", providerId: null },
    sr: "Cancelled:",
    cls: "border-[var(--ink-200)]",
  },
  {
    word: "Score only",
    analysis: { status: "manual", providerId: null },
    sr: "Not analyzed:",
    cls: "border-[var(--ink-200)]",
  },
  {
    word: "Stats unavailable",
    analysis: {
      status: "derivation_failed",
      providerId: null,
      recovery: "stats_unavailable",
    },
    sr: "Not analyzed:",
    cls: "border-[var(--ink-200)]",
  },
  {
    word: "Imported",
    analysis: { status: "imported", providerId: null },
    sr: "Done:",
    cls: "bg-[var(--ink-100)]",
  },
  {
    word: "Timeline ready",
    analysis: { status: "timeline", providerId: null },
    sr: "Done:",
    cls: "bg-[var(--ink-100)]",
  },
  {
    word: "Analyzed",
    analysis: { status: "completed", providerId: null },
    sr: "Done:",
    cls: "bg-[var(--ink-100)]",
  },
  {
    word: "Failed",
    analysis: { status: "failed", providerId: null, recovery: "retry" },
    sr: "Failed:",
    cls: "text-[var(--danger)]",
  },
];

test.describe("RowLifecycle leads every settled word with a mark", () => {
  for (const { word, analysis, sr, cls } of CASES) {
    test(`${word} → ${sr}`, () => {
      const html = render(analysis);
      expect(html).toContain(
        `<span class="sr-only">${sr}</span></span><span>${word}</span>`,
      );
      expect(html).toContain(cls);
      // No empty 14px slot stands in for a mark any more.
      expect(html).not.toContain('aria-hidden="true" class="size-[14px]');
    });
  }

  test("no statistics is one solid ring: cancelled, score only, stats unavailable", () => {
    for (const { word, analysis } of CASES) {
      const none = ["Cancelled", "Score only", "Stats unavailable"];
      expect(render(analysis).includes("border-[var(--ink-200)]")).toBe(
        none.includes(word),
      );
    }
  });

  test("a failed row is a triangle; no status draws a cross, the lost match", () => {
    for (const { word, analysis } of CASES) {
      const html = render(analysis);
      expect(html.includes("lucide-triangle-alert")).toBe(word === "Failed");
      expect(html).not.toMatch(/lucide-(x|circle-x)\b/);
    }
  });

  test("settled words stay ink-600; Failed keeps ink-900", () => {
    for (const { word, analysis } of CASES) {
      const ink = word === "Failed" ? "--ink-900" : "--ink-600";
      expect(render(analysis)).toContain(`color:var(${ink})`);
    }
  });
});

/**
 * "Verification pending" (T43, CustList artboard): the Verified line's own
 * markup with the mark greyed — on a settled, unverified row whose
 * statistics stand. Verified wins, and every other state keeps its words.
 */
test.describe("RowLifecycle: Verification pending", () => {
  const renderWith = (
    analysis: MatchAnalysis,
    extra: {
      verification?: { verifiedAt: string } | null;
      verificationPending?: boolean;
    },
  ) =>
    renderToStaticMarkup(
      React.createElement(RowLifecycle, {
        analysis,
        label: "Maya v Sofia",
        ...extra,
      }),
    );
  const completed: MatchAnalysis = { status: "completed", providerId: null };
  const verified = { verifiedAt: "2026-11-10T18:00:00Z" };

  test("a pending settled row reads Verification pending, mark greyed", () => {
    const html = renderWith(completed, { verificationPending: true });
    expect(html).toContain(
      `<span class="min-w-0 truncate">${VERIFICATION_PENDING}</span>`,
    );
    expect(html).toContain("grayscale");
    expect(html).toContain("opacity-55");
    expect(html).toContain("verified-check-icon");
    expect(html).not.toContain("Analyzed");
    // The Verified line's own wrapper, not a new one.
    const verifiedHtml = renderWith(completed, { verification: verified });
    const wrapper = (h: string) => h.slice(0, h.indexOf("<img"));
    expect(wrapper(html)).toBe(wrapper(verifiedHtml));
  });

  test("pending + verified: verified wins", () => {
    const html = renderWith(completed, {
      verification: verified,
      verificationPending: true,
    });
    expect(html).toContain(VERIFIED_BY_ADVANTAGE);
    expect(html).not.toContain(VERIFICATION_PENDING);
    expect(html).not.toContain("grayscale");
  });

  test("pending + in flight: in flight wins", () => {
    for (const status of ["processing", "queued", "deriving"] as const) {
      const analysis: MatchAnalysis = { status, providerId: null };
      const html = renderWith(analysis, { verificationPending: true });
      expect(html).not.toContain(VERIFICATION_PENDING);
      expect(html).toBe(renderWith(analysis, {}));
    }
  });

  test("Failed, Cancelled, Score only and Stats unavailable render as before", () => {
    for (const { word, analysis } of CASES) {
      if (
        !["Failed", "Cancelled", "Score only", "Stats unavailable"].includes(
          word,
        )
      )
        continue;
      expect(renderWith(analysis, { verificationPending: true })).toBe(
        render(analysis),
      );
    }
    const uploading: MatchAnalysis = {
      status: "uploading",
      providerId: null,
      uploadPercent: 40,
    };
    expect(renderWith(uploading, { verificationPending: true })).toBe(
      renderWith(uploading, {}),
    );
  });
});

test.describe("Check match in the Analysis cell", () => {
  const done: MatchAnalysis = { status: "completed", providerId: "splitstep" };
  const cell = (props: {
    check?: RowCheckFacts;
    verification?: { verifiedAt: string } | null;
    verificationPending?: boolean;
    analysis?: MatchAnalysis;
  }) =>
    renderToStaticMarkup(
      React.createElement(RowLifecycle, {
        analysis: done,
        label: "Maya v Sofia",
        ...props,
      }),
    );
  const text = (html: string) => html.replace(/<[^>]+>/g, "");

  test("what is left to check, in the cell's own grey", () => {
    const html = cell({ check: { toCheck: 3, checked: false } });
    expect(text(html)).toBe("3 to check");
    expect(html).toContain("text-[var(--ink-700)]");
    // Amber stays on the report's flag: a list of these is not a wall of warnings.
    expect(html).not.toContain("warning");
  });

  test("Checked once a check left nothing, whatever the count says", () => {
    expect(text(cell({ check: { toCheck: 0, checked: true } }))).toBe(
      "Checked",
    );
    const by = { you: false, name: "Cj Gimena" };
    expect(text(cell({ check: { toCheck: 0, checked: true, by } }))).toBe(
      "Checked by Cj Gimena",
    );
  });

  test("nothing counted, or nothing to check: the row says Analyzed, as before", () => {
    for (const check of [
      undefined,
      { toCheck: null, checked: false },
      { toCheck: 0, checked: false },
    ]) {
      expect(text(cell({ check }))).toContain("Analyzed");
    }
  });

  test("verified and pending win: nobody is asked to check those", () => {
    const check = { toCheck: 3, checked: false };
    expect(
      text(cell({ check, verification: { verifiedAt: "2026-12-19" } })),
    ).toBe(VERIFIED_BY_ADVANTAGE);
    expect(text(cell({ check, verificationPending: true }))).toBe(
      VERIFICATION_PENDING,
    );
  });

  test("a match still analysing keeps its own words", () => {
    const html = cell({
      check: { toCheck: 3, checked: false },
      analysis: { status: "processing", providerId: "splitstep" },
    });
    expect(text(html)).not.toContain("to check");
  });
});
