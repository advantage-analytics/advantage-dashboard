import { expect, test } from "@playwright/test";
import {
  buildMarkReadout,
  buildReadout,
  buildZoneReadout,
  hitFromPhrase,
  landedPhrase,
  markTitle,
  NO_VIDEO_LABEL,
  placeApronReadout,
  placeReadout,
  statRowTooltip,
  WATCH_POINT_LABEL,
  wonFigureLabel,
} from "@/components/dashboard/matches/match-detail/shots/viz-readout";
import type { VizDotMeta } from "@/components/dashboard/matches/match-detail/shots/viz-model";

const NAMES = { subject: "Reid" };

function meta(overrides: Partial<VizDotMeta> = {}): VizDotMeta {
  return {
    setNumber: 3,
    pointScore: "40-15",
    wonBySubject: true,
    shotType: "First Serve",
    result: "In",
    isAce: false,
    ...overrides,
  };
}

/* ── Title: the SUBJECT's own won/lost, either side ──────────────────────── */

test("title names the subject and reads 'won the point' when they won it", () => {
  const r = buildReadout(meta({ wonBySubject: true }), NAMES, "serve");
  expect(r.title).toBe("Reid won the point");
});

test("title reads 'lost the point' when the subject lost it", () => {
  const r = buildReadout(meta({ wonBySubject: false }), NAMES, "serve");
  expect(r.title).toBe("Reid lost the point");
});

test("the subject's own name is used, not a fixed player-1 label", () => {
  // The same dot, viewed with the OPPONENT as the subject: `wonBySubject` is
  // already resolved for that side by `computeViz`, so the readout only has
  // to print it. A player-2 viewer must never be told they won a point they
  // lost (guardrails §4).
  const r = buildReadout(
    meta({ wonBySubject: false }),
    { subject: "Okafor" },
    "serve",
  );
  expect(r.title).toBe("Okafor lost the point");
});

/* ── Line 1: only what the data says ─────────────────────────────────────── */

test("an ace reads as 'Ace' and does not repeat the serve description", () => {
  const r = buildReadout(
    meta({ shotType: "First Serve", result: "Ace" }),
    NAMES,
    "serve",
  );
  expect(r.lines[0]).toBe("Ace");
});

// Fix round 1: the case real data actually produces. An ace's own shot row is
// called "In" — the ace lives on the POINT (`resultType`), which is why
// `VizDotMeta.isAce` exists and why it is tested first.
test("an ace whose shot result is 'In' still reads 'Ace'", () => {
  const r = buildReadout(
    meta({ shotType: "First Serve", result: "In", isAce: true }),
    NAMES,
    "serve",
  );
  expect(r.lines[0]).toBe("Ace");
});

test("isAce wins over the shot description, whatever the shot row says", () => {
  const r = buildReadout(
    meta({ shotType: "Second Serve", result: null, isAce: true }),
    NAMES,
    "serve",
  );
  expect(r.lines[0]).toBe("Ace");
});

test("a non-ace serve called 'In' never reads 'Ace'", () => {
  const r = buildReadout(
    meta({ shotType: "First Serve", result: "In", isAce: false }),
    NAMES,
    "serve",
  );
  expect(r.lines[0]).toBe("First serve");
});

test("an out serve names the serve and the call", () => {
  const r = buildReadout(
    meta({ shotType: "Second Serve", result: "Out" }),
    NAMES,
    "serve",
  );
  expect(r.lines[0]).toBe("Second serve, out");
});

test("a netted ball reads 'into the net', never the raw 'Net'", () => {
  const r = buildReadout(
    meta({ shotType: "Forehand", result: "Net" }),
    NAMES,
    "returnPlacement",
  );
  expect(r.lines[0]).toBe("Forehand return, into the net");
});

test("a return names the stroke and the cut", () => {
  const r = buildReadout(
    meta({ shotType: "Backhand", result: "In" }),
    NAMES,
    "returnContact",
  );
  expect(r.lines[0]).toBe("Backhand return");
});

test("a rally shot names the stroke alone — the cut is not a return", () => {
  const r = buildReadout(
    meta({ shotType: "Forehand Volley", result: "In" }),
    NAMES,
    "rallyPosition",
  );
  expect(r.lines[0]).toBe("Forehand volley");
});

test("'In' alone says nothing a serve dot does not already say — no shot line", () => {
  const r = buildReadout(
    meta({ shotType: null, result: "In", pointScore: null }),
    NAMES,
    "serve",
  );
  expect(r.lines).toEqual(["Set 3"]);
});

/* ── Line 2: omitted parts, never invented ones ──────────────────────────── */

