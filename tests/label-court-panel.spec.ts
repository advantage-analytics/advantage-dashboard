import { readFileSync } from "node:fs";
import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  NO_PLACEMENT,
  estimateEnd,
  estimateLabel,
  flipPlacement,
  setPlacementTarget,
  startPlacement,
  type PlacementState,
} from "@/components/admin/labels/court-placement";
import {
  createVideoClock,
  type VideoClock,
} from "@/components/admin/labels/video-clock";
import {
  liveShotsInOrder,
  type LabelPoint,
} from "@/lib/services/labels/session";
import { tag as tagOf } from "./fixtures/html-probe";
import {
  FIXTURE_POINT_IDS,
  labelSessionFixture,
} from "./fixtures/label-session";
import { createLoader } from "./fixtures/vm-modules";

/** The console's court panel in each of its states, and the views' outline while placing. */

type PanelProps = {
  point: LabelPoint | null;
  names: { p1: string; p2: string };
  placement: PlacementState;
  editable: boolean;
  playingShotId?: string | null;
  clock: VideoClock;
  onPlace: () => void;
  onTarget: () => void;
  onFlip: () => void;
  fill?: boolean;
  notice?: string | null;
  onEstimate?: (estimate: boolean) => void;
  placedEnd?: { shotId: string; target: "contact" | "landing" } | null;
  landingOnly?: boolean;
  onLandingLink?: () => void;
};

type ViewProps = {
  initialRailWidth?: number;
  video: React.ReactNode;
  court: React.ReactNode;
  placing?: boolean;
  children?: React.ReactNode;
};

const P1 = labelSessionFixture().points.find(
  (point) => point.id === FIXTURE_POINT_IDS.P1,
)!;
const NAMES = { p1: "Lee", p2: "Vargas" };

function loadPanel() {
  return createLoader().load(
    "src/components/admin/labels/label-court-panel.tsx",
  ) as {
    LabelCourtPanel: React.ComponentType<PanelProps>;
    isPlacing: (
      point: LabelPoint | null,
      placement: PlacementState,
      editable: boolean,
    ) => boolean;
  };
}

function render(props: Partial<PanelProps>): string {
  return renderToStaticMarkup(
    React.createElement(loadPanel().LabelCourtPanel, {
      point: P1,
      names: NAMES,
      placement: startPlacement(null),
      editable: true,
      clock: createVideoClock(null),
      onPlace: () => {},
      onTarget: () => {},
      onFlip: () => {},
      ...props,
    }),
  );
}

