import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { evaluateVideoProbe } from "@/lib/services/upload/validators/splitstep-validator";
import type { VideoProbe } from "@/lib/video/probe";
import { formatDiffersLine } from "@/lib/matches/edit-match-copy";
import { stackedGreyBars } from "../scripts/eyes-on/grey-bars.mjs";
import { createLoader, marker } from "./fixtures/vm-modules";

/**
 * One grey bar per place. Each place that has several grey notes is rendered
 * here with every note switched on at once: one bar must come out, and the
 * most important one. A new note in one of these places belongs in its
 * `NoticeSlot` and in the table below.
 * (`.skills/advantage-analytics-design/reference/primitives.md`, Notice strips.)
 */

const BAR =
  /<div[^>]*class="[^"]*bg-\[var\(--surface-subtle\)\] px-3 py-2\.5 text-\[11px\][^"]*"[^>]*>(.*?)<\/div>/g;
const CAUTION = /class="[^"]*bg-\[var\(--warning-bg\)\][^"]*"/g;
/** The words of every grey bar in the markup. */
const bars = (html: string) =>
  [...html.matchAll(BAR)].map((m) =>
    m[1]
      .replace(/<svg.*?<\/svg>/g, "")
      .replace(/<[^>]+>/g, "")
      .replaceAll("&#x27;", "'"),
  );

const DETAIL = "src/components/dashboard/matches/match-detail/";
const AUTOMATIC =
  "These numbers come from automatic analysis and may change after Advantage reviews the match.";

/** Loaded for real; every other import is a marker. */
const REAL: Record<string, string> = {
  "@/lib/utils": "src/lib/utils.ts",
  "@/lib/data/match-verification": "src/lib/data/match-verification.ts",
  "@/components/ui/notice-slot": "src/components/ui/notice-slot.tsx",
  "@/components/dashboard/matches/new-match-wizard/styles":
    "src/components/dashboard/matches/new-match-wizard/styles.ts",
};

function statistics({
  pending = false,
  verified = false,
  justVerified = false,
  wrongGame = false,
  practice = false,
  toCheck = null,
}: {
  pending?: boolean;
  verified?: boolean;
  justVerified?: boolean;
  wrongGame?: boolean;
  practice?: boolean;
  toCheck?: number | null;
}): string[] {
  const real = createLoader();
  const match = {
    id: "m",
    verification: verified ? { verifiedAt: "2026-12-01T00:00:00Z" } : null,
    verificationPending: pending,
    isPractice: practice,
  };
  const stubs: Record<string, unknown> = {
    "@/components/dashboard/matches/match-data-provider": {
      useMatchData: () => ({ match, points: [{ id: "p" }] }),
    },
    [`@/${DETAIL.slice(4)}match-report-context`]: {
      useMatchReport: () => ({
        meta: { statsPublished: true, foldUnreconciled: wrongGame },
      }),
    },
    [`@/${DETAIL.slice(4)}match-report`]: {
      MatchReport: { Insight: marker("Insight") },
    },
    [`@/${DETAIL.slice(4)}check-first-notice`]: {
      useCheckFirstCount: () => toCheck,
    },
    [`@/${DETAIL.slice(4)}verification-watch`]: {
      useJustVerified: () => justVerified,
    },
    [`@/${DETAIL.slice(4)}use-match-sides`]: {
      useMatchSides: () => ({ you: { name: "A" }, opp: { name: "B" } }),
    },
    "@/lib/data/match-utils": {
      surnameLabels: (a: string, b: string) => [a, b],
    },
  };
  const loader = createLoader({
    markUnknown: true,
    stubs: new Proxy(stubs, {
      has: (target, id) =>
        id in target || String(id).startsWith("@/") || String(id)[0] === ".",
      get: (target, id) => {
        const name = String(id);
        if (name in target) return target[name];
        if (name in REAL) return real.load(REAL[name]);
        return new Proxy({}, { get: (_, n) => marker(String(n)) });
      },
    }),
  });
  const view = loader.load(DETAIL + "statistics-view.tsx")
    .StatisticsView as React.ComponentType;
  return bars(renderToStaticMarkup(React.createElement(view)));
}

test.describe("Statistics", () => {
  test("whatever is true at once, one bar at most", () => {
    const flags = [false, true];
    for (const pending of flags)
      for (const verified of flags)
        for (const justVerified of flags)
          for (const wrongGame of flags)
            for (const practice of flags)
              for (const toCheck of [null, 3]) {
                const on = {
                  pending,
                  verified,
                  justVerified,
                  wrongGame,
                  practice,
                  toCheck,
                };
                expect(
                  statistics(on).length,
                  JSON.stringify(on),
                ).toBeLessThanOrEqual(toCheck === null ? 1 : 0);
              }
  });

  test("automatic analysis and the wrong game share one bar", () => {
    expect(
      statistics({ pending: true, wrongGame: true, practice: true }),
    ).toEqual([`${AUTOMATIC} Some points may sit in the wrong game.`]);
    expect(statistics({ pending: true })).toEqual([AUTOMATIC]);
  });

  test("the order when nothing is pending: updated, wrong game, practice", () => {
    const rest = { wrongGame: true, practice: true };
    expect(
      statistics({ verified: true, justVerified: true, ...rest })[0],
    ).toContain("updated after review");
    expect(statistics(rest)).toEqual([
      "Some points may sit in the wrong game. The score shown is the one you entered.",
    ]);
    expect(statistics({ practice: true })[0]).toContain("Practice.");
  });
});

test("the points-to-check bar carries the wrong game, since it hides that note", () => {
  const bar = (foldUnreconciled: boolean, view = "statistics") => {
    const loader = createLoader({
      stubs: {
        "@/components/dashboard/matches/match-data-provider": {
          useMatchData: () => ({ match: { toCheck: 3, createdBy: "u" } }),
        },
        [`@/${DETAIL.slice(4)}match-report-context`]: {
          useMatchReport: () => ({
            meta: { canClean: true, foldUnreconciled },
            state: { view, checkLeft: null },
            actions: {},
          }),
        },
        [`@/${DETAIL.slice(4)}film/film-room-prefs`]: {
          CHECK_INTRO_SEEN_EVENT: "seen",
          readCheckIntroSeen: () => false,
        },
        "@/components/dashboard/workspace-provider": {
          useOptionalWorkspace: () => ({ viewer: { id: "u" } }),
        },
        // The server render draws only its place; this is the browser's answer.
        react: {
          ...React,
          useSyncExternalStore: (_: unknown, get: () => unknown) => get(),
        },
      },
    });
    const notice = loader.load(DETAIL + "check-first-notice.tsx")
      .CheckFirstNotice as React.ComponentType;
    return bars(renderToStaticMarkup(React.createElement(notice)));
  };
  expect(bar(true)).toHaveLength(1);
  expect(bar(true)[0]).toContain("3 points.");
  expect(bar(true)[0]).toContain("Some points may sit in the wrong game.");
  expect(bar(false)[0]).toContain("Your stats are ready either way.");
  // Video's points list ends in the number and the button already.
  expect(bar(false, "film")).toEqual([]);
});

const phone = {
  width: 3840,
  height: 2160,
  durationSeconds: 5520,
  fps: 30,
  averageFps: 29.94,
  mimeType: "video/quicktime",
  sizeBytes: 3_900_000_000,
  videoCodec: "hevc",
  canConvert: true,
} as VideoProbe;

function fileStep(probe: VideoProbe | null, hours: boolean): string {
  const loader = createLoader({
    stubs: { "next/link": marker("Link"), "next/image": marker("Image") },
  });
  const styles = loader.load(
    "src/components/dashboard/matches/new-match-wizard/styles.ts",
  ) as { noteStripCls: string };
  const step = loader.load(
    "src/components/dashboard/matches/new-match-wizard/FileStepContent.tsx",
  ).FileStepContent as React.ComponentType<Record<string, unknown>>;
  const result = probe ? evaluateVideoProbe(probe) : null;
  if (result) expect(result.success, result.error).toBe(true);
  return renderToStaticMarkup(
    React.createElement(step, {
      kind: "processing",
      selectedProvider: "splitstep",
      subjectFirstName: null,
      uploadedFile: probe
        ? { name: "m.mov", size: "3.9 GB", status: "ready" }
        : null,
      probe,
      warnings: result?.warnings ?? [],
      notes: result?.notes ?? [],
      notices: result?.notices ?? [],
      hoursNote: hours
        ? React.createElement(
            "div",
            { className: styles.noteStripCls },
            "Hours",
          )
        : null,
      busy: false,
      error: null,
      parsingState: {
        isParsing: false,
        parseError: null,
        parseWarnings: [],
        parseSuccess: false,
      },
      formData: {},
      acceptString: ".mov",
      isOver: false,
    }),
  );
}

test.describe("the upload wizard's file step", () => {
  test("converting, a few dropped frames and short hours: the convert bar alone", () => {
    const html = fileStep(phone, true);
    expect(bars(html)).toHaveLength(1);
    expect(bars(html)[0]).toContain("Keep the tab open");
    // The dropped frames are not lost: they sit on the frame rate's own row.
    expect(html).toContain("Dropping a few frames is normal");
  });

  test("then hours, then nothing is uploading yet", () => {
    const plain = { ...phone, width: 1920, height: 1080, videoCodec: "avc" };
    expect(bars(fileStep(plain, true))).toEqual(["Hours"]);
    expect(bars(fileStep(plain, false))[0]).toContain("Nothing is uploading");
    expect(bars(fileStep(null, true))).toEqual(["Hours"]);
  });

  test("under a caution, hours stay in the footer", () => {
    const slow = {
      ...phone,
      width: 1920,
      height: 1080,
      videoCodec: "avc",
      fps: 25,
      averageFps: 25,
    };
    const html = fileStep(slow, true);
    expect(html.match(CAUTION)).toHaveLength(1);
    expect(bars(html)).toEqual([]);
  });
});

test.describe("Edit match", () => {
  test("a different event format is a line of text, not a second bar", () => {
    const source = readFileSync(
      "src/components/dashboard/matches/match-actions/edit-match-dialog.tsx",
      "utf8",
    );
    // From the picked line's section to its closing lines: one grey bar.
    const section = source.slice(
      source.indexOf("{linked || pendingLine ? ("),
      source.indexOf("<LinkedEventLine"),
    );
    expect(section.length).toBeGreaterThan(500);
    expect(section.match(/noteStripCls/g)).toHaveLength(1);
    expect(section).toMatch(/<span>\s*\{formatDiffersLine\(/);
  });

  test("the line names both formats, as nothing above it may", () => {
    expect(
      formatDiffersLine(
        "dual",
        { bestOf: 3, adScoring: false, playOnLets: null },
        { bestOf: 3, adScoring: true, playOnLets: null },
      ),
    ).toBe(
      "The dual is set to best of 3, no-ad. This match stays best of 3, ad, and the line shows the score as entered.",
    );
  });
});

test("the eyes-on check finds two stacked bars, and only those", async ({
  page,
}) => {
  const bar = (text: string) =>
    `<div class="bg-[var(--surface-subtle)] px-3 py-2.5 text-[11px]" style="height:36px">${text}</div>`;
  const stacks = async (html: string) => {
    await page.setContent(html);
    return page.evaluate(stackedGreyBars);
  };
  expect(await stacks(`${bar("a")}<br />${bar("b")}`)).toEqual(['"a" / "b"']);
  expect(await stacks(bar("a"))).toEqual([]);
  // Two sections of a form, and a bar behind an open dialog.
  expect(
    await stacks(`${bar("a")}<div style="height:120px"></div>${bar("b")}`),
  ).toEqual([]);
  expect(
    await stacks(`${bar("a")}<div role="dialog">${bar("b")}</div>`),
  ).toEqual([]);
});