test("line 2 joins set and score with the mid dot — and never a speed", () => {
  // Single-camera speed is not accurate, so it is never shown, measured or
  // not (UGA coaches call, 2026-11-16). `meta()` carries 118 mph.
  const r = buildReadout(meta(), NAMES, "serve");
  expect(r.lines[r.monoLine]).toBe("Set 3 · 40-15");
  expect([r.title, ...r.lines].join(" ")).not.toMatch(/mph|km\/h|118/);
});

test("no point score omits that part, keeping the rest", () => {
  const r = buildReadout(meta({ pointScore: null }), NAMES, "serve");
  expect(r.lines[r.monoLine]).toBe("Set 3");
});

test("a blank point score string is treated as missing", () => {
  const r = buildReadout(meta({ pointScore: "   " }), NAMES, "serve");
  expect(r.lines[r.monoLine]).toBe("Set 3");
});

test("set 0 (unnumbered) omits the set part", () => {
  const r = buildReadout(meta({ setNumber: 0 }), NAMES, "serve");
  expect(r.lines[r.monoLine]).toBe("40-15");
});

test("nothing measured at all leaves the fact line out and monoLine at -1", () => {
  const r = buildReadout(
    meta({
      setNumber: 0,
      pointScore: null,
      shotType: null,
      result: null,
    }),
    NAMES,
    "serve",
  );
  expect(r.lines).toEqual([]);
  expect(r.monoLine).toBe(-1);
});

/* ── The global rule: no placeholder ever reaches the screen ─────────────── */

const HOLES: Partial<VizDotMeta>[] = [
  {},
  { shotType: null, result: null },
  { shotType: "", result: "" },
  { pointScore: null },
  { setNumber: 0, pointScore: null, shotType: null },
  { wonBySubject: false, result: "Net", shotType: null },
  { isAce: true, result: "In", shotType: "First Serve" },
];

for (const [i, hole] of HOLES.entries()) {
  for (const cut of [
    "serve",
    "returnPlacement",
    "returnContact",
    "rallyPosition",
  ] as const) {
    test(`readout ${i} on ${cut} never prints undefined, null or a 0 reading`, () => {
      const r = buildReadout(meta(hole), NAMES, cut);
      const text = [r.title, ...r.lines].join(" | ");
      expect(text).not.toContain("undefined");
      expect(text).not.toContain("null");
      expect(text).not.toContain("NaN");
      expect(text).not.toMatch(/mph|km\/h/);
      expect(text).not.toContain("Set 0");
      // No empty or dangling-separator line ever renders.
      for (const line of r.lines) {
        expect(line.trim()).not.toBe("");
        expect(line).not.toMatch(/(^ ?·|· ?$|· ·)/);
      }
    });
  }
}

/* ── Zones and placement ─────────────────────────────────────────────────── */

test("a zone readout says what its Statistics row's does: an ace is a point won, the average is its own court's", () => {
  const zone = (count: number, won: number, ace = 0) => ({
    count,
    won,
    ace,
    winPct: count === 0 ? 0 : Math.round(((won + ace) / count) * 100),
  });
  const zones = {
    "deuce-wide": zone(12, 6, 2),
    "deuce-body": zone(4, 1),
    "deuce-t": zone(4, 1),
    "ad-t": zone(9, 9),
    "ad-body": zone(0, 0),
    "ad-wide": zone(0, 0),
  } as never;
  const readout = {
    title: "Deuce wide",
    aside: "Points won",
    rows: [
      { side: "you", name: "Reid", detail: "8 of 12", value: "67%" },
      {
        name: "Deuce court average",
        detail: "10 of 20",
        value: "50%",
        muted: true,
      },
    ],
    hint: "Click to keep these 12 points",
  };
  expect(buildZoneReadout("deuce-wide", zones, false, "Reid")).toEqual(readout);
  expect(buildZoneReadout("deuce-wide", zones, true, "Reid").hint).toBe(
    "Click to show all again",
  );
  expect(
    statRowTooltip(
      { key: "deuce-wide", label: "Deuce wide", count: 12, won: 8, winPct: 67 },
      "serve",
      { label: "Deuce court", won: 10, count: 20 },
      false,
      "Reid",
    ),
  ).toEqual(readout);
});

test("the readout hangs above its mark and flips below at the top", () => {
  const stage = { w: 1000, h: 800 };
  expect(placeReadout({ x: 500, y: 400 }, stage)).toEqual({
    left: 500,
    top: 390,
    width: 220,
    below: false,
  });
  expect(placeReadout({ x: 500, y: 40 }, stage)).toEqual({
    left: 500,
    top: 50,
    width: 220,
    below: true,
  });
});