/** The header's title as read: its text, tags stripped, glyph and all. */
const title = (html: string) => {
  const start = html.indexOf("data-court-title");
  const end = html.indexOf("data-court-subtitle");
  if (start === -1 || end === -1) return undefined;
  const inner = html.slice(html.indexOf(">", start) + 1, end);
  return inner
    .slice(0, inner.lastIndexOf("</span>"))
    .replace(/<[^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim();
};
/** A cursor data URI's SVG, read back out of the markup's escaping. */
const cursorSvg = (tag: string) =>
  decodeURIComponent(tag.replace(/&#x27;/g, "'").replace(/&quot;/g, '"'));
const subtitle = (html: string) =>
  /data-court-subtitle="[^"]*"[^>]*>([^<]*)</.exec(html)?.[1];

test("a stroke the site removed draws no marks as the film passes it", () => {
  // The list leaves it out, so the court does too, and it clears nothing.
  const source = readFileSync(
    "src/components/admin/labels/label-court-panel.tsx",
    "utf8",
  );
  expect(source).toMatch(
    /const shots = useMemo\(\s*\(\) => \(point \? liveShots\(point, ghosts\) : NO_SHOTS\),/,
  );
  expect(source).toContain("courtMarksAt(shots, clock.get())");
});

test.describe("the landing's link on the court", () => {
  /** P1 with its second stroke met in the air at (1, 6), its first unplaced. */
  const linked = (landing: { x: number; y: number } | null): LabelPoint => {
    const nextId = liveShotsInOrder(P1, true)[2].id;
    return {
      ...P1,
      shots: P1.shots.map((shot) =>
        shot.id === "s-return"
          ? {
              ...shot,
              landingX: landing?.x ?? null,
              landingY: landing?.y ?? null,
            }
          : shot.id === nextId
            ? { ...shot, stroke: "overhead", contactX: 1, contactY: 6 }
            : shot,
      ),
    };
  };
  const onLandingLink = () => {};
  const armed = (target: "contact" | "landing") => {
    const start = startPlacement("s-return");
    return target === "landing" ? setPlacementTarget(start, "landing") : start;
  };

  test("filled: pressed, says where it comes from, draws the landing", () => {
    const html = render({
      point: linked(null),
      placement: armed("landing"),
      onLandingLink,
    });
    const button = tagOf(html, "data-court-link");
    expect(button).toContain('aria-pressed="true"');
    expect(html).toContain("Linked to shot 3");
    expect(subtitle(html)).toBe("Filled from shot 3 · moves with its contact");
  });

  test("landing only armed: not pressed, says so", () => {
    const html = render({
      point: linked(null),
      placement: armed("landing"),
      landingOnly: true,
      onLandingLink,
    });
    expect(tagOf(html, "data-court-link")).toContain('aria-pressed="false"');
    expect(html).toContain("Link to shot 3");
    expect(subtitle(html)).toBe("Next click moves the landing only");
  });

  test("stored apart: not pressed", () => {
    const html = render({
      point: linked({ x: 3, y: 3 }),
      placement: armed("landing"),
      onLandingLink,
    });
    expect(tagOf(html, "data-court-link")).toContain('aria-pressed="false"');
    expect(subtitle(html)).toBe("Apart from shot 3 contact");
  });

  test("a slid court says why, ahead of the link", () => {
    // Hit from y 24.49: a landing on that side of the net is a short ball.
    const html = render({
      point: linked({ x: 1, y: 20 }),
      placement: armed("landing"),
      onLandingLink,
    });
    expect(subtitle(html)).toContain("Didn’t clear the net");
  });

  test("a stroke called out or net has no toggle", () => {
    const point = linked(null);
    const html = render({
      point: {
        ...point,
        shots: point.shots.map((shot) =>
          shot.id === "s-return" ? { ...shot, result: "net" } : shot,
        ),
      },
      placement: armed("landing"),
      onLandingLink,
    });
    expect(html).not.toContain("data-court-link");
  });

  test("placing the contact, or no air stroke next: no toggle", () => {
    expect(
      render({
        point: linked(null),
        placement: armed("contact"),
        onLandingLink,
      }),
    ).not.toContain("data-court-link");
    expect(
      render({ point: P1, placement: armed("landing"), onLandingLink }),
    ).not.toContain("data-court-link");
  });
});

test.describe("the court panel", () => {
  test("not placing: the whole court, read-only, the playing stroke named", () => {
    const html = render({ playingShotId: "s-return" });
    expect(html).toContain('data-court-view="whole"');
    expect(html).toContain('viewBox="-10.985 -5.5 21.97 34.77"');
    expect(html).not.toContain('<button type="button" data-court-target');
    expect(html).not.toContain("data-court-steps");
    expect(title(html)).toBe("Point 1");
    expect(subtitle(html)).toBe("Shot 2 of 3 · Vargas");
  });

  test("placing a contact: the hitter's half, the prompt and the switch", () => {
    const html = render({ placement: startPlacement("s-return", "far") });
    expect(html).toContain('data-court-view="far"');
    expect(html).toContain('viewBox="-10.085 -3.5 20.17 16.224"');
    expect(title(html)).toBe("Click where shot 2 was hit");
    expect(subtitle(html)).toBe("Vargas’s side");
    expect(html).toMatch(
      /data-court-prompt=""[^>]*>Click where shot 2 was hit</,
    );
    expect(html).toMatch(
      /aria-pressed="true" data-court-step="contact"[^>]*><span aria-hidden="true" data-end-glyph="contact"[^>]*><\/span>Contact</,
    );
    expect(html).not.toContain("data-court-legend");
  });

  test("placing a let serve: the title ends with 'let'; other shots unchanged", () => {
    const withLet: LabelPoint = {
      ...P1,
      shots: P1.shots.map((s) =>
        s.id === "s-serve" ? { ...s, result: "let" as const } : s,
      ),
    };
    const html = render({
      point: withLet,
      placement: startPlacement("s-serve", "near"),
    });
    expect(title(html)).toBe("Click where shot 1 was hit · let");
    const other = render({
      point: withLet,
      placement: startPlacement("s-return", "far"),
    });
    expect(title(other)).toBe("Click where shot 2 was hit");
  });

  test("a let serve playing: the title ends with 'let'; another stroke playing, unchanged", () => {
    const withLet: LabelPoint = {
      ...P1,
      shots: P1.shots.map((s) =>
        s.id === "s-serve" ? { ...s, result: "let" as const } : s,
      ),
    };
    const html = render({ point: withLet, playingShotId: "s-serve" });
    expect(title(html)).toBe("Point 1 · let");
    expect(subtitle(html)).toBe("Shot 1 of 3 · Lee");
    const other = render({ point: withLet, playingShotId: "s-return" });
    expect(title(other)).toBe("Point 1");
  });

  test("a stray let on a rally stroke is not a let: no suffix", () => {
    const stray: LabelPoint = {
      ...P1,
      shots: P1.shots.map((s) =>
        s.id === "s-return" ? { ...s, result: "let" as const } : s,
      ),
    };
    expect(title(render({ point: stray, playingShotId: "s-return" }))).toBe(
      "Point 1",
    );
  });

  test("placing a landing: the other half; flipped, back on the hitter's for a net ball", () => {
    const landing = setPlacementTarget(
      startPlacement("s-return", "far"),
      "landing",
    );
    const html = render({ placement: landing });
    expect(html).toContain('data-court-view="near"');
    expect(title(html)).toBe("Click where shot 2 landed");
    expect(subtitle(html)).toBe("Lee’s side");
    expect(html).toMatch(
      /aria-pressed="true" data-court-step="landing"[^>]*><span aria-hidden="true" data-end-glyph="landing"[^>]*><\/span>Landing</,
    );
    expect(html).toMatch(/aria-pressed="false" data-court-flip=""/);
    expect(html).toContain('data-selected-ring="landing"');

    const flipped = render({ placement: flipPlacement(landing) });
    expect(flipped).toContain('data-court-view="far"');
    expect(subtitle(flipped)).toBe("Flipped to Vargas’s side · Net");
    expect(flipped).toMatch(/aria-pressed="true" data-court-flip=""/);
  });

  test("the prompt is drawn, not screen-reader only, in words alone; absent with nothing selected", () => {
    const html = render({ placement: startPlacement("s-return", "far") });
    const prompt = tagOf(html, "data-court-prompt");
    expect(prompt).not.toContain("sr-only");
    expect(prompt).toContain('aria-live="polite"');
    const titleTag = tagOf(html, "data-court-title");
    expect(titleTag).toContain("text-[13px]");
    expect(titleTag).toContain("font-medium");
    // No glyph leads the title, for either end: the words name it. The
    // switch below keeps its own.
    for (const placing of [
      html,
      render({
        placement: setPlacementTarget(
          startPlacement("s-return", "far"),
          "landing",
        ),
      }),
    ]) {
      expect(placing).toMatch(/data-court-title=""[^>]*><span aria-live/);
    }
    for (const idle of [
      render({}),
      render({ playingShotId: "s-return" }),
      render({ placement: startPlacement("s-return", "far"), editable: false }),
    ]) {
      expect(idle).not.toContain("data-court-prompt");
      expect(idle).not.toContain("data-end-glyph");
    }
  });

  test("the switch's buttons carry the end glyphs: a 7px ring for Contact, a 6px dot for Landing", () => {
    const html = render({ placement: startPlacement("s-return", "far") });
    expect(html).toMatch(
      /data-court-step="contact"[^>]*><span aria-hidden="true" data-end-glyph="contact" class="(?=[^"]*size-\[7px\])(?=[^"]*border-\[1\.5px\])/,
    );
    expect(html).toMatch(
      /data-court-step="landing"[^>]*><span aria-hidden="true" data-end-glyph="landing" class="(?=[^"]*bg-current)(?=[^"]*size-1\.5)/,
    );
  });

  test("the half's box carries the end's cursor: its glyph as an SVG data URI, the crosshair behind", () => {
    const html = render({ placement: startPlacement("s-return", "far") });
    const box = tagOf(html, "data-court-target");
    expect(box).toContain('data-court-cursor="contact"');
    expect(box).toMatch(
      /cursor:url\(&quot;data:image\/svg\+xml,[^)]*\) 12 12, crosshair/,
    );
    // The ring: a hollow circle, no fill.
    expect(cursorSvg(box)).toContain(
      "<circle cx='12' cy='12' r='5' stroke='white' stroke-width='1.5'/>",
    );
    const landing = tagOf(
      render({
        placement: setPlacementTarget(
          startPlacement("s-return", "far"),
          "landing",
        ),
      }),
      "data-court-target",
    );
    expect(landing).toContain('data-court-cursor="landing"');
    expect(cursorSvg(landing)).toContain(
      "<circle cx='12' cy='12' r='3' fill='white'/>",
    );
    expect(render({})).not.toContain("data-court-cursor");
  });

  test("read-only, or a selection that is not in the open point: no zoom", () => {
    for (const html of [
      render({ placement: startPlacement("s-return", "far"), editable: false }),
      render({ placement: startPlacement("somewhere-else", "far") }),
      render({ placement: startPlacement("s-return", "far"), point: null }),
    ]) {
      expect(html).toContain('data-court-view="whole"');
      expect(html).not.toContain("data-court-steps");
    }
    const empty = render({ point: null });
    expect(title(empty)).toBe("Court");
    expect(subtitle(empty)).toBe("No point open");
  });
});

test.describe("the whole court, drawn as Check match's", () => {
  test("the point's number is all it says; no key, no zoom buttons, no net posts", () => {
    const html = render({ playingShotId: "s-return" });
    expect(tagOf(html, "data-court-subtitle")).toContain("sr-only");
    expect(html).not.toContain("data-court-legend");
    expect(html).not.toContain("data-court-zoom");
    const art = html.slice(html.indexOf("data-court-art"));
    expect(art.slice(0, art.indexOf("</svg>"))).not.toContain("<circle");
  });

  test("a stroke in its hitter's colour, numbered as the rail numbers it", () => {
    const html = render({
      placement: startPlacement("s-return", "far"),
      editable: false,
    });
    // Player 2 hit it: the opponent's grey.
    expect(tagOf(html, "data-court-hit")).toContain('stroke="#94A3B8"');
    const serve = render({
      placement: startPlacement("s-serve", "near"),
      editable: false,
    });
    expect(tagOf(serve, "data-court-hit")).toContain('stroke="#60A5FA"');
    expect(html).toMatch(/leading-none text-white"[^>]*>2</);
  });
});

test.describe("the slid court and the estimate", () => {
  /** The return, its contact on Vargas's (far) side. */
  const returnWith = (patch: Partial<LabelPoint["shots"][number]>) => ({
    ...P1,
    shots: P1.shots.map((s) => (s.id === "s-return" ? { ...s, ...patch } : s)),
  });

  test("a landing on the hitter's own side: the box slides across the net, that side washed amber", () => {
    // Vargas hits from the far baseline; it bounces 3 m short of the net on
    // his own side.
    const point = returnWith({ landingX: 0.5, landingY: 14.885 });
    const landing = setPlacementTarget(
      startPlacement("s-return", "far"),
      "landing",
      24.49,
    );
    const html = render({ point, placement: landing });
    expect(html).toContain('data-court-slide="shank"');
    // The near half's box size, slid across the net: Vargas's side from the
    // net to 6.34 m back above it, Lee's service boxes below (court y 2 to
    // 18.224; SVG y 5.546 down).
    expect(html).toContain('viewBox="-10.085 5.546 20.17 16.224"');
    expect(html).toContain("data-court-wash");
    expect(tagOf(html, "data-court-wash")).toContain(
      "var(--rail-amber-wash-faint)",
    );
    expect(subtitle(html)).toBe("Didn’t clear the net · error by Vargas");
    // The NET label is still on screen.
    expect(html).toMatch(/>Net</);

    // Flipped by hand, it is the hitter's whole half as before.
    const flipped = render({ point, placement: flipPlacement(landing) });
    expect(flipped).not.toContain("data-court-slide");
  });

  test("a contact deep behind the baseline: the box slides back, with 2 m guides and the usual edge", () => {
    // 4.2 m behind the far baseline: past the usual 3.5 m run-off.
    const point = returnWith({ contactX: 2.4, contactY: 27.97 });
    const html = render({
      point,
      placement: startPlacement("s-return", "far"),
    });
    expect(html).toContain('data-court-slide="deep"');
    // Run-off to 5.5 m: the far box's top edge is 29.27 m, SVG y −5.5.
    expect(html).toContain('viewBox="-10.085 -5.5 20.17 16.224"');
    expect(
      [...html.matchAll(/data-court-guide="(\d+)"/g)].map((m) => m[1]),
    ).toEqual(["2", "4"]);
    expect(html).toContain("data-court-usual-edge-line");
    expect(html).toMatch(/data-court-usual-edge=""[^>]*>usual edge</);
    expect(subtitle(html)).toBe("Vargas’s side · run-off to 5.5 m");
    // Inside the usual run-off: no slide, the half's own box.
    const usual = render({
      point: returnWith({ contactX: 1.8, contactY: 24.49 }),
      placement: startPlacement("s-return", "far"),
    });
    expect(usual).not.toContain("data-court-slide");
    expect(usual).toContain('viewBox="-10.085 -3.5 20.17 16.224"');
  });

  test("a half's own box draws its run-off guides by default, labelled", () => {
    // Nothing placed yet, no slide: the far half's own 3.5 m run-off.
    const html = render({ placement: startPlacement("s-return", "far") });
    expect(html).not.toContain("data-court-slide");
    expect(
      [...html.matchAll(/data-court-guide="(\d+)"[^>]*>([^<]*)</g)].map((m) => [
        m[1],
        m[2],
      ]),
    ).toEqual([["2", "+2 m"]]);
    expect(html).toContain('data-court-runoff="far"');
    expect(html).toContain("data-court-usual-edge-line");
    expect(html).toMatch(/data-court-usual-edge=""[^>]*>usual edge</);
    // Kept at their size under the court's own zoom, like the marks.
    expect(tagOf(html, 'data-court-guide="2"')).toContain("scale(1.000)");
    // The whole court draws 2 m and 4 m behind each baseline.
    const whole = render({ placement: startPlacement(null) });
    expect(
      [...whole.matchAll(/data-court-guide="(\d+)"/g)].map((m) => m[1]),
    ).toEqual(["2", "4", "2", "4"]);
    expect(whole).not.toContain("data-court-usual-edge");
    // From one edge to the other, the word at the line's start.
    expect(tagOf(whole, 'data-court-guide="2"')).toContain("inset-x-0");
  });

  test("“Landing placed · next: shot N contact” in the subtitle's place, only when given", () => {
    const notice = "Landing placed · next: shot 2 contact";
    const html = render({
      placement: startPlacement("s-return", "far"),
      notice,
    });
    expect(html).toMatch(
      /data-placement-notice=""[^>]*>Landing placed · next: shot 2 contact</,
    );
    // After a contact the console passes none: the usual subtitle.
    const after = render({
      placement: setPlacementTarget(
        startPlacement("s-return", "far"),
        "landing",
      ),
    });
    expect(after).not.toContain("data-placement-notice");
    // Not placing (read-only), a notice is not drawn.
    expect(
      render({
        placement: startPlacement("s-return", "far"),
        editable: false,
        notice,
      }),
    ).not.toContain("data-placement-notice");
  });

  test("“Hit is an estimate” while placing; an estimate draws as a dashed amber ring", () => {
    const placing = startPlacement("s-return", "far");
    expect(render({ placement: placing })).not.toContain(
      "data-court-estimate-box",
    );
    const off = render({ placement: placing, onEstimate: () => {} });
    expect(off).toMatch(
      /data-court-estimate-box=""[\s\S]*?type="checkbox"[\s\S]*?Hit is an estimate</,
    );
    expect(tagOf(off, 'type="checkbox"')).not.toContain("checked");
    const point = returnWith({ unclear: ["contact_x", "contact_y"] });
    const on = render({ point, placement: placing, onEstimate: () => {} });
    expect(tagOf(on, 'type="checkbox"')).toContain('checked=""');
    expect(tagOf(on, "data-court-estimate=")).toContain("stroke-dasharray");
    expect(tagOf(on, "data-court-estimate=")).toContain("var(--rail-amber)");
    // Not placing: no box.
    expect(render({ onEstimate: () => {} })).not.toContain(
      "data-court-estimate-box",
    );
  });

  test("after a click the box speaks for the end just placed, not the one the court moved on to", () => {
    // The return's contact was just placed; the court is now on its landing.
    const point = returnWith({ unclear: ["contact_x", "contact_y"] });
    const moved = setPlacementTarget(
      startPlacement("s-return", "far"),
      "landing",
      null,
    );
    const html = render({
      point,
      placement: moved,
      placedEnd: { shotId: "s-return", target: "contact" },
      onEstimate: () => {},
    });
    expect(html).toContain('data-court-estimate-placed=""');
    expect(html).toMatch(/Shot \d+’s hit is an estimate</);
    // The contact is the estimate, though the landing is being placed.
    expect(tagOf(html, 'type="checkbox"')).toContain('checked=""');
    // The point's last landing placed: the court lets go, the box stays.
    const letGo = render({
      point,
      placedEnd: { shotId: "s-return", target: "landing" },
      onEstimate: () => {},
    });
    expect(letGo).toMatch(/Shot \d+’s landing is an estimate</);
    expect(letGo).not.toContain("data-court-legend");
  });

  test("`estimateEnd`: the placed end while its stroke is live, else the armed one", () => {
    const armed = startPlacement("b", "near");
    expect(estimateEnd(armed, null, ["a", "b"])).toEqual({
      shotId: "b",
      target: "contact",
      placed: false,
    });
    expect(
      estimateEnd(armed, { shotId: "a", target: "landing" }, ["a", "b"]),
    ).toEqual({ shotId: "a", target: "landing", placed: true });
    // A placed stroke of another point, or one since deleted, is let go.
    expect(
      estimateEnd(armed, { shotId: "z", target: "landing" }, ["a", "b"]),
    ).toMatchObject({ shotId: "b", placed: false });
    expect(estimateEnd(NO_PLACEMENT, null, ["a"])).toBeNull();
    expect(
      estimateLabel({ shotId: "a", target: "contact", placed: false }, 3),
    ).toBe("Hit is an estimate");
  });
});

test.describe("the blue outline while placing", () => {
  const far = startPlacement("s-return", "far");

  test("`isPlacing`: a live stroke of the open point, on a console that may write", () => {
    const { isPlacing } = loadPanel();
    expect(isPlacing(P1, far, true)).toBe(true);
    expect(isPlacing(P1, far, false)).toBe(false);
    expect(isPlacing(P1, startPlacement(null), true)).toBe(false);
    expect(isPlacing(P1, startPlacement("somewhere-else", "far"), true)).toBe(
      false,
    );
    expect(isPlacing(null, far, true)).toBe(false);
  });

  function view(file: string, name: string, placing: boolean): string {
    const View = (
      createLoader().load(file) as Record<
        string,
        React.ComponentType<ViewProps>
      >
    )[name];
    return renderToStaticMarkup(
      React.createElement(
        View,
        {
          initialRailWidth: 640,
          video: React.createElement("div", { "data-stub-video": "" }),
          court: React.createElement("div", { "data-stub-court": "" }),
          placing,
        },
        React.createElement("div", { "data-stub-rail": "" }),
      ),
    );
  }

  test("the full screen's court is marked while placing", () => {
    const file = "src/components/admin/labels/label-black-view.tsx";
    const on = tagOf(
      view(file, "LabelBlackView", true),
      "data-label-black-court",
    );
    expect(on).toContain('data-court-placing="true"');
    const off = tagOf(
      view(file, "LabelBlackView", false),
      "data-label-black-court",
    );
    expect(off).toContain('data-court-placing="false"');
  });
});

test("the placing court says Shift switches the end, until its row has a link or an estimate to show", () => {
  const { LabelPlaceCourt } = createLoader().load(
    "src/components/admin/labels/label-place-court.tsx",
  ) as { LabelPlaceCourt: React.ComponentType<Record<string, unknown>> };
  const serve = liveShotsInOrder(P1, true)[0];
  const html = (props: Record<string, unknown> = {}) =>
    renderToStaticMarkup(
      React.createElement(LabelPlaceCourt, {
        points: [P1],
        point: P1,
        names: NAMES,
        placement: startPlacement(serve.id),
        onEstimate: () => {},
        onPlace: () => {},
        onNet: () => {},
        ...props,
      }),
    );
  expect(html()).toMatch(
    /data-court-shift-hint=""[^>]*>Hold to switch hit and landing<.*?Shift/,
  );
  const placed = html({ placedEnd: { shotId: serve.id, target: "landing" } });
  expect(placed).toContain("data-court-estimate-box");
  expect(placed).not.toContain("data-court-shift-hint");
});

test("over the court a serve's landing says how far it misses its box", () => {
  const { landingMiss } = createLoader().load(
    "src/lib/services/labels/shot-derived.ts",
  ) as { landingMiss: (shot: Record<string, unknown>) => string | null };
  const serve = {
    stroke: "first_serve",
    contact_x: 1,
    contact_y: 0,
    landing_x: -1,
  };
  // The service line is 6.4 m past the net, which is 11.885 m up the court.
  expect(landingMiss({ ...serve, landing_y: 18 })).toBeNull();
  expect(landingMiss({ ...serve, landing_y: 18.785 })).toBe("0.5 m long");
  expect(landingMiss({ ...serve, landing_x: -5, landing_y: 15 })).toBe(
    "0.9 m wide",
  );
  // The other box: wide of the centre line, whichever end it is served from.
  expect(landingMiss({ ...serve, landing_x: 1.5, landing_y: 15 })).toBe(
    "1.5 m wide",
  );
  expect(
    landingMiss({
      ...serve,
      contact_x: -1,
      contact_y: 23.77,
      landing_x: -1.5,
      landing_y: 8,
    }),
  ).toBe("1.5 m wide");
  // The console's court alone asks for it, and for a serve alone.
  const court = readFileSync(
    "src/components/admin/labels/label-place-court.tsx",
    "utf8",
  );
  expect(court).toMatch(
    /missOf=\{\s*shot && isServeStroke\(shot\.stroke\)\s*\?/,
  );
});

test("a hit moved across the net leaves a landing read off the volley alone", () => {
  const source = readFileSync(
    "src/components/admin/labels/label-console.tsx",
    "utf8",
  );
  expect(source).toMatch(
    /end === "contact" && !filledLanding\(shot, following\)\s*\? landingAcross\(shot, point\.y\)\s*: null;/,
  );
});
