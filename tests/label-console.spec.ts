import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";

import { expect, test, type Page } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { runReviewAnswer } from "@/components/admin/labels/review-answer";
import {
  fromCourt,
  fromCourtInHalf,
} from "@/components/admin/labels/court-geometry";
import {
  LABEL_MARK_META,
  type LabelMark,
  type LabelMarkCode,
  type LabelMarks,
} from "@/lib/services/labels/marks";
import type {
  LabelPoint,
  LabelSession,
  LabelVideo,
} from "@/lib/services/labels/session";
import { count, tag as tagOf, text } from "./fixtures/html-probe";
import { applyUndoDiff } from "@/lib/services/labels/undo-diff";
import {
  FIXTURE_POINT_IDS,
  editContext,
  labelPoint,
  labelSessionFixture,
  labelShot,
} from "./fixtures/label-session";
import { createLoader } from "./fixtures/vm-modules";

/** The labelling console, rendered offline from the fixture session: docked side unless a render asks for `black`. */

type ConsoleProps = {
  session: LabelSession;
  video: LabelVideo | null;
  initialExpandedPointId?: string | null;
  initialSelectedShotId?: string | null;
  initialVideoTime?: number | null;
  initialPointFocus?:
    { mode: "follow" } | { mode: "held"; pointId: string | null };
  initialLayoutMode?: "overview" | "black";
  initialReviewMode?: boolean;
  marks?: LabelMarks | null;
  upload?: unknown;
  initialRailWidth?: number;
  onSaveShot?: (...args: unknown[]) => Promise<unknown>;
  onSavePoint?: (...args: unknown[]) => Promise<unknown>;
};

/** Save functions that are never called by a static render. */
const SAVES = {
  onSaveShot: async () => ({ ok: true, status: "edited" }),
  onSavePoint: async () => ({ ok: true, status: "edited" }),
};

/** The markup of one row, up to the next row of any kind. */
function rowMarkup(html: string, attr: string): string {
  const start = html.indexOf(attr);
  expect(start).toBeGreaterThan(-1);
  const next = html.indexOf("data-row=", start + attr.length);
  return html.slice(start, next === -1 ? undefined : next);
}

/** A mounted editor: a text field, or a dropdown (`SelectEditor`). */
const EDITORS = /data-select-editor|<input|<textarea/g;

function render(props: ConsoleProps): string {
  const { LabelConsole } = createLoader().load(
    "src/components/admin/labels/label-console.tsx",
  ) as { LabelConsole: React.ComponentType<ConsoleProps> };
  return renderToStaticMarkup(React.createElement(LabelConsole, props));
}

/** The markup of the expanded point's shot panel, up to the next point. */
function shotPanel(html: string, pointId: string): string {
  const start = html.indexOf(`data-shots-for="${pointId}"`);
  expect(start).toBeGreaterThan(-1);
  const next = html.indexOf('data-row="point"', start);
  const deleted = html.indexOf('data-row="deleted-point"', start);
  const ends = [next, deleted].filter((i) => i > -1);
  return html.slice(start, ends.length ? Math.min(...ends) : undefined);
}

test("the overview is the match's data, read: no film, no court, no rail, one way in", () => {
  const html = render({
    session: labelSessionFixture(),
    video: null,
    initialLayoutMode: "overview",
    ...SAVES,
  });
  expect(html).toContain('data-label-layout-mode="overview"');
  expect(html).toContain("data-label-dashboard");
  // Nothing to label with: the film, the court and the points rail are not
  // mounted, and neither is the Layout menu that used to offer them.
  expect(html).not.toContain("<video");
  expect(html).not.toContain("data-label-rail-header");
  expect(html).not.toContain('data-row="point"');
  expect(html).not.toContain("data-label-layout=");
  expect(html).not.toContain("data-undo-last");
  // One primary, which opens full screen.
  expect(html.match(/data-open-labelling=""/g)).toHaveLength(1);
  // No upload was handed in, and the page says so rather than leaving the
  // card out.
  expect(text(html)).toContain("The upload’s inputs could not be read.");
});

test("the admin's overview is one column: flags left, the upload's inputs, the publish checklist", () => {
  const upload = {
    playedAt: "2026-08-27T19:10:00Z",
    event: "vs Columbia University",
    round: null,
    matchType: "singles",
    courtType: "Indoor Hard Court",
    bestOf: 3,
    adScoring: false,
    playOnLets: true,
    enteredScore: "4–6, 6–0, 5–2",
    score: { player1: [4, 6, 5], player2: [6, 0, 2] },
    gamesTo: null,
    onScheduledLine: false,
    verified: false,
    player1: { hand: "right", backhand: "two-handed" },
    player2: { hand: null, backhand: null },
    fixedCamera: true,
    topPlayerIsPlayer1: false,
    playersSwitched: false,
    switchedBy: null,
    nextAnalysis: {},
    trim: { start: 26.3, end: 7044.2 },
    submittedAt: "2026-08-29T19:02:36Z",
    analysedAt: "2026-08-29T20:14:18Z",
    uploadedBy: "Sam Uploader",
    program: "Dartmouth College · Women’s",
    programCrestUrl: null,
    confidence: "low",
  };
  const html = render({
    session: labelSessionFixture(),
    video: null,
    initialLayoutMode: "overview",
    upload,
    ...SAVES,
  } as ConsoleProps);
  // One full-width column: the flags left, the checklist as the body, and the
  // upload's inputs. No Left to check, no statistics and no Score card.
  expect(
    [...html.matchAll(/data-dashboard-card="([^"]*)"/g)].map((m) => m[1]),
  ).toEqual(["Progress", "Entered at upload", "Before you publish"]);
  // Full width, like Matches and Teams: no centred max-width column.
  expect(html).toMatch(
    /data-label-dashboard=""[^>]*>\s*<div class="flex w-full flex-col gap-7">/,
  );
  expect(html).not.toContain("max-w-[880px]");
  // No design switch any more: one layout.
  expect(html).not.toContain("data-dashboard-design");
  // The inputs, as entered: the side that decides who every stroke is by,
  // the raw style values in words, and what was left blank said so.
  const out = text(html);
  expect(out).toContain("Far Elena Vargas Not entered Not entered");
  expect(out).toContain("Near Jordan Lee Right Two-handed");
  expect(out).toContain("Score 4–6, 6–0, 5–2");
  expect(out).toContain("Format Best of 3");
  expect(out).toContain("Let serves Play on");
  expect(out).toContain("Court Hard · Indoor");
  // Read-only here (no operations): values as words, and no switch.
  expect(out).toContain("Scoring Ad");
  expect(out).toContain("Analysed 0:26 to 1:57:24");
  expect(html).not.toContain("data-switch-session-players");
  // The header names the program beside both players.
  expect(
    html.slice(
      html.indexOf("data-console-header"),
      html.indexOf("data-label-dashboard"),
    ),
  ).toContain("Dartmouth College · Women’s");
  // The checklist: six things, each done, open or blocking, in words. The
  // admin works until the flags are resolved, not every point.
  const states = [...html.matchAll(/data-publish-check="([^"]*)"/g)].map(
    (m) => m[1],
  );
  expect(states).toHaveLength(6);
  for (const state of states) {
    expect(["done", "open", "blocking"]).toContain(state);
  }
  expect(
    [...html.matchAll(/data-check-title="([^"]*)"/g)].map((m) => m[1]),
  ).toEqual([
    "Score adds up",
    "Every point can be written",
    "Nothing left to fix first",
    "Nothing left worth a look",
    "Every game finished",
    "Every error marked",
  ]);
  expect(out).not.toContain("Every point checked");
  expect(out).not.toContain("still to check");
  // Nothing on the page counts points checked; the header does that.
  const dashboard = html.slice(html.indexOf("data-label-dashboard"));
  expect(text(dashboard)).not.toContain("points checked");
  expect(dashboard).not.toContain('role="img" aria-label="1 of 3');
});

test("a video that ends early holds no set to the record", () => {
  const html = render({
    session: { ...labelSessionFixture(), videoEndsEarly: true },
    video: null,
    initialLayoutMode: "overview",
    ...SAVES,
  } as ConsoleProps);
  const out = text(html);
  expect(out).toContain("The video ends before the match does");
  expect(out).not.toContain("against a record of");
});

test("one row per live point, and a marker for the deleted one", () => {
  const html = render({
    session: labelSessionFixture(),
    video: null,
    initialExpandedPointId: null,
  });
  expect(count(html, /data-row="point"/g)).toBe(3);
  expect(count(html, /data-row="deleted-point"/g)).toBe(1);
  expect(text(html)).toContain("Deleted point");
  // Collapsed: no strokes are drawn at all.
  expect(count(html, /data-row="shot"/g)).toBe(0);
  expect(html).not.toContain("Deleted shot");
});

test("an expanded point folds its shots out in video order", () => {
  const html = render({
    session: labelSessionFixture(),
    video: null,
    initialExpandedPointId: FIXTURE_POINT_IDS.P1,
  });
  const panel = shotPanel(html, FIXTURE_POINT_IDS.P1);

  // Three live strokes plus one tombstone, all inside point 1's panel.
  expect(count(panel, /data-row="shot"/g)).toBe(3);
  expect(count(html, /data-row="shot"/g)).toBe(3);
  expect(text(panel)).toContain("Deleted shot");

  // Serve (41:12.0), the edited return (41:13.1), the tombstone (41:13.6),
  // the added forehand (41:14.4) — the fixture lists them out of order.
  const ids = [...panel.matchAll(/data-shot-id="([^"]+)"/g)].map((m) => m[1]);
  expect(ids).toEqual(["s-serve", "s-return", "s-added"]);
  const panelText = text(panel);
  // Number · time · player's name · stroke · spin · direction · result.
  expect(panelText).toContain("1 41:12.0 Lee First serve Flat T In 2 ");
  expect(panelText).toContain(
    "2 41:13.1 Vargas Backhand Topspin Crosscourt In",
  );
  // The added stroke has no spin yet: an em dash, named.
  expect(panelText).toContain(
    "3 41:14.4 Lee Forehand — Not set Crosscourt Out",
  );
  expect(panelText.indexOf("Deleted shot")).toBeLessThan(
    panelText.indexOf("41:14.4"),
  );
});

test("defaults to the first point still to check", () => {
  const html = render({ session: labelSessionFixture(), video: null });
  expect(html).toContain(`data-shots-for="${FIXTURE_POINT_IDS.P1}"`);
  expect(html).toMatch(/data-court-title="[^"]*"[^>]*>Point 1</);
});

/** The court's marks layer, the `<svg data-court-marks>` and its children. */
function courtMarks(html: string): string {
  const match = /<svg[^>]*data-court-marks=""[^>]*>([\s\S]*?)<\/svg>/.exec(
    html,
  );
  expect(match).not.toBeNull();
  return match![1];
}