test("the readout slides along the stage's edges and fits a narrow phone", () => {
  const stage = { w: 320, h: 700 };
  expect(placeReadout({ x: 2, y: 400 }, stage).left).toBe(118);
  expect(placeReadout({ x: 318, y: 400 }, stage).left).toBe(202);
  expect(placeReadout({ x: 160, y: 400 }, { w: 200, h: 700 }).width).toBe(184);
});

test.describe("placeApronReadout (the Approaches pair's readout)", () => {
  // A 1000×800 stage with the court's centre line at x=500; the card is the
  // worst-case 220 wide, held 10px off its mark, 8px in from the stage.
  const stage = { w: 1000, h: 800 };
  const centre = 500;

  test("it opens outward into the apron: left of a left-half mark, right of a right-half one", () => {
    expect(placeApronReadout({ x: 400, y: 300 }, stage, centre)).toEqual({
      side: "left",
      left: 390,
      top: 300,
      width: 220,
    });
    expect(placeApronReadout({ x: 600, y: 300 }, stage, centre)).toEqual({
      side: "right",
      left: 610,
      top: 300,
      width: 220,
    });
  });

  test("with no room outward it opens on the other side", () => {
    // 100 - 10 - 220 < 8: the left apron cannot hold it.
    expect(placeApronReadout({ x: 100, y: 300 }, stage, centre)).toMatchObject({
      side: "right",
      left: 110,
    });
    // 900 + 10 + 220 > 992: nor can the right.
    expect(placeApronReadout({ x: 900, y: 300 }, stage, centre)).toMatchObject({
      side: "left",
      left: 890,
    });
  });

  test("when neither side fits it sits above the mark, then below at the top", () => {
    const narrow = { w: 300, h: 800 };
    expect(placeApronReadout({ x: 140, y: 400 }, narrow, 150)).toEqual({
      side: "above",
      left: 140,
      top: 390,
      width: 220,
    });
    expect(placeApronReadout({ x: 140, y: 40 }, narrow, 150)).toMatchObject({
      side: "below",
      top: 50,
    });
  });

  test("a side card is centred on its mark and kept off the stage's top and bottom", () => {
    expect(placeApronReadout({ x: 400, y: 20 }, stage, centre).top).toBe(88);
    expect(placeApronReadout({ x: 400, y: 790 }, stage, centre).top).toBe(712);
  });

  test("the gap is the caller's: the selection ring's radius plus 8", () => {
    expect(placeApronReadout({ x: 400, y: 300 }, stage, centre, 20).left).toBe(
      380,
    );
  });
});

test("a pair's readout names the mark it is about; a single mark's has no such line", () => {
  const m = meta({ shotType: "Forehand", pointScore: "30-15" });
  expect(
    buildMarkReadout(m, "won", "approaches", null, { part: "contact" }).part,
  ).toBe("Contact");
  expect(
    buildMarkReadout(m, "won", "approaches", null, { part: "placement" }).part,
  ).toBe("Placement");
  expect(buildMarkReadout(m, "won", "approaches", null)).not.toHaveProperty(
    "part",
  );
});

test("a shot with no contact says 'Contact not recorded' while the view draws contact; otherwise no such line", () => {
  const m = meta({ shotType: "Forehand", pointScore: "30-15" });
  expect(
    buildMarkReadout(m, "lost", "errors", null, { contactMissing: true })
      .contact,
  ).toBe("Contact not recorded");
  expect(
    buildMarkReadout(m, "lost", "errors", null, { contactMissing: false }),
  ).not.toHaveProperty("contact");
  expect(buildMarkReadout(m, "lost", "errors", null)).not.toHaveProperty(
    "contact",
  );
});

test("a mark panned out of view pins the readout to the nearest edge", () => {
  const stage = { w: 1000, h: 800 };
  expect(placeReadout({ x: -50, y: -200 }, stage)).toEqual({
    left: 118,
    top: 18,
    width: 220,
    below: true,
  });
  expect(placeReadout({ x: 1500, y: 2000 }, stage)).toEqual({
    left: 882,
    top: 782,
    width: 220,
    below: false,
  });
});

test.describe("buildMarkReadout (the lightbox's pill and card)", () => {
  const meta = {
    pointId: "p",
    setNumber: 2,
    pointScore: "30-15",
    wonBySubject: true,
    shotType: "First Serve",
    result: "In",
    isAce: false,
  };
  test("title, score and the caller's where; no rows, no video by default", () => {
    expect(
      buildMarkReadout(meta, "won", "serve", "Set 2 · Game 5 · You serving"),
    ).toEqual({
      title: "First serve, point won",
      score: "30-15",
      where: "Set 2 · Game 5 · You serving",
      match: null,
      hitFrom: null,
      landed: null,
      watch: false,
    });
  });
  test("nothing is invented: no score and no shot when unrecorded", () => {
    expect(
      buildMarkReadout(
        { ...meta, pointScore: null, shotType: null, result: null },
        "lost",
        "serve",
        null,
      ),
    ).toEqual({
      title: "Point lost",
      score: null,
      where: null,
      match: null,
      hitFrom: null,
      landed: null,
      watch: false,
    });
  });
  test("the season's match line and the watch ride along as handed", () => {
    expect(
      buildMarkReadout(meta, "won", "serve", null, {
        match: "vs Lee · Nov 3",
        watch: true,
      }),
    ).toMatchObject({ match: "vs Lee · Nov 3", watch: true });
  });
  test("a mark drawn at both ends has a Hit from and a Landed row", () => {
    const m = { ...meta, shotType: "Forehand", result: "Out" };
    expect(
      buildMarkReadout(m, "lost", "errors", null, {
        ends: {
          // 0.61 m past the baseline (11.885 m past the net) = 2 ft long.
          landing: { lateralM: 1, depthM: 11.885 + 0.61, atNet: false },
          // 0.91 m behind the hitter's baseline = 3 ft.
          contactDepthM: 0.91,
        },
      }),
    ).toMatchObject({
      hitFrom: "3 ft behind the baseline",
      landed: "2 ft long",
    });
  });
  test("the rows follow the shot's recorded ends, not the view: a pair has both even where the court draws its landing alone", () => {
    expect(
      buildMarkReadout(meta, "won", "rallyPlacement", null, {
        ends: {
          landing: { lateralM: 0, depthM: 8, atNet: false },
          contactDepthM: -1.22,
        },
      }),
    ).toMatchObject({
      hitFrom: "4 ft inside the baseline",
      landed: "13 ft inside the baseline",
    });
  });
  test("a landing alone has no rows — unless the view draws contact and none was recorded", () => {
    const landing = { lateralM: 0, depthM: 8, atNet: false };
    expect(
      buildMarkReadout(meta, "won", "rallyPlacement", null, {
        ends: { landing, contactDepthM: null },
      }),
    ).toMatchObject({ hitFrom: null, landed: null });
    expect(
      buildMarkReadout(meta, "won", "rallyPlacement", null, {
        ends: { landing, contactDepthM: null },
        contactMissing: true,
      }),
    ).toMatchObject({
      hitFrom: "Contact not recorded",
      landed: "13 ft inside the baseline",
      contact: "Contact not recorded",
    });
  });
});

test.describe("markTitle (the pill's and card's title)", () => {
  test("an ace is Ace", () => {
    expect(markTitle(meta({ isAce: true }), "won", "serve")).toBe("Ace");
  });
  test("the errors cut names the error, judged or not", () => {
    const m = meta({ shotType: "Forehand", result: "Out" });
    expect(markTitle({ ...m, errorKind: "unforced" }, "lost", "errors")).toBe(
      "Forehand unforced error",
    );
    expect(markTitle({ ...m, errorKind: "forced" }, "lost", "errors")).toBe(
      "Forehand forced error",
    );
    expect(markTitle({ ...m, errorKind: null }, "lost", "errors")).toBe(
      "Forehand error",
    );
    expect(
      markTitle(
        { ...m, shotType: "Second Serve", errorKind: "doubleFault" },
        "lost",
        "errors",
      ),
    ).toBe("Double fault");
    expect(markTitle({ ...m, shotType: null }, "lost", "errors")).toBe("Error");
  });
  test("elsewhere the shot and its call, or what became of the point", () => {
    expect(
      markTitle(
        meta({ shotType: "Backhand", result: "Out" }),
        "miss",
        "rallyPlacement",
      ),
    ).toBe("Backhand, out");
    expect(
      markTitle(
        meta({ shotType: "Forehand", result: "Net" }),
        "miss",
        "rallyPlacement",
      ),
    ).toBe("Forehand, into the net");
    expect(
      markTitle(
        meta({ shotType: "Forehand", result: "In" }),
        "won",
        "rallyPlacement",
      ),
    ).toBe("Forehand, point won");
    expect(
      markTitle(
        meta({ shotType: "Forehand", result: "In" }),
        "lost",
        "returnPlacement",
      ),
    ).toBe("Forehand return, point lost");
    // A miss the tracker gave no call is out.
    expect(
      markTitle(meta({ shotType: "Forehand", result: null }), "miss", "serve"),
    ).toBe("Forehand, out");
    expect(
      markTitle(meta({ shotType: null, result: null }), "won", "serve"),
    ).toBe("Point won");
  });
});