test("the court is board 08's art, showing the rally one stroke at a time (T22)", () => {
  // Nothing selected, before the video moves: the whole court, as a picture,
  // with nothing on it — the marks follow the film, never the whole point.
  const still = render({
    session: labelSessionFixture(),
    video: null,
    initialExpandedPointId: FIXTURE_POINT_IDS.P1,
  });
  expect(still).toContain('data-court-view="whole"');
  expect(still).not.toContain("data-court-target");
  expect(still).toContain('aria-label="Court with no strokes placed"');
  expect(courtMarks(still)).not.toContain("<circle");
  // No switch until something is being placed.
  expect(still).not.toContain("data-court-steps");

  // At the serve's contact (41:12.0): its ring, and the ball not yet down.
  const serve = render({
    session: labelSessionFixture(),
    video: null,
    initialExpandedPointId: FIXTURE_POINT_IDS.P1,
    initialVideoTime: 2472.0,
  });
  expect(count(serve, /data-court-hit/g)).toBe(1);
  expect(count(serve, /data-court-landed/g)).toBe(0);
  const serveAt = fromCourt({ x: -0.8, y: -0.32 });
  expect(serve).toContain(
    `data-court-hit="" cx="${serveAt.sx.toFixed(2)}%" cy="${serveAt.sy.toFixed(2)}%"`,
  );
  expect(serve).toMatch(/data-court-hit=""[^>]*style="opacity:1;/);
});

test("a selected stroke is on the court alone, at full strength (T22)", () => {
  // Editable: the placing court, whole, under the return's own heading.
  const html = render({
    session: labelSessionFixture(),
    video: null,
    initialExpandedPointId: FIXTURE_POINT_IDS.P1,
    initialSelectedShotId: "s-return",
    initialVideoTime: 2477.7,
    ...SAVES,
  });
  expect(html).toContain('data-place-court=""');
  // The return's own landing is the only one numbered: no next shot.
  const placing = html.slice(html.indexOf("data-clean-court"));
  expect(placing.match(/text-\[9px\] leading-none/g)).toHaveLength(1);
  expect(html).toContain('data-court-view="whole"');
  expect(html).toMatch(/data-court-title=""[^>]*>Shot 2 · Backhand · /);
  // The pointer says hit or landing: no sentence, no key, no zoom buttons,
  // and no estimate box until there is something to call one.
  expect(html).not.toContain("Shift swaps them");
  expect(html).not.toContain("data-court-legend");
  expect(html).not.toContain("data-court-zoom");
  expect(html).not.toContain("data-court-estimate-box");
  expect(html).not.toContain("data-court-steps");

  // Read-only: the whole court, still that one stroke.
  const readOnly = render({
    session: labelSessionFixture(),
    video: null,
    initialExpandedPointId: FIXTURE_POINT_IDS.P1,
    initialSelectedShotId: "s-return",
    initialVideoTime: 2477.7,
  });
  expect(readOnly).toContain('data-court-view="whole"');
  expect(count(readOnly, /data-court-hit/g)).toBe(1);
  expect(count(readOnly, /data-court-landed/g)).toBe(1);
  expect(readOnly).not.toContain("data-selected-ring");
});

test("a selected stroke with no coordinates yet is a blank court, still clickable (T22)", () => {
  const html = render({
    session: labelSessionFixture(),
    video: null,
    initialExpandedPointId: FIXTURE_POINT_IDS.P2,
    initialSelectedShotId: "s-ace",
    initialVideoTime: 2490.2,
    ...SAVES,
  });
  expect(html).toContain('data-clean-court=""');
  expect(html).toMatch(/data-court-title=""[^>]*>Shot 1 · /);
  expect(html).not.toContain("data-court-label");
});

test("the video is the signed file, or a quiet frame without one", () => {
  const withVideo = render({
    session: labelSessionFixture(),
    video: { url: "https://example.test/v.mp4?sig=x", startTimeSeconds: 0 },
  });
  expect(withVideo).toContain('src="https://example.test/v.mp4?sig=x"');

  const without = render({ session: labelSessionFixture(), video: null });
  expect(without).not.toContain("<video");
  expect(text(without)).toContain("No video for this job");
});

test.describe("the Now playing pill", () => {
  /** The pill's opening tag. */
  function pill(html: string): string {
    const at = html.indexOf("data-label-follow-pill");
    expect(at).toBeGreaterThan(-1);
    return html.slice(html.lastIndexOf("<", at), html.indexOf(">", at) + 1);
  }

  test("held while a point plays: the film room's words, over the rail's top-centre", () => {
    const html = render({
      session: labelSessionFixture(),
      video: null,
      initialPointFocus: { mode: "held", pointId: FIXTURE_POINT_IDS.P1 },
      initialVideoTime: 2490.5,
    });
    const tag = pill(html);
    expect(tag).toContain('type="button"');
    // The list's own number, as the transport prints it.
    expect(tag).toContain(
      'aria-label="Now playing: point 2 — follow playback"',
    );
    expect(text(html.slice(html.indexOf("data-label-follow-pill")))).toContain(
      "Now playing · Point 2",
    );
    expect(html.indexOf("data-label-follow-pill")).toBeGreaterThan(
      html.indexOf("data-label-rail-scroller"),
    );
  });

  test("held on the playing point itself still gets one (T24)", () => {
    const html = render({
      session: labelSessionFixture(),
      video: null,
      initialPointFocus: { mode: "held", pointId: FIXTURE_POINT_IDS.P2 },
      initialVideoTime: 2490.5,
    });
    expect(html).toContain("data-label-follow-pill");
    expect(html).toContain(`data-shots-for="${FIXTURE_POINT_IDS.P2}"`);
  });

  test("absent while following", () => {
    for (const initialPointFocus of [undefined, { mode: "follow" } as const]) {
      const html = render({
        session: labelSessionFixture(),
        video: null,
        initialPointFocus,
        initialVideoTime: 2490.5,
      });
      expect(html).not.toContain("data-label-follow-pill");
    }
  });

  test("absent in dead time, and before the video moves", () => {
    for (const initialVideoTime of [undefined, null, 100, 2480, 9999]) {
      const html = render({
        session: labelSessionFixture(),
        video: null,
        initialPointFocus: { mode: "held", pointId: FIXTURE_POINT_IDS.P1 },
        initialVideoTime,
      });
      expect(html, String(initialVideoTime)).not.toContain(
        "data-label-follow-pill",
      );
      // Held keeps its point open with nothing playing.
      expect(html).toContain(`data-shots-for="${FIXTURE_POINT_IDS.P1}"`);
    }
  });
});

test("no labels component reads a flags field", () => {
  // A read or a key, not the word: prose and copy may say "flags".
  const dir = path.resolve("src/components/admin/labels");
  for (const file of readdirSync(dir)) {
    const source = readFileSync(path.join(dir, file), "utf8");
    expect(source, file).not.toMatch(
      /\.flags\b|\bflags\s*[:=?]|\[\s*["'`]flags["'`]\s*\]|\{[^}]*\bflags\b[^}]*\}\s*=/,
    );
  }
});

test.describe("editing (T6)", () => {
  test("without a way to save, the console is read-only", () => {
    const html = render({
      session: labelSessionFixture(),
      video: null,
      initialExpandedPointId: FIXTURE_POINT_IDS.P1,
      initialSelectedShotId: "s-return",
    });
    expect(count(html, EDITORS)).toBe(0);
    expect(html).not.toContain('role="button" tabindex="0"');
    // Read-only: the whole court, nothing to click, no switch.
    expect(html).not.toContain("data-court-target");
    expect(html).toContain('data-court-view="whole"');
    expect(html).not.toContain("data-court-steps");
  });

  test("a complete session is read-only too", () => {
    const html = render({
      session: { ...labelSessionFixture(), status: "complete" },
      video: null,
      initialExpandedPointId: FIXTURE_POINT_IDS.P1,
      initialSelectedShotId: "s-return",
      ...SAVES,
    });
    expect(count(html, EDITORS)).toBe(0);
    // The page's own header is the overview's.
    const overview = render({
      session: { ...labelSessionFixture(), status: "complete" },
      video: null,
      initialLayoutMode: "overview",
      ...SAVES,
    });
    expect(text(overview)).toContain("Complete · derivation 0.3.2");
  });

  test("the header carries the match and the save line, and no Save button", () => {
    const html = render({
      session: labelSessionFixture(),
      video: null,
      initialLayoutMode: "overview",
      ...SAVES,
    });
    const out = text(html);
    expect(out).toContain("Jordan Lee vs Elena Vargas");
    // The body counts the work in flags left; the admin's header no longer
    // counts points checked beside it.
    const header = html.slice(
      html.indexOf("data-console-header"),
      html.indexOf("data-label-dashboard"),
    );
    expect(text(header)).not.toContain("points checked");
    // The header runs full width with the body, sharing its edges.
    expect(header).toMatch(
      /^data-console-header="" class="flex shrink-0 items-end justify-between gap-8">/,
    );
    expect(out).toContain("derivation 0.3.2");
    expect(html).toContain('data-save-status="idle"');
    expect(html).not.toMatch(/<button[^>]*>(?:(?!<\/button>)[\s\S])*\bSave\b/);
  });

  test("the save line reads Saved · just now, or the error", () => {
    const { LabelSaveStatus } = createLoader().load(
      "src/components/admin/labels/label-save-status.tsx",
    ) as {
      LabelSaveStatus: React.ComponentType<{ status: unknown; now?: number }>;
    };
    const at = 1_000_000;
    const saved = renderToStaticMarkup(
      React.createElement(LabelSaveStatus, {
        status: { pending: 0, last: { kind: "saved", at } },
        now: at + 1_000,
      }),
    );
    expect(saved).toContain('data-save-status="saved"');
    expect(text(saved)).toBe("Saved · just now");

    const failed = renderToStaticMarkup(
      React.createElement(LabelSaveStatus, {
        status: {
          pending: 0,
          last: { kind: "error", message: "write refused" },
        },
        now: at,
      }),
    );
    expect(failed).toContain('role="alert"');
    expect(text(failed)).toBe("Not saved · write refused");
  });
});

test.describe("the playing row", () => {
  const PLAYING = /data-playing="true"/g;

  test("marks the point and the stroke the video is on", () => {
    const html = render({
      session: labelSessionFixture(),
      video: null,
      initialExpandedPointId: FIXTURE_POINT_IDS.P1,
      // Between the return (2473.1) and the added forehand (2474.4).
      initialVideoTime: 2473.4,
      ...SAVES,
    });
    expect(count(html, PLAYING)).toBe(2);
    expect(
      rowMarkup(html, `data-point-id="${FIXTURE_POINT_IDS.P1}"`),
    ).toContain('data-playing="true"');
    const playing = rowMarkup(html, 'data-shot-id="s-return"');
    expect(playing).toContain('data-playing="true"');
    expect(text(playing)).toContain("2 , playing 41:13.1 Vargas");
    expect(rowMarkup(html, 'data-shot-id="s-serve"')).not.toContain(
      "data-playing",
    );
    expect(rowMarkup(html, 'data-shot-id="s-added"')).not.toContain(
      "data-playing",
    );
    // A mark, not a selection: nothing is selected and no editor mounts.
    expect(html).not.toContain("data-selected");
    expect(count(html, EDITORS)).toBe(0);
  });

  test("following, the playing point is the open one", () => {
    const html = render({
      session: labelSessionFixture(),
      video: null,
      initialExpandedPointId: FIXTURE_POINT_IDS.P1,
      // Point 2's ace.
      initialVideoTime: 2490.5,
    });
    // The point row and, unfolded under it, the playing stroke.
    expect(count(html, PLAYING)).toBe(2);
    expect(
      rowMarkup(html, `data-point-id="${FIXTURE_POINT_IDS.P2}"`),
    ).toContain('data-playing="true"');
    expect(rowMarkup(html, 'data-shot-id="s-ace"')).toContain(
      'data-playing="true"',
    );
    // Point 1 folds away; the court moves with the video.
    expect(html).toContain(`data-shots-for="${FIXTURE_POINT_IDS.P2}"`);
    expect(html).not.toContain(`data-shots-for="${FIXTURE_POINT_IDS.P1}"`);
    expect(html).toMatch(/data-court-title="[^"]*"[^>]*>Point 2</);
    // The playing stroke is the lit one: "Shot 1 of 1 · <its hitter>".
    expect(html).toMatch(/data-court-subtitle="[^"]*"[^>]*>Shot 1 of 1 · /);
    // Following: nothing to return to, so no pill.
    expect(html).not.toContain("data-label-follow-pill");
    expect(text(html)).not.toContain("Now playing");
  });

  test("held, the pin holds while another point plays — one well, the held one's (T10)", () => {
    const html = render({
      session: labelSessionFixture(),
      video: null,
      initialExpandedPointId: FIXTURE_POINT_IDS.P1,
      initialPointFocus: { mode: "held", pointId: FIXTURE_POINT_IDS.P1 },
      // Point 2's ace.
      initialVideoTime: 2490.5,
    });
    // Point 2's row is still lit as the playing one.
    expect(
      rowMarkup(html, `data-point-id="${FIXTURE_POINT_IDS.P2}"`),
    ).toContain('data-playing="true"');
    // Point 1 is the current point: the one well, and the court, are its;
    // point 2 stays folded. The way back to the playing point is offered.
    expect(html).toContain(`data-shots-for="${FIXTURE_POINT_IDS.P1}"`);
    expect(html).not.toContain(`data-shots-for="${FIXTURE_POINT_IDS.P2}"`);
    expect(count(html, /data-shots-for=/g)).toBe(1);
    expect(html).toMatch(/data-court-title="[^"]*"[^>]*>Point 1</);
    expect(html).toContain(
      'aria-label="Now playing: point 2 — follow playback"',
    );
  });

  test("held with a stroke of the held point selected, the selection stays while another point plays", () => {
    const html = render({
      session: labelSessionFixture(),
      video: null,
      initialPointFocus: { mode: "held", pointId: FIXTURE_POINT_IDS.P1 },
      initialSelectedShotId: "s-return",
      initialVideoTime: 2490.5,
    });
    expect(rowMarkup(html, 'data-shot-id="s-return"')).toContain(
      "data-selected",
    );
  });

  test("following, a stroke selected in a point the film has left is let go", () => {
    const html = render({
      session: labelSessionFixture(),
      video: null,
      initialPointFocus: { mode: "follow" },
      initialSelectedShotId: "s-return",
      initialVideoTime: 2490.5,
    });
    // Point 2 is current, and point 1's stroke is no longer selected: no
    // stroke key or court click can reach a point the well does not show.
    expect(html).toContain(`data-shots-for="${FIXTURE_POINT_IDS.P2}"`);
    expect(html).not.toContain("data-selected");
  });

  test("held with nothing named, the playing point is still the current one", () => {
    const html = render({
      session: labelSessionFixture(),
      video: null,
      initialPointFocus: { mode: "held", pointId: null },
      initialVideoTime: 2490.5,
    });
    expect(count(html, PLAYING)).toBe(2);
    expect(html).toContain(`data-shots-for="${FIXTURE_POINT_IDS.P2}"`);
    expect(html).not.toContain(`data-shots-for="${FIXTURE_POINT_IDS.P1}"`);
    // The court follows the current point, whatever is held.
    expect(html).toMatch(/data-court-title="[^"]*"[^>]*>Point 2</);
    // The way back is still there.
    expect(html).toContain("data-label-follow-pill");
  });

  // T21: the points rail's 2px blue rule, on the playing point row only.
  test.describe("the progress rule", () => {
    const RULE = /data-playing-rule=""/g;
    const ruleOf = (row: string) =>
      row.match(
        /<span aria-hidden="true" data-playing-rule="" class="([^"]*)" style="width:([^"]*)"/,
      );

    test("the playing row draws it from the film's clock", () => {
      const html = render({
        session: labelSessionFixture(),
        video: null,
        initialPointFocus: { mode: "held", pointId: null },
        // Inside P1: its serve is at 2472.0.
        initialVideoTime: 2473.4,
      });
      expect(count(html, RULE)).toBe(1);
      const row = rowMarkup(html, `data-point-id="${FIXTURE_POINT_IDS.P1}"`);
      expect(row).toContain('data-playing="true"');
      const rule = ruleOf(row);
      expect(rule).not.toBeNull();
      expect(
        rule![2].startsWith("clamp(0%, calc((var(--film-t, 0) - 2472)"),
      ).toBe(true);
    });

    test("the window is on the FILE clock: the video's offset comes off", () => {
      const html = render({
        session: labelSessionFixture(),
        video: {
          url: "https://example.test/v.mp4?sig=x",
          startTimeSeconds: 2000,
        },
        initialPointFocus: { mode: "held", pointId: null },
        initialVideoTime: 2473.4,
      });
      const rule = ruleOf(
        rowMarkup(html, `data-point-id="${FIXTURE_POINT_IDS.P1}"`),
      );
      expect(
        rule![2].startsWith("clamp(0%, calc((var(--film-t, 0) - 472)"),
      ).toBe(true);
    });
  });
});

test.describe("the two layouts", () => {
  const VIDEO = {
    url: "https://example.test/v.mp4?sig=x",
    startTimeSeconds: 0,
  };

  /** From `attr`'s tag to `until` (or the end of the render). */
  function from(html: string, attr: string, until?: string): string {
    const start = html.indexOf(attr);
    expect(start, attr).toBeGreaterThan(-1);
    const stop = until === undefined ? -1 : html.indexOf(until, start);
    return html.slice(
      html.lastIndexOf("<", start),
      stop === -1 ? undefined : html.lastIndexOf("<", stop),
    );
  }

  /** The rail's markup, from its `<aside>` to the end of the render. */
  const railOf = (html: string) => from(html, 'data-label-rail=""');

  /** The rail's header, up to its scroller. */
  const railHeader = (html: string) =>
    from(html, "data-label-rail-header", "data-label-rail-scroller");

  test.describe("the rail header", () => {
    test("the rail header's format tail follows adScoring and playOnLets", () => {
      const tail = (adScoring: boolean, playOnLets: boolean) => {
        const html = render({
          session: { ...labelSessionFixture(), adScoring, playOnLets },
          video: VIDEO,
          initialLayoutMode: "black",
        });
        // Off the header's face, full screen being for the data alone: the
        // format is the progress count's tooltip, and an attribute here.
        return /data-match-format="([^"]*)"/.exec(html)?.[1] ?? "";
      };
      expect(tail(true, false)).toBe("Ad scoring · Lets replayed");
      expect(tail(true, true)).toBe("Ad scoring · Lets: play on");
      expect(tail(false, false)).toBe("No-ad scoring · Lets replayed");
    });
  });

  test.describe("the full-screen black view (T33)", () => {
    /** The black layer's markup: from its marker to the confirm dialog or the end. */
    const blackOf = (html: string) => from(html, 'data-label-black=""');

    test("a fixed layer over the page: the film and court on the left, the rail on the right", () => {
      const html = render({
        session: labelSessionFixture(),
        video: VIDEO,
        initialLayoutMode: "black",
        initialRailWidth: 700,
        initialExpandedPointId: FIXTURE_POINT_IDS.P1,
      });
      expect(tagOf(html, "data-label-console")).toContain(
        'data-label-layout-mode="black"',
      );
      // The film room's own mechanism, inside the console's root — not a
      // portal — so `--film-t` reaches the rows.
      expect(html.indexOf('data-label-black=""')).toBeGreaterThan(
        html.indexOf("data-label-console"),
      );

      const black = blackOf(html);
      // The stage: the same player, then the court panel, bare on the black.
      expect(black).toContain("data-label-black-stage");
      expect(black).toContain("data-label-video-frame");
      expect(black).toContain('data-testid="label-video"');
      expect(black).toContain("data-court-art");
      expect(black).toContain('data-court-view="whole"');
      expect(black.indexOf("data-label-video-frame")).toBeLessThan(
        black.indexOf("data-label-black-court"),
      );
      expect(black).toContain("data-court-title");
      // The transport stays with the player.
      expect(black).toContain('aria-label="Previous point"');
      expect(black).toContain('role="slider"');
      expect(count(html, /data-label-video-frame/g)).toBe(1);

      // The rail, as wide as asked, with its handle.
      const rail = railOf(html);
      expect(tagOf(rail, 'data-label-rail=""')).toContain("width:700px");
      expect(tagOf(rail, 'data-label-rail=""')).toContain(
        'data-rail-tone="dark"',
      );
      expect(count(html, /role="separator"/g)).toBe(1);

      // Nothing under the layer to Tab through: the console's own light
      // header is not drawn at all (the rail's header carries its facts and
      // the way out), and the page's chrome is made inert on mount.
      expect(html).not.toContain("data-console-header");
      expect(html).not.toContain("<h1");
      expect(html).not.toContain('data-label-layout=""');
      const view = readFileSync(
        "src/components/admin/labels/label-black-view.tsx",
        "utf8",
      );
      expect(view).toContain("ref={inertOutside}");
      expect(view).toContain("sibling.inert = true;");
      expect(view).toContain("element.inert = false;");
      // Never `body`'s own children: Radix portals live there.
      expect(view).toContain("node.parentElement !== document.body");

      // One view or the other, never both.
      expect(html).not.toContain("data-label-side");
      expect(count(html, /data-label-rail=""/g)).toBe(1);
      expect(count(html, /data-label-rail-scroller/g)).toBe(1);
    });

    test("the rail: a header with the match, the progress, the save line and the way out, over one scroller", () => {
      const html = render({
        session: labelSessionFixture(),
        video: VIDEO,
        initialLayoutMode: "black",
        initialExpandedPointId: FIXTURE_POINT_IDS.P1,
      });
      const rail = railOf(html);
      const header = railHeader(html);
      // The match is the count's name for a reader, not a title.
      expect(text(header)).toMatch(/\d+ \/ \d+/);
      expect(header).toMatch(
        /aria-label="\d+ of \d+ points checked\. Jordan Lee vs Elena Vargas"/,
      );
      // No way to save here, so it says so where it would say Checking.
      expect(text(header)).toContain("Read only");
      expect(header).toContain("data-save-status");
      expect(count(html, /data-save-status=/g)).toBe(1);
      expect(header).toContain('aria-label="Exit full screen"');
      expect(tagOf(header, "data-label-black-exit")).toContain(
        '<button type="button"',
      );
      expect(count(html, /data-label-black-exit/g)).toBe(1);
      // Already full screen: no way in.
      expect(html).not.toContain("data-label-rail-full-screen");
      // The rows: one per live point, the tombstone's marker, the bands,
      // and the well under the open point only.
      expect(count(rail, /data-row="point"/g)).toBe(3);
      expect(count(rail, /data-row="deleted-point"/g)).toBe(1);
      expect(count(rail, /data-game-band="/g)).toBeGreaterThan(0);
      expect(rail).toContain(`data-shots-for="${FIXTURE_POINT_IDS.P1}"`);
      expect(count(rail, /data-shots-well/g)).toBe(1);
      expect(rail).toContain("data-point-sentence");
      expect(rail).toContain('data-row="shot"');
      // The default width, when none is asked for.
      expect(tagOf(rail, 'data-label-rail=""')).toContain("width:640px");
      expect(tagOf(rail, 'role="separator"')).toContain('aria-valuenow="640"');
    });
  });
});

/** Each film crossing renders the console; the rows are `memo`, handed callbacks that keep their identity. */
test.describe("the rail's rows hold still while the film moves", () => {
  const MEMO = Symbol.for("react.memo");
  const LABELS = "src/components/admin/labels";

  test("the rows and the band are memo components; the well under the open row is not", () => {
    const loader = createLoader();
    const rows = loader.load(`${LABELS}/label-black-point-row.tsx`);
    for (const name of [
      "BlackPointRow",
      "BlackDeletedPoint",
      "BlackSuggestedPoint",
      "BlackGameOverflow",
    ]) {
      expect((rows[name] as { $$typeof?: symbol }).$$typeof, name).toBe(MEMO);
    }
    const { LabelGameBand } = loader.load(`${LABELS}/label-game-band.tsx`);
    expect((LabelGameBand as { $$typeof?: symbol }).$$typeof).toBe(MEMO);
    // The open point's well renders with the playing stroke: a plain function.
    const { BlackShotsWell } = loader.load(
      `${LABELS}/label-black-shot-row.tsx`,
    );
    expect(typeof BlackShotsWell).toBe("function");
  });

  test("useLatestHandlers: one identity per name across renders, calling through to the handler", () => {
    type Handlers = { a: (n: number) => number; b: () => string };
    const { useLatestHandlers } = createLoader().load(
      `${LABELS}/label-console.tsx`,
    ) as { useLatestHandlers: (handlers: Handlers) => Handlers };
    const seen: Handlers[] = [];
    const given: Handlers[] = [];
    function Probe() {
      const [pass, setPass] = React.useState(0);
      // Fresh closures on every render, as the console's handlers are.
      const handlers: Handlers = { a: (n) => n + pass, b: () => `b${pass}` };
      given.push(handlers);
      seen.push(useLatestHandlers(handlers));
      // A render-phase update: the same mount renders again, hooks kept.
      if (pass < 2) setPass(pass + 1);
      return null;
    }
    renderToStaticMarkup(React.createElement(Probe));
    expect(seen).toHaveLength(3);
    expect(given[1].a).not.toBe(given[0].a);
    for (const later of seen.slice(1)) {
      expect(later).toBe(seen[0]);
      expect(later.a).toBe(seen[0].a);
      expect(later.b).toBe(seen[0].b);
    }
    // A proxy, not the handler itself, and it calls through. (No effect runs
    // in a static render, so it is the first render's handler that answers.)
    expect(seen[0].a).not.toBe(given[0].a);
    expect(Object.keys(seen[0])).toEqual(["a", "b"]);
    expect(seen[0].a(40)).toBe(40);
    expect(seen[0].b()).toBe("b0");
  });
});

test.describe("a flag jump lands on the point's review step", () => {
  const consoleSource = readFileSync(
    "src/components/admin/labels/label-console.tsx",
    "utf8",
  );
  /** `landOnStep`'s body, up to `findGap`'s comment after it. */
  const landSource = consoleSource.slice(
    consoleSource.indexOf("  function landOnStep("),
    consoleSource.indexOf('"Find the gap": navigation only.'),
  );
  /** `findGap`'s body, up to the jump effect after it. */
  const findGapSource = consoleSource.slice(
    consoleSource.indexOf("  function findGap("),
    consoleSource.indexOf("const pointId = jumpToPointId.current;"),
  );

  test("a court click answers the step only on its own stroke, once both ends are placed — closing its item outside review mode too", () => {
    const placeSource = consoleSource.slice(
      consoleSource.indexOf("  function place(end: PlacementTarget"),
      consoleSource.indexOf("  function placeInNet("),
    );
    // Only once both ends are placed. The step's own stroke: in review mode
    // the step is noted (and the console moves on), outside it the queue
    // stops asking the item and nothing lands. A stroke with no step about
    // it (the one an answer added) forces the move on, in review mode only.
    expect(placeSource).toMatch(
      /if \(placesBothEnds\(withFilledLanding\(shot, following\), next\.patch\)\) \{\n\s+if \(step\?\.target\.shotId === shot\.id\) \{\n\s+if \(reviewMode\) noteAnswered\(\);\n\s+else closeQueuedItem\(\);\n\s+\} else if \(reviewMode && inlineAnchor\?\.strokeId === shot\.id\) \{\n\s+notePlaced\(\);\n\s+\}\n\s+\}/,
    );
    expect(placeSource.match(/noteAnswered\(\)/g)).toHaveLength(1);
    expect(placeSource.match(/closeQueuedItem\(\)/g)).toHaveLength(1);
    expect(placeSource.match(/notePlaced\(\)/g)).toHaveLength(1);
    // No click grows the run-off any more: every contact moves on.
    expect(placeSource).not.toContain("growing");
    // The point's live strokes go in, so a landing moves on to the next.
    expect(placeSource).toMatch(
      /nextPlacement\(\s*from,\s*point,\s*\{ \.\.\.labelShotValues\(shot\), \.\.\.across \},\s*strokes,?\s*\)/,
    );
    expect(placeSource).toContain("placementNotice(");
    // The link: the notice reads the same rule the write does, and a landing
    // moved alone reaches `volleyLinkWrites`.
    expect(placeSource).toMatch(
      /landingTakesContact\(\s*\{ \.\.\.shot, result: patch\.result \?\? shot\.result \},\s*following,\s*landingOnly,?\s*\)/,
    );
    expect(placeSource).toContain(
      "playedOnPatch({ ...across, ...next.patch }, shot, following)",
    );
    // A landing taken across the net with its contact moves alone.
    expect(placeSource).toContain(
      "landingOnly: landingOnly || across !== null,",
    );
    // A dragged mark keeps its stroke, and so does the last one's landing.
    expect(placeSource).toContain(
      "const state = dragged || next.state.shotId === null ? from : next.state;",
    );
    // The net: the landing on it and the call, answering the step as above.
    const netSource = consoleSource.slice(
      consoleSource.indexOf("  function placeInNet("),
      consoleSource.indexOf('  // The court\'s "Linked to shot N"'),
    );
    expect(netSource).toContain("landing_y: BASELINE_M,");
    expect(netSource).toContain('result: "net",');
    expect(netSource).toContain("result_called: true,");
    expect(netSource).toContain("noteAnswered();");
    expect(netSource).toContain("closeQueuedItem();");
    // The toggle on ends apart puts the landing back to reading the contact.
    expect(consoleSource).toMatch(
      /"clearLanding" in toggled[\s\S]{0,120}positionPatch\(labelShotValues\(shot\), "landing", null\)/,
    );
  });

  test("landing on a step about no stroke clears the selection, so the point-level question is the one asked", () => {
    // The last branch — no slot, no stroke (a winner pick with nothing to
    // replay, the game order) — lets go of the stroke the last answer placed;
    // with it still selected the block would keep asking where it was hit.
    expect(landSource).toMatch(
      /\} else \{\n(\s+\/\/[^\n]*\n)*\s+setArmedSlot\(null\);\n\s+setPlacement\(NO_PLACEMENT\);\n\s+if \(film === null\) seekToPointStart\(point\);\n\s+\}/,
    );
    // The rail notes the step under its stroke; no inline block asks it.
    expect(consoleSource).toContain("<ReviewNote");
    expect(consoleSource).not.toContain("<ReviewInlineBlock");
  });

  test("`]` and the header's flag counts are the only jumps that arm", () => {
    expect(consoleSource).toMatch(
      /stepToFlag\.current\(key === "\]" \? 1 : -1, "score"\)/,
    );
    expect(consoleSource).toMatch(
      /if \(!flag\) return;\s*lastFlagPointId\.current = flag\.pointId;\s*flagWalk\.current = kind;\s*findGap\(flag\.pointId, \{ arm: true, list: kind \}\);/,
    );
    expect(consoleSource).toMatch(
      /goToFlag: \(pointId: string, list: FlagList = "score"\) => \{\s*lastFlagPointId\.current = pointId;\s*flagWalk\.current = list;\s*findGap\(pointId, \{ arm: true, list \}\);/,
    );
    expect(consoleSource).toContain("onGoToPoint={railHandlers.goToFlag}");
    // The overview's open-on-point and a clicked row do not.
    expect(consoleSource).toMatch(
      /jumpAfterOpen\.current = \(pointId\) => \{[\s\S]{0,160}findGap\(pointId\);/,
    );
    // And the walk those two start (`walkOnFrom`), on from a finished point.
    // Undo and Redo arm only inside a walk, back on the point they change.
    expect(consoleSource).toContain(
      "findGap(point.id, list ? { arm: true, list } : {});",
    );
    expect(consoleSource.match(/arm: true/g)).toHaveLength(4);
    // The old block focus and the older target are gone.
    expect(consoleSource).not.toContain("reviewFocusTarget");
    expect(consoleSource).not.toContain("focusItem");
    expect(consoleSource).not.toContain("reviewItemTarget");
    expect(consoleSource).not.toContain("currentReviewItem");
  });

  test("the jump lands on `reviewStep`'s target: a stroke on its end, or a slot", () => {
    // Only where a click may write; the point opens unfolded so ↓ steps on.
    expect(findGapSource).toMatch(/arm && editable && point && liveMarks/);
    expect(findGapSource).toContain("if (arm) setFoldedPointId(null);");
    expect(findGapSource).toMatch(
      /landOnStep\(\s*point,\s*reviewStep\(\s*point,\s*liveMarks,\s*points,\s*names,\s*drawsGhosts\(liveMarks\),\s*queued,\s*first,\s*\),\s*\)/,
    );
    // The grey jump's order lasts only as long as the review it opened, and
    // is read again at every step, not kept from the landing.
    expect(consoleSource).toMatch(
      /const fromGreyJump =\s*reviewMode && askFirst !== null && askFirst\.pointId === expanded\?\.id/,
    );
    expect(consoleSource).toMatch(
      /\(fromGreyJump \? greyJumpFirstItem : amberFirstItem\)\(\s*expanded,\s*liveMarks,\s*points,\s*keep,\s*\)/,
    );
    // With no step the point opens as before, at its first stroke.
    expect(findGapSource).toContain("seekToPointStart(point);");
    // The placement is cleared before the step is landed on, never after.
    expect(findGapSource.indexOf("setPlacement(NO_PLACEMENT);")).toBeLessThan(
      findGapSource.indexOf("landOnStep("),
    );
    // A coordinate item: its stroke, on the end the step names.
    expect(landSource).toMatch(
      /selectShot\(target\.shotId, target\.place, \{\n\s+seek: film === null,\n\s+review: true,\n\s+\}\);/,
    );
    // An item with nothing to place: the film at its stroke, the court not
    // armed (no selection, the placement cleared).
    expect(landSource).toContain("} else if (target?.shotId) {");
    expect(landSource).toContain("player.current?.seekTo(shot.videoTime);");
    // A missing stroke: the slot armed, nothing selected, nothing written —
    // the film at the stroke it follows.
    expect(landSource).toContain("if (target?.slot) {");
    expect(landSource).toContain(
      "setArmedSlot({ pointId: point.id, afterShotId: target.slot.afterShotId });",
    );
    expect(landSource).toContain(
      "if (after?.videoTime != null) player.current?.seekTo(after.videoTime);",
    );
    expect(landSource).not.toContain("addShot(");
    // No target: the point at its first stroke, as a plain open.
    expect(landSource).toContain("if (film === null) seekToPointStart(point);");
    // The rail asks the point's review step, inline, and draws the slot.
    expect(consoleSource).toContain("reviewInline={reviewInline}");
    expect(consoleSource).toContain("step={step}");
    expect(consoleSource).toContain("anchor={inlineAnchor}");
    expect(consoleSource).toContain(
      "armedSlotAfterShotId={armedSlot?.afterShotId ?? null}",
    );
  });

  test("an end-of-point step replays the last strokes: one seek, paused after the last ball", () => {
    expect(landSource).toContain(
      "replayWindow(point, step.replay, points, drawsGhosts(liveMarks))",
    );
    // The replay's seek is the one that wins: selectShot's is skipped.
    expect(landSource).toMatch(/seek: film === null/);
    expect(landSource).toContain("replay.current = runReplay(film, {");
    expect(landSource).toContain("pause: () => handle.pause(),");
    // Let go when the labeller moves the film, jumps, selects or answers.
    expect(consoleSource).toContain("onPause={onFilmPause}");
    // The console's own pause lands after the next replay has started: it is
    // marked, and onFilmPause lets it pass rather than cancel that replay.
    expect(consoleSource).toContain("selfPause.current = true;");
    const keys = consoleSource.slice(
      consoleSource.indexOf('if (key === "Enter") unfoldOpenPoint.current();'),
      consoleSource.indexOf('window.addEventListener("keydown", onKeyDown);'),
    );
    // Space lets the replay go itself; ← / → through `stepFilm`, which does.
    expect(keys.match(/cancelReplayRef\.current\(\);/g)).toHaveLength(1);
    expect(keys).toContain("stepFilmRef.current(");
    const stepFilm = consoleSource.slice(
      consoleSource.indexOf("function stepFilm("),
    );
    expect(stepFilm.slice(0, stepFilm.indexOf("\n  }\n"))).toContain(
      "cancelReplay();",
    );
    // A row click lets the replay go; a jump or an answer also stops the
    // film, so a replay never plays on into the next point.
    const togglePoint = consoleSource.slice(
      consoleSource.indexOf("function togglePoint("),
    );
    expect(togglePoint.slice(0, togglePoint.indexOf("\n  }\n"))).toContain(
      "cancelReplay();",
    );
    const findGap = consoleSource.slice(
      consoleSource.indexOf("function findGap("),
    );
    expect(findGap.slice(0, findGap.indexOf("\n  }\n"))).toContain(
      "stopReplay();",
    );
    expect(consoleSource).toContain(
      "if (replay.current && player.current?.isPlaying()) {",
    );
    const selectShot = consoleSource.slice(
      consoleSource.indexOf("  function selectShot("),
      consoleSource.indexOf(
        "  // An editor opening on a point row's own cells",
      ),
    );
    expect(selectShot).toContain("if (seek) cancelReplay();");
    expect(selectShot).toContain("if (seek && shot?.videoTime != null) {");
  });

  test("auto-advance: after a write made here the point's next step lands; never from a refresh", () => {
    const effect = consoleSource.slice(
      consoleSource.indexOf("const landOnStepRef = useRef(landOnStep);"),
      consoleSource.indexOf("// The armed slot belongs to the open point"),
    );
    // Only a write of the console's own arms it (`noteAnswered`).
    expect(effect).toContain("const pending = pendingAdvance.current;");
    expect(effect).toContain(
      "if (!pending || !expanded || pending.pointId !== expanded.id) return;",
    );
    expect(effect).toContain(": advanceAfterAnswer(pending.key, stepKey);");
    // A forced advance (a stroke placed with no step about it) lands
    // whatever is next, the key unchanged or not.
    expect(effect).toMatch(
      /const verdict = pending\.force\n\s+\? stepKey === ""\n\s+\? "done"\n\s+: "advance"\n\s+: advanceAfterAnswer/,
    );
    expect(effect).toContain('if (verdict === "stay") return;');
    expect(effect).toContain("pendingAdvance.current = null;");
    // Only in review mode; not under a confirm, a menu or a dialog.
    expect(effect).toContain("if (!reviewMode || confirm) return;");
    expect(effect).toContain(
      "\"[role='menu'], [role='dialog'], [role='alertdialog']\"",
    );
    // Another item on the point lands; with none left the console stays on
    // the corrected point — the next flagged point is `]`'s to reach.
    expect(effect).toContain(
      'if (verdict === "advance") landOnStepRef.current(expanded, step);',
    );
    expect(effect).not.toContain("reviewJumpRef");
    expect(effect).not.toContain("nextReviewStop");
    expect(effect).toContain("}, [stepKey, points, confirm, reviewMode]);");
    // The writes that arm it: a court placement, a dismiss.
    const place = consoleSource.slice(
      consoleSource.indexOf("  function place(end: PlacementTarget"),
      consoleSource.indexOf("  function placeInNet("),
    );
    expect(place).toContain("noteAnswered();");
    expect(consoleSource).toContain(
      "if (pointId === currentPointId) noteAnswered();",
    );
    // A jump clears it: the next flagged point is `]`'s to reach, not the
    // console's own.
    expect(findGapSource).toContain("pendingAdvance.current = null;");
    // Three callers: a placement, a click on the net and a dismiss.
    expect(consoleSource.match(/noteAnswered\(\);/g)).toHaveLength(3);
  });

  test("↓ and ] still step after a jump that selected a stroke", () => {
    // ↓ walks from the selected stroke of the unfolded point; ] steps flags
    // from the last flag landed on, else the current point.
    const stepShot = consoleSource.slice(
      consoleSource.indexOf("stepShot.current = (direction) => {"),
      consoleSource.indexOf("addShotKey.current = () => {"),
    );
    expect(stepShot).toContain(
      "shots.findIndex((shot) => shot.id === placement.shotId)",
    );
    const stepFlag = consoleSource.slice(
      consoleSource.indexOf("stepToFlag.current = (direction, kind) => {"),
      consoleSource.indexOf("stepShot.current = (direction) => {"),
    );
    expect(stepFlag).toContain(
      "stepFlag(flagStops[kind], points, from, direction)",
    );
  });

  test("↑ / ↓ on a folded point unfold it onto its first or last stroke", () => {
    const stepShot = consoleSource.slice(
      consoleSource.indexOf("stepShot.current = (direction) => {"),
      consoleSource.indexOf("addShotKey.current = () => {"),
    );
    // No bail on a folded point: only a confirm or no point stops the key.
    expect(stepShot).toContain("if (confirm || !expanded) return;");
    expect(stepShot).not.toMatch(/unfoldedPointId !== expanded\.id\)\s*return/);
    expect(stepShot).toContain(
      "const folded = unfoldedPointId !== expanded.id;",
    );
    expect(stepShot).toContain("if (folded) setFoldedPointId(null);");
    // Folded, the selection before it is ignored: from no stroke, ↓ takes the
    // first and ↑ the last.
    expect(stepShot).toMatch(
      /const at = folded\s*\?\s*-1\s*:\s*shots\.findIndex/,
    );
    expect(stepShot).toMatch(
      /at === -1\s*\?\s*direction === 1\s*\?\s*0\s*:\s*shots\.length - 1/,
    );
    expect(stepShot).toContain("selectShot(shots[next].id);");
  });

  test("the flag keys step from the last flag landed on until the labeller moves off it", () => {
    const stepFlag = consoleSource.slice(
      consoleSource.indexOf("stepToFlag.current = (direction, kind) => {"),
      consoleSource.indexOf("stepShot.current = (direction) => {"),
    );
    expect(stepFlag).toMatch(
      /const from = flagStepOrigin\(\s*lastFlagPointId\.current,\s*currentPointId,\s*points,\s*\);/,
    );
    expect(stepFlag).toContain("lastFlagPointId.current = flag.pointId;");
    // The header's flag rows land on a flag too.
    expect(consoleSource).toMatch(
      /goToFlag: \(pointId: string, list: FlagList = "score"\) => \{\s*lastFlagPointId\.current = pointId;\s*flagWalk\.current = list;\s*findGap\(pointId, \{ arm: true, list \}\);/,
    );
    // A row click, or ← / →, lets it go.
    const body = (name: string) => {
      const from = consoleSource.indexOf(`  function ${name}(`);
      return consoleSource.slice(from, consoleSource.indexOf("\n  }\n", from));
    };
    expect(body("togglePoint")).toContain("lastFlagPointId.current = null;");
    expect(body("stepFilm")).toContain("lastFlagPointId.current = null;");
    // Selecting a stroke of another point lets it go; one of the flag's own
    // (the jump's landing) keeps it.
    expect(body("selectShot")).toContain(
      "if (owner?.id !== lastFlagPointId.current) lastFlagPointId.current = null;",
    );
  });

  test("a landing lets go of a focused text field, and only of one — a jump's and an advance's alike", async ({
    page,
  }) => {
    const selector = /const JUMP_BLURS_SELECTOR =\s*"([^"]+)";/.exec(
      consoleSource,
    )?.[1];
    expect(selector).toBeTruthy();
    // Blurred in landOnStep, before anything is selected or armed — the road
    // both a flag jump and the auto-advance take — and where an error lands.
    expect(landSource).toContain(
      "if (active?.closest?.(JUMP_BLURS_SELECTOR)) active.blur();",
    );
    expect(landSource.indexOf("active.blur()")).toBeLessThan(
      landSource.indexOf("if (target?.slot) {"),
    );
    expect(consoleSource.match(/active\.blur\(\)/g)).toHaveLength(2);
    await page.setContent(`
      <input id="input" />
      <textarea id="textarea"></textarea>
      <select id="select"><option>a</option></select>
      <div id="editable" contenteditable="true" tabindex="0">x</div>
      <div data-select-editor=""><button id="editor" type="button">Forehand</button></div>
      <button id="plain" type="button">Point</button>
    `);
    const blurred = await page.evaluate((selector) => {
      const out: Record<string, boolean> = {};
      for (const id of [
        "input",
        "textarea",
        "select",
        "editable",
        "editor",
        "plain",
      ]) {
        const el = document.getElementById(id) as HTMLElement;
        el.focus();
        // What the landing does with the focused element.
        const active = document.activeElement as HTMLElement | null;
        if (active?.closest?.(selector)) active.blur();
        out[id] = document.activeElement !== el;
      }
      return out;
    }, selector!);
    expect(blurred).toEqual({
      input: true,
      textarea: true,
      select: true,
      editable: true,
      editor: true,
      plain: false,
    });
  });

  test("the armed slot's row says so, and Y and N are its answers", () => {
    const row = readFileSync(
      "src/components/admin/labels/label-black-shot-row.tsx",
      "utf8",
    );
    expect(row).toContain(
      "const armed = edit.armedSlotAfterShotId === suggestion.afterShotId;",
    );
    expect(row).toContain('data-slot-armed={armed ? "" : undefined}');
  });
});

test.describe("review mode: the step asked inline in the rail", () => {
  const consoleSource = readFileSync(
    "src/components/admin/labels/label-console.tsx",
    "utf8",
  );
  const between = (from: string, to: string) =>
    consoleSource.slice(
      consoleSource.indexOf(from),
      consoleSource.indexOf(to, consoleSource.indexOf(from)),
    );

  test("a flag jump enters it; the labeller's own selection ends it", () => {
    expect(consoleSource).toContain(
      "const [reviewMode, setReviewMode] = useState(initialReviewMode);",
    );
    // `findGap` with `arm` (] [ ' ; and the header's flag rows) enters;
    // without it ("Find the gap", the overview's open) leaves.
    const findGap = between(
      "  function findGap(",
      "const pointId = jumpToPointId.current;",
    );
    expect(findGap).toContain(
      "setReviewMode(Boolean(arm && editable && point && liveMarks));",
    );
    // A point row, a stroke row or cell, ↑ / ↓: the user's choice wins.
    const togglePoint = between("  function togglePoint(", "\n  }\n");
    expect(togglePoint).toContain("setReviewMode(false);");
    const selectShot = between(
      "  function selectShot(",
      "  // An editor opening on a point row's own cells",
    );
    expect(selectShot).toContain("if (!review) setReviewMode(false);");
    // Only a step's landing selects without leaving.
    expect(consoleSource.match(/review: true/g)).toHaveLength(1);
    // The inline block, the auto-advance and the left panel's hand-off all
    // read the one anchor, which is null outside review mode.
    expect(consoleSource).toMatch(
      /const inlineAnchor =\n\s+reviewMode && expanded\n\s+\? inlineReviewAnchor\(expanded, step, placement, drawsGhosts\(liveMarks\)\)\n\s+: null;/,
    );
    // The left court is the one placement surface, in review too.
    expect(consoleSource).not.toContain("reviewActive");
    expect(consoleSource).toContain("const panelPlacement = placement;");
    expect(consoleSource).toContain("placement={panelPlacement}");
    // The old column's props are gone from the panel.
    expect(consoleSource).not.toContain(
      "onAnswer={operable ? answerReview : undefined}\n      onEstimate={editable ? setEstimate : undefined}\n      clock=",
    );
  });

  /** The fixture's ace stored as the receiver's winner: item 4 asks about it. */
  /** `asks`: the ending disagrees with the landing, which the well asks itself. */
  function reviewSession(asks = false): LabelSession {
    const session = labelSessionFixture();
    return {
      ...session,
      points: session.points.map((point) =>
        point.id === FIXTURE_POINT_IDS.P2
          ? {
              ...point,
              checkedAt: null,
              ending: asks ? ("winner" as const) : point.ending,
              endedBy: asks ? ("p2" as const) : point.endedBy,
              shots: point.shots.map((s) => ({
                ...s,
                contactX: -1,
                contactY: -0.4,
                landingX: asks ? 0.6 : null,
                landingY: asks ? 17.79 : null,
              })),
            }
          : point,
      ),
    };
  }
  const EMPTY_MARKS = {
    points: {},
    shots: {},
    suggestions: [],
    serveSides: {},
  } as unknown as LabelMarks;

  test("in review mode the step is a one-line note under its stroke's row; the left panel is the one placing court", () => {
    const html = render({
      session: reviewSession(),
      marks: EMPTY_MARKS,
      video: null,
      initialExpandedPointId: FIXTURE_POINT_IDS.P2,
      initialSelectedShotId: "s-ace",
      initialReviewMode: true,
      initialVideoTime: 2490.2,
      ...SAVES,
    });
    const note = html.indexOf('data-review-inline="4"');

    expect(note).toBeGreaterThan(html.indexOf('data-shot-id="s-ace"'));
    // Inside the point's own well, under its one stroke.
    expect(shotPanel(html, FIXTURE_POINT_IDS.P2)).toContain(
      'data-review-inline="4"',
    );
    expect(count(html, /data-review-inline=/g)).toBe(1);
    // The note has no court, no question and no answers.
    const line = html.slice(note, html.indexOf("</div>", note));
    expect(line).not.toContain("data-court");
    expect(html).not.toContain("data-review-question");
    expect(html).not.toContain("data-review-answers");
    // One placing court, the left panel's.
    expect(count(html, /data-clean-court=""/g)).toBe(1);
    const panel = html.slice(html.indexOf("data-court-panel"));
    expect(panel).toContain("data-clean-court");
  });

  test("a question the well asks itself takes the note's place: one hint at a time", () => {
    const html = render({
      session: reviewSession(true),
      marks: EMPTY_MARKS,
      video: null,
      initialExpandedPointId: FIXTURE_POINT_IDS.P2,
      initialSelectedShotId: "s-ace",
      initialReviewMode: true,
      initialVideoTime: 2490.2,
      ...SAVES,
    });
    expect(count(html, /data-point-hint="/g)).toBe(1);
    expect(html).not.toContain("data-review-inline");
  });

  test("outside review mode the same selection is the left panel's: no block, the panel placing", () => {
    const html = render({
      session: reviewSession(),
      marks: EMPTY_MARKS,
      video: null,
      initialExpandedPointId: FIXTURE_POINT_IDS.P2,
      initialSelectedShotId: "s-ace",
      initialVideoTime: 2490.2,
      ...SAVES,
    });
    expect(html).not.toContain("data-review-inline");
    expect(count(html, /data-clean-court=""/g)).toBe(1);
    expect(html).not.toContain("data-court-info");
    // Read-only: no block either way.
    const readOnly = render({
      session: reviewSession(),
      marks: EMPTY_MARKS,
      video: null,
      initialExpandedPointId: FIXTURE_POINT_IDS.P2,
      initialReviewMode: true,
    });
    expect(readOnly).not.toContain("data-clean-court");
    expect(readOnly).toContain('data-review-inline="4"');
    expect(readOnly).not.toContain("data-review-answers");
  });
});

test.describe("a review answer's writes go through the console's own handlers", () => {
  const consoleSource = readFileSync(
    "src/components/admin/labels/label-console.tsx",
    "utf8",
  );

  test("each ReviewWrite kind is one call of the handler it names", async () => {
    const calls: unknown[][] = [];
    const record =
      (name: string) =>
      (...args: unknown[]) =>
        calls.push([name, ...args]);
    const handlers = {
      patchShot: record("patchShot"),
      patchPoint: record("patchPoint"),
      splitPoint: record("splitPoint"),
      removeShotsAfter: record("removeShotsAfter"),
      dismissSuggestion: record("dismissSuggestion"),
      setChecked: record("setChecked"),
      addShot: record("addShot"),
    };
    await runReviewAnswer(
      {
        writes: [
          { write: "shot", shotId: "s1", patch: { result: "net" } },
          { write: "point", patch: { ending: "error", ended_by: "p1" } },
          { write: "split", shotId: "s2" },
          { write: "removeAfter", shotId: "s3" },
          { write: "dismiss", keys: ["hint:a", "hint:b"] },
          { write: "check" },
          {
            write: "addShot",
            slot: { afterShotId: "s4", hitter: "p1", kind: "second_serve" },
          },
          {
            write: "addShot",
            slot: { afterShotId: "s5", hitter: null, kind: null },
          },
        ],
      },
      "pt",
      handlers,
    );
    expect(calls).toEqual([
      ["patchShot", "s1", { result: "net" }],
      ["patchPoint", "pt", { ending: "error", ended_by: "p1" }],
      ["splitPoint", "pt", "s2"],
      ["removeShotsAfter", "pt", "s3"],
      ["dismissSuggestion", "pt", "hint:a"],
      ["dismissSuggestion", "pt", "hint:b"],
      ["setChecked", "pt", true],
      // The slot's hitter and stroke follow the add, once it has saved.
      ["addShot", "pt", "s4", { hitter: "p1", stroke: "second_serve" }],
      ["addShot", "pt", "s5", undefined],
    ]);
  });

  test("a write in flight is waited on before the next", async () => {
    const order: string[] = [];
    let release = () => {};
    const shot = new Promise<void>((resolve) => {
      release = () => {
        order.push("shot saved");
        resolve();
      };
    });
    const noop = () => {};
    const run = runReviewAnswer(
      {
        writes: [
          { write: "shot", shotId: "s1", patch: { result: "out" } },
          { write: "point", patch: { winner: "p2" } },
        ],
      },
      "pt",
      {
        patchShot: () => shot,
        patchPoint: () => order.push("point"),
        splitPoint: noop,
        removeShotsAfter: noop,
        dismissSuggestion: noop,
        setChecked: noop,
        addShot: noop,
      },
    );
    await Promise.resolve();
    expect(order).toEqual([]);
    release();
    await run;
    expect(order).toEqual(["shot saved", "point"]);
  });

  test("the console asks no questions itself: no answers are wired; the estimate box still writes unclear", () => {
    expect(consoleSource).not.toContain("answerReview");
    expect(consoleSource).not.toContain("runReviewAnswer");
    // The estimate box writes `unclear` through the rail's shot edit, for
    // the end the last click placed (`estimateEnd`).
    expect(consoleSource).toContain(
      "setPlacedEnd({ shotId: shot.id, target: end });",
    );
    expect(consoleSource).toContain(
      "estimatePatch(shot.unclear, end.target, estimate)",
    );
    // The old view-model is gone.
    expect(consoleSource).not.toContain("courtReview");
  });
});

test("several dismisses at once settle by merging, so none of them flickers back", () => {
  const source = readFileSync(
    "src/components/admin/labels/label-console.tsx",
    "utf8",
  );
  const body = source.slice(
    source.indexOf(
      "  function dismissSuggestion(pointId: string, key: string) {",
    ),
  );
  const fn = body.slice(0, body.indexOf("\n  }\n"));
  expect(fn).toContain("...new Set([...p.dismissed, ...result.dismissed])");
  expect(fn).toContain("p.dismissed.filter((k) => k !== key)");
  expect(fn).not.toContain("dismissed: result.dismissed,");
});

test("clicking into the row a flag jump selected, or editing a cell, ends review mode", () => {
  const consoleSource = readFileSync(
    "src/components/admin/labels/label-console.tsx",
    "utf8",
  );
  const rowSource = readFileSync(
    "src/components/admin/labels/label-black-shot-row.tsx",
    "utf8",
  );
  // The already-selected row's click is the labeller's: review mode ends.
  expect(rowSource).toMatch(
    /if \(!selected\) \{\n\s*if \(seek\) onSelectShot\?\.\(shot\.id\);\n\s*else onSelectShot\?\.\(shot\.id, undefined, \{ seek: false \}\);\n\s*\} else edit\.onExitReview\?\.\(\);/,
  );
  expect(consoleSource).toContain(
    "const exitReview = useCallback(() => setReviewMode(false), []);",
  );
  expect(consoleSource).toContain("onExitReview={exitReview}");
  // A cell editor in a row ends it too — not the review block's own controls,
  // and before the hold check, so a held (jumped-to) point still exits.
  const focus = consoleSource.slice(
    consoleSource.indexOf("  function holdOnEditorFocus("),
  );
  const body = focus.slice(0, focus.indexOf("\n  }\n"));
  expect(body).toContain(
    'if (!target.closest("[data-review-inline]")) setReviewMode(false);',
  );
  expect(body.indexOf("setReviewMode(false)")).toBeLessThan(
    body.indexOf("if (held) return;"),
  );
});

test.describe("Enter and ⌘ Enter", () => {
  const consoleSource = readFileSync(
    "src/components/admin/labels/label-console.tsx",
    "utf8",
  );

  test("Enter unfolds the open point; ⌘ Enter checks it once per press and goes on", () => {
    expect(consoleSource).toContain(
      'if (key === "Enter") unfoldOpenPoint.current();',
    );
    expect(consoleSource).toMatch(
      /if \(chord\) \{\n(\s+\/\/[^\n]*\n)*\s+if \(event\.repeat\) return;[\s\S]{0,120}toggleOpenPointCheck\.current\(\);/,
    );
    expect(consoleSource).toContain("void setChecked(expanded.id, checks);");
    // Unchecking stays; checking takes the next point's first stroke.
    expect(consoleSource).toContain("if (!checks) return;");
    expect(consoleSource).toContain("if (first) selectShot(first.id);");
  });

  test("every check takes the rows as true first, and no tick when that save fails", () => {
    const start = consoleSource.indexOf(
      "async function setChecked(pointId: string, value: boolean) {",
    );
    expect(start).toBeGreaterThan(-1);
    const body = consoleSource.slice(
      start,
      consoleSource.indexOf("function writeChecked(", start),
    );
    expect(body).toContain("acceptAsIs(point, marks)");
    expect(body).toContain(
      "if (patch && !(await patchPoint(pointId, patch))) return;",
    );
    expect(body.indexOf("await patchPoint(")).toBeLessThan(
      body.indexOf("writeChecked(pointId, value);"),
    );
    // The tick and "Looks right" reach the same path.
    expect(consoleSource).toContain("onSetChecked: setChecked,");
  });
});

test.describe("Undo applies a diff (undo-diff.ts), never a whole re-read", () => {
  const consoleSource = readFileSync(
    "src/components/admin/labels/label-console.tsx",
    "utf8",
  );

  test("the console's undoLast merges the answer into its rows", () => {
    const body = consoleSource.slice(
      consoleSource.indexOf("  async function undoLast() {"),
    );
    const fn = body.slice(0, body.indexOf("\n  }\n"));
    expect(fn).toContain("applyUndoDiff(rows, changed, removedPointIds)");
    expect(fn).not.toContain("setPoints(result.points)");
  });

  test("a forced or unforced mark taken back is asked for again", () => {
    // Not only while the walk goes on: `undoLast` lets go of the stroke, and
    // the last answer ends the walk, so `errorWalking` is already false here.
    expect(consoleSource).toMatch(
      /if \(to\.unmarked && errorsShown\) \{\s*goToError\(point\.id\);/,
    );
  });

  test("changed points replace theirs in place, removed ones leave, the rail order holds", () => {
    const session = labelSessionFixture();
    const { P1, P2, P3, P4 } = FIXTURE_POINT_IDS;
    const p3 = session.points.find((p) => p.id === P3)!;
    const changedP3 = {
      ...p3,
      winner: "p2" as const,
      status: "edited" as const,
    };
    // Answered out of rail order, with a point the console has never seen.
    const restored = labelPoint("p-restored", 2.5, {
      shots: [labelShot("s-restored", "p-restored", { eventId: 900 })],
    });
    const rows = applyUndoDiff(session.points, [restored, changedP3], [P2]);
    expect(rows.map((p) => p.id)).toEqual([P1, P3, "p-restored", P4]);
    expect(rows[1]).toBe(changedP3);
    expect(rows[0]).toBe(session.points[0]);
    expect(rows[3]).toBe(session.points[3]);
    // The fixture itself is untouched.
    expect(session.points.map((p) => p.id)).toEqual([P1, P2, P3, P4]);
  });

  test("an undone split comes back right: both owners are in the diff, each with the strokes it owns", () => {
    const session = labelSessionFixture();
    const { P1, P2, P3, P4 } = FIXTURE_POINT_IDS;
    // Before the undo the console shows the split: P4's strokes after its
    // fault went to a new point P5, and P4 moved down a slot behind it.
    const p4 = session.points[3];
    const [fault, ...moved] = p4.shots;
    const beforeUndo: LabelPoint[] = [
      ...session.points.slice(0, 3),
      { ...p4, shots: [fault] },
      labelPoint("p-0005", 4, {
        status: "added",
        shots: moved.map((s) => ({ ...s, labelPointId: "p-0005" })),
      }),
    ];
    // The server answers P4 whole again and names the point it deleted.
    const rows = applyUndoDiff(beforeUndo, [p4], ["p-0005"]);
    expect(rows.map((p) => [p.id, p.pointIndex])).toEqual([
      [P1, 0],
      [P2, 1],
      [P3, 2],
      [P4, 3],
    ]);
    const shotOwners = rows.flatMap((p) => p.shots.map((s) => [s.id, p.id]));
    expect(shotOwners.filter(([, owner]) => owner === P4).length).toBe(
      p4.shots.length,
    );
    // No stroke under two points, none lost.
    expect(new Set(shotOwners.map(([id]) => id)).size).toBe(shotOwners.length);
    expect(shotOwners.length).toBe(
      session.points.reduce((n, p) => n + p.shots.length, 0),
    );
  });

  test("an undone combine, the other way: two points answered, the merged one shrinks", () => {
    const session = labelSessionFixture();
    const { P1, P2, P3, P4 } = FIXTURE_POINT_IDS;
    const p1 = session.points[0];
    const p2 = session.points[1];
    // The console shows P1 holding P2's strokes, P2 a tombstone with none.
    const combined = session.points.map((p) =>
      p.id === P1
        ? { ...p, shots: [...p.shots, ...p2.shots] }
        : p.id === P2
          ? { ...p, shots: [], status: "deleted" as const }
          : p,
    );
    const rows = applyUndoDiff(combined, [p2, p1], []);
    expect(rows.map((p) => p.id)).toEqual([P1, P2, P3, P4]);
    expect(rows[0].shots.map((s) => s.id)).toEqual(p1.shots.map((s) => s.id));
    expect(rows[1].shots.map((s) => s.id)).toEqual(p2.shots.map((s) => s.id));
    expect(rows[1].status).toBe(p2.status);
  });
});

test.describe("Publish with errors still unmarked", () => {
  type Props = Record<string, unknown>;
  const passThrough = (tagName: string) =>
    function PassThrough({
      children,
      className,
      id,
    }: {
      children?: React.ReactNode;
      className?: string;
      id?: string;
    }) {
      return React.createElement(tagName, { className, id }, children);
    };
  /**
   * The product's real `ConfirmDialog`, drawn inline: Radix's portal and
   * focus machinery stubbed down to the elements they hold.
   */
  const inlineDialog = {
    "@/components/ui/alert-dialog": {
      AlertDialog: ({
        open,
        children,
      }: {
        open: boolean;
        children: React.ReactNode;
      }) =>
        open
          ? React.createElement("div", { "data-dialog": "" }, children)
          : null,
      AlertDialogContent: passThrough("div"),
      AlertDialogTitle: passThrough("h2"),
      AlertDialogDescription: React.forwardRef(function Description(
        { children }: { children?: React.ReactNode },
        _ref,
      ) {
        return React.createElement("p", { "data-description": "" }, children);
      }),
    },
    "@radix-ui/react-alert-dialog": {
      Cancel: ({
        children,
        className,
        disabled,
      }: {
        children?: React.ReactNode;
        className?: string;
        disabled?: boolean;
      }) =>
        React.createElement(
          "button",
          { type: "button", "data-cancel": "", className, disabled },
          children,
        ),
    },
  };

  function renderWith(
    confirm: Props,
    stubs: Record<string, unknown> = inlineDialog,
  ): string {
    const { LabelConsole } = createLoader({ stubs }).load(
      "src/components/admin/labels/label-console.tsx",
    ) as { LabelConsole: React.ComponentType<Props> };
    return renderToStaticMarkup(
      React.createElement(LabelConsole, {
        session: labelSessionFixture(),
        video: null,
        ...SAVES,
        operations: { completeSession: async () => ({ error: "unused" }) },
        initialConfirm: confirm,
      }),
    );
  }

  /** The dialog's footer: its buttons in order, and whether each is disabled. */
  function footer(html: string): { label: string; disabled: boolean }[] {
    const dialog = html.slice(html.indexOf("data-dialog"));
    return [...dialog.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g)]
      .map(([, attrs, inner]) => ({
        label: text(inner),
        disabled: /\sdisabled=""/.test(attrs),
      }))
      .filter((b) => b.label !== "");
  }

  const WARNINGS = ["4 points of 188 not checked"];

  test("errors unmarked: Publish anyway stays enabled, Mark errors is the second answer", () => {
    const html = renderWith({
      kind: "complete-session",
      warnings: WARNINGS,
      unmarked: 3,
    });
    expect(text(html.slice(html.indexOf("<h2"), html.indexOf("</h2>")))).toBe(
      "Publish with 3 errors unmarked?",
    );
    const list = html.slice(html.indexOf("data-complete-warnings"));
    expect(
      [...list.matchAll(/<li>([^<]*)<\/li>/g)].map(([, item]) => item),
    ).toEqual(["4 points of 188 not checked"]);
    expect(footer(html)).toEqual([
      { label: "Mark errors", disabled: false },
      { label: "Cancel", disabled: false },
      { label: "Publish anyway", disabled: false },
    ]);
  });

  test("every error marked: the dialog is today's", () => {
    const html = renderWith({
      kind: "complete-session",
      warnings: WARNINGS,
      unmarked: 0,
    });
    expect(text(html.slice(html.indexOf("<h2"), html.indexOf("</h2>")))).toBe(
      "Publish?",
    );
    expect(footer(html)).toEqual([
      { label: "Cancel", disabled: false },
      { label: "Publish", disabled: false },
    ]);
  });

  test("errors unmarked: the action publishes, and Mark errors publishes nothing", () => {
    const seen: Props[] = [];
    const { LabelConfirmDialog } = createLoader({
      stubs: {
        "@/components/ui/confirm-dialog": {
          ConfirmDialog: (props: Props) => {
            seen.push(props);
            return null;
          },
        },
      },
    }).load("src/components/admin/labels/label-confirm-dialog.tsx") as {
      LabelConfirmDialog: React.ComponentType<Props>;
    };
    const events: string[] = [];
    renderToStaticMarkup(
      React.createElement(LabelConfirmDialog, {
        confirm: {
          kind: "complete-session",
          warnings: WARNINGS,
          unmarked: 2,
        },
        names: { p1: "Lee", p2: "Vargas" },
        onCancel: () => events.push("cancel"),
        onConfirm: () => events.push("confirm"),
        onAlternative: () => events.push("mark"),
      }),
    );
    const dialog = seen.at(-1)!;
    const mark = dialog.footerLeft as React.ReactElement<{
      onClick: () => void;
    }>;
    mark.props.onClick();
    expect(events).toEqual(["mark"]);
    (dialog.onConfirm as () => void)();
    expect(events).toEqual(["mark", "confirm"]);
  });

  test("the shared confirm holds a disabled action: no onConfirm, by click or key", () => {
    const source = readFileSync(
      path.join(process.cwd(), "src/components/ui/confirm-dialog.tsx"),
      "utf8",
    );
    expect(source).toContain("disabled={pending || confirmDisabled}");
    expect(source).toMatch(/if \(!confirmDisabled\) onConfirm\(\);/);
  });
});

test("a point answered or checked on a walk goes on to the next flag of the same list", () => {
  const source = readFileSync(
    "src/components/admin/labels/label-console.tsx",
    "utf8",
  );
  const body = source.slice(source.indexOf("  function walkOnFrom("));
  const fn = body.slice(0, body.indexOf("\n  }\n"));
  // Only from the point the walk landed on, and never back onto it.
  expect(fn).toContain("lastFlagPointId.current !== pointId) return false;");
  expect(fn).toContain(
    "flagStops[list].filter((stop) => stop.pointId !== pointId)",
  );
  expect(fn).toContain("findGap(next.pointId, { arm: true, list });");
  expect(source).toContain("if (walkOnFrom(expanded.id)) return;");
});

test("a point with nothing left to ask shows the whole court; a spin key at a missing-shot slot is the stroke before it", () => {
  const source = readFileSync(
    "src/components/admin/labels/label-console.tsx",
    "utf8",
  );
  // Auto-advance's "done": no stroke selected, no slot armed, so the court
  // panel draws the whole point rather than the half the last click left.
  expect(source).toMatch(
    /if \(verdict === "advance"\) landOnStepRef\.current\(expanded, step\);[\s\S]{0,260}else if \(!walkOnRef\.current\(expanded\.id\)\) \{\s+setArmedSlot\(null\);\s+setPlacement\(NO_PLACEMENT\);\s+\}/,
  );
  // 1–4 with a slot armed and nothing selected: the stroke the slot follows.
  expect(source).toContain("? findShot(points, armedSlot.afterShotId)");
  expect(source).toContain("const spin = strokeKeyChange(key, before);");
  expect(source).toContain("if (spin) requestPatchShot(before.id, spin);");
});

test.describe("the admin's overview, read off the design fixture", () => {
  type Dashboard = React.ComponentType<Record<string, unknown>>;
  const { LabelDashboard, CheckTarget } = createLoader().load(
    "src/components/admin/labels/label-dashboard.tsx",
  ) as {
    LabelDashboard: Dashboard;
    CheckTarget: (props: {
      children: React.ReactNode;
      target: { label: string; pointId: string };
      onOpen: (pointId?: string) => void;
    }) => React.ReactElement<{ onClick: () => void }>;
  };
  const { fixtureMatch, NAMES, UPLOAD, MATCH_SCORE } = createLoader().load(
    "src/app/design/labels/fixture.ts",
  ) as {
    fixtureMatch: () => { points: LabelPoint[]; marks: LabelMarks };
    NAMES: unknown;
    UPLOAD: unknown;
    MATCH_SCORE: unknown;
  };
  const { labelScores } = createLoader().load(
    "src/lib/services/labels/score.ts",
  ) as {
    labelScores: (points: LabelPoint[], ad: boolean) => { games: unknown };
  };

  /**
   * The fixture with game 3's last point deleted: game 3 is left unfinished
   * and set 1 no longer matches the record. Its own marks hold a flag that
   * can move the score on point 39 and wrong data from point 35.
   */
  const page = (
    audience?: "admin" | "labeller",
    complete = false,
    extra: Record<string, unknown> = {},
  ) => {
    const { points: all, marks } = fixtureMatch();
    const game3 = all.filter((p) => p.gameNumber === 3);
    const cut = game3[game3.length - 1];
    const points = all.map((p) =>
      p.id === cut.id ? { ...p, status: "deleted" as const } : p,
    );
    return {
      firstOfGame3: game3[0].id,
      html: renderToStaticMarkup(
        React.createElement(LabelDashboard, {
          points,
          marks,
          games: labelScores(points, false).games,
          adScoring: false,
          names: NAMES,
          audience,
          finalScore: null,
          matchScore: MATCH_SCORE,
          videoEndsEarly: null,
          warnings: [
            "Point 12 has no strokes and no winner, so it is left out",
          ],
          complete,
          upload: UPLOAD,
          onOpen: () => {},
          ...extra,
        }),
      ),
    };
  };

  test("every open check names the set, point or game it opens on", () => {
    const { html, firstOfGame3 } = page();
    const targets = [
      ...html.matchAll(
        /data-check-title="([^"]*)"[\s\S]*?(?:data-check-target="([^"]*)" data-check-point="([^"]*)"|<\/li>)/g,
      ),
    ].map((m) => [m[1], m[2] ?? null, m[3] ?? null]);
    expect(targets).toEqual([
      ["Score adds up", "Set 2", "p-98"],
      ["Every point can be written", "Point 12", "p-12"],
      ["Nothing left to fix first", "Point 39", "p-39"],
      ["Nothing left worth a look", "Point 35", "p-35"],
      ["Every game finished", "Set 1 · Game 3", firstOfGame3],
      ["Every error marked", null, null],
    ]);
    const out = text(html);
    expect(out).toContain(
      "Nothing left worth a look 61 flags open on 61 points.",
    );
    expect(out).not.toContain("Every point checked");
  });

  test("a target opens full screen on its point", () => {
    const opened: (string | undefined)[] = [];
    const button = CheckTarget({
      children: "Game 9",
      target: { label: "Game 9", pointId: "p-57" },
      onOpen: (pointId) => opened.push(pointId),
    });
    button.props.onClick();
    expect(opened).toEqual(["p-57"]);
  });

  /** The admin's progress line, up to the checklist. */
  const progressLine = (html: string) =>
    html.slice(
      html.indexOf('data-dashboard-card="Progress"'),
      html.indexOf('data-dashboard-card="Entered at upload"'),
    );

  test("the progress line counts flags left, with no bar", () => {
    // No starting count, given as null or not given at all: today's line.
    for (const extra of [{}, { startOpenCounts: null }]) {
      const { html } = page("admin", false, extra);
      const line = progressLine(html);
      expect(text(line)).toContain("64 flags left: 3 to fix, 61 worth a look");
      expect(text(line)).not.toContain("resolved");
      expect(line).not.toContain('role="img"');
      expect(line).not.toContain('role="progressbar"');
      expect(text(html)).not.toContain("points checked");
    }
  });

  test("with no starting count, the line takes the console's open count, as the boards do", () => {
    // openFlags here is 3 + 61; the console's count also holds the set that
    // doesn't add up, one more amber. The boards read that saved pair.
    const { html } = page("admin", false, {
      startOpenCounts: null,
      openCounts: { amber: 4, grey: 64 },
    });
    const line = progressLine(html);
    expect(text(line)).toContain(
      "68 flags left: 3 to fix, the score doesn't add up, 64 worth a look",
    );
    expect(line).not.toContain('role="progressbar"');
  });

  test("with nothing open and no starting count, the line reads No flags left", () => {
    // No points, so nothing for the marks to flag.
    const { html } = page("admin", false, {
      points: [],
      games: [],
      marks: { points: {}, shots: {}, suggestions: [], serveSides: {} },
      startOpenCounts: null,
    });
    const line = progressLine(html);
    expect(text(line)).toContain("No flags left");
    expect(line).not.toContain('role="progressbar"');
  });

  test("with a starting count the line reads X of Y flags resolved, over a bar", () => {
    // Y = 8 + 70 = 78 at the start; 64 open now (openFlags: 3 + 61), so 14.
    const { html } = page("admin", false, {
      startOpenCounts: { amber: 8, grey: 70 },
    });
    const line = progressLine(html);
    expect(text(line)).toContain(
      "14 of 78 flags resolved 64 left: 3 to fix, 61 worth a look",
    );
    expect(text(line)).not.toContain("flags left:");
    expect(count(line, /role="progressbar"/g)).toBe(1);
    expect(line).toContain('aria-valuenow="14"');
    expect(line).toContain('aria-valuemax="78"');
    expect(line).toContain('aria-valuemin="0"');
  });

  test("X counts the console's open pair, the same source as Y, and floors at 0", () => {
    // The console's amber counts the set that doesn't add up, which openFlags
    // leaves out: 4 + 64 = 68 open of 78, so 10. The split names that one
    // apart, so "to fix" says 3, as the checklist's row does.
    const counted = progressLine(
      page("admin", false, {
        startOpenCounts: { amber: 8, grey: 70 },
        openCounts: { amber: 4, grey: 64 },
      }).html,
    );
    expect(text(counted)).toContain(
      "10 of 78 flags resolved 68 left: 3 to fix, the score doesn't add up, 64 worth a look",
    );
    expect(counted).toContain('aria-valuenow="10"');
    expect(counted).toContain('aria-valuemax="78"');

    // More open now than at the start: nothing resolved, never below zero.
    const raised = progressLine(
      page("admin", false, { startOpenCounts: { amber: 1, grey: 1 } }).html,
    );
    expect(text(raised)).toContain("0 of 2 flags resolved");
    expect(raised).toContain('aria-valuenow="0"');
    expect(raised).toContain('aria-valuemax="2"');
  });

  test("a complete session reads Published, with no flags-left line above it", () => {
    const { html } = page("admin", true);
    expect(html).not.toContain("data-flags-left");
    expect(html).not.toContain('data-dashboard-card="Progress"');
    const out = text(html);
    expect(out).not.toMatch(/flags? left/);
    expect(out).toContain("Published");
  });

  test("the labeller's overview is the admin's, with what it must not show left out", () => {
    const cards = (html: string) =>
      [...html.matchAll(/data-dashboard-card="([^"]*)"/g)].map((m) => m[1]);
    const admin = page("admin").html;
    const labeller = page("labeller").html;
    expect(cards(labeller)).toEqual(cards(admin));
    expect(cards(labeller)).toEqual([
      "Progress",
      "Entered at upload",
      "Before you publish",
    ]);
    expect(text(labeller)).not.toContain("Every point checked");
    expect(labeller).toContain("data-check-target");
    const fields = (html: string) =>
      [...html.matchAll(/data-upload-field="([^"]*)"/g)].map((m) => m[1]);
    expect(fields(admin)).toEqual([
      "Score",
      "Event",
      "Round",
      "Played",
      "Type",
      "Court",
      "Format",
      "Scoring",
      "Let serves",
      "Video starts",
      "Video ends",
      "Camera",
      "Analysed",
    ]);
    expect(fields(labeller)).toEqual([
      "Score",
      "Court",
      "Format",
      "Scoring",
      "Let serves",
      "Video starts",
      "Video ends",
      "Camera",
      "Analysed",
    ]);
  });
});