test.describe("hitFromPhrase / landedPhrase (the card's rows)", () => {
  test("contact: behind, inside or on the baseline, in the viewer's unit", () => {
    expect(hitFromPhrase(0.91)).toBe("3 ft behind the baseline");
    expect(hitFromPhrase(-1.22)).toBe("4 ft inside the baseline");
    expect(hitFromPhrase(0.1)).toBe("On the baseline");
    expect(hitFromPhrase(0.91, "m")).toBe("0.9 m behind the baseline");
  });
  test("landing: net, long, wide, both, inside, and an out called on the line", () => {
    const at = (lateralM: number, depthM: number, atNet = false) => ({
      lateralM,
      depthM,
      atNet,
    });
    expect(landedPhrase(at(0, 3, true), "Net")).toBe("In the net");
    expect(landedPhrase(at(0, 11.885 + 0.61), "Out")).toBe("2 ft long");
    expect(landedPhrase(at(4.115 + 0.3, 6), "Out")).toBe("1 ft wide");
    expect(landedPhrase(at(-(4.115 + 0.3), 11.885 + 0.61), "Out")).toBe(
      "2 ft long, 1 ft wide",
    );
    expect(landedPhrase(at(0, 11.885 - 1.83), "In")).toBe(
      "6 ft inside the baseline",
    );
    expect(landedPhrase(at(0, 11.885), "In")).toBe("On the baseline");
    expect(landedPhrase(at(4.1, 11.8), "Out")).toBe("Out, on the line");
  });
});

test("the card's closing words: Watch point, or No video for this point", () => {
  expect(WATCH_POINT_LABEL).toBe("Watch point");
  expect(NO_VIDEO_LABEL).toBe("No video for this point");
});

test.describe("statRowTooltip (a Statistics row's readout)", () => {
  const row = {
    key: "deuce-t",
    label: "Deuce T",
    count: 20,
    won: 12,
    winPct: 60,
  };
  const depth = { label: "Depth", won: 20, count: 40 };
  test("a won-rate row: won of count under what it counts, the group's average, keep these N", () => {
    expect(
      statRowTooltip(
        row,
        "serve",
        { label: "Deuce court", won: 35, count: 64 },
        false,
        "You",
      ),
    ).toEqual({
      title: "Deuce T",
      aside: "Points won",
      rows: [
        { side: "you", name: "You", detail: "12 of 20", value: "60%" },
        {
          name: "Deuce court average",
          detail: "35 of 64",
          value: "55%",
          muted: true,
        },
      ],
      hint: "Click to keep these 20 points",
    });
    expect(
      statRowTooltip(
        { ...row, count: 1, won: 1, winPct: 100 },
        "returnPlacement",
        depth,
        false,
        "You",
      ).hint,
    ).toBe("Click to keep this point");
  });
  test("only Serves names its average after the group: elsewhere the label is the split", () => {
    expect(
      statRowTooltip(row, "returnPlacement", depth, false, "You").rows[1],
    ).toEqual({
      name: "Average",
      detail: "20 of 40",
      value: "50%",
      muted: true,
    });
  });
  test("the kept row says how to let go; rally rows count and keep shots", () => {
    expect(statRowTooltip(row, "rallyPlacement", depth, true, "You").hint).toBe(
      "Click to show all again",
    );
    const rally = statRowTooltip(row, "rallyPosition", depth, false, "You");
    expect(rally.aside).toBe("Shots won");
    expect(rally.hint).toBe("Click to keep these 20 shots");
  });
  test("an errors share row counts its errors of the group's, no average", () => {
    expect(
      statRowTooltip(
        { key: "net", label: "Net", count: 4, won: 0, winPct: 33, share: true },
        "errors",
        { label: "Miss", won: 0, count: 12 },
        false,
        "Rivera",
      ),
    ).toEqual({
      title: "Net",
      aside: "Share of errors",
      rows: [{ side: "you", name: "Rivera", detail: "4 of 12", value: "33%" }],
      hint: "Click to keep these 4 points",
    });
  });
});

test("the Statistics headline is named for what it counts: shots on a rally cut, points elsewhere", () => {
  expect(wonFigureLabel("rallyPlacement")).toBe("Shots won");
  expect(wonFigureLabel("rallyPosition")).toBe("Shots won");
  for (const cut of [
    "serve",
    "returnPlacement",
    "returnContact",
    "errors",
  ] as const) {
    expect(wonFigureLabel(cut)).toBe("Points won");
  }
});
