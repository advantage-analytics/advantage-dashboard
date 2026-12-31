import { expect, test } from "@playwright/test";
import * as React from "react";

import { toCourtInHalf } from "@/components/admin/labels/court-geometry";
import {
  NO_PLACEMENT,
  flipPlacement,
  hitterHalf,
  nextPlacement,
  placementPrompt,
  setPlacementTarget,
  startPlacement,
} from "@/components/admin/labels/court-placement";
import {
  formatCourtPoint,
  formatFileTime,
  formatVideoTime,
  parseCourtPoint,
  parseFileTime,
  parseVideoTime,
} from "@/components/admin/labels/label-format";
import {
  INITIAL_SAVE_STATUS,
  saveStatusReducer,
  saveStatusView,
  type SaveEvent,
} from "@/components/admin/labels/save-status";
import { errorKindKeyPatch } from "@/components/admin/labels/stroke-keys";
import {
  applyLabelPointPatch,
  type LabelPointPatch,
  type LabelShotPatch,
} from "@/lib/services/labels/edit";
import type { LabelPoint, LabelShot } from "@/lib/services/labels/session";
import { applyUndoDiff } from "@/lib/services/labels/undo-diff";
import type { ShotGeometry } from "@/lib/services/labels/shot-derived";
import {
  editContext,
  labelPoint,
  labelSessionFixture,
  labelShot,
} from "./fixtures/label-session";
import { elements } from "./fixtures/react-tree";
import { createLoader } from "./fixtures/vm-modules";

/**
 * T6's client-side pure pieces: the court's click sequence and its prompt,
 * the header's save line, and the text the time and position cells accept.
 */

/** A stroke nobody has placed yet. */
const UNPLACED: ShotGeometry = {
  stroke: "forehand",
  contact_x: null,
  contact_y: null,
  landing_x: null,
  landing_y: null,
};

test.describe("court click placement", () => {
  test("first click writes contact_x/y, the second landing_x/y", () => {
    const selected = startPlacement("s-return");
    expect(placementPrompt(selected, 2)).toBe("Click where shot 2 was hit");

    const first = nextPlacement(
      selected,
      { x: 1.234, y: 24.567 },
      UNPLACED,
      [],
    );
    expect(first).not.toBeNull();
    // Only one end is known: no `result` key, so the stored value stands.
    expect(first!.patch).toEqual({ contact_x: 1.23, contact_y: 24.57 });
    expect(placementPrompt(first!.state, 2)).toBe("Click where shot 2 landed");

    // The landing click completes the pair: `result` rides in the same patch.
    const hit = { ...UNPLACED, ...first!.patch };
    const second = nextPlacement(first!.state, { x: -2.1, y: 3.49 }, hit, []);
    expect(second!.patch).toEqual({
      landing_x: -2.1,
      landing_y: 3.49,
      result: "in",
      result_called: false,
    });

    // The point's last stroke: the landing lets go rather than cycling
    // back to this stroke's contact.
    expect(second!.state).toEqual(NO_PLACEMENT);
    // Re-placing the hit on the landing's own side re-derives the result.
    const placed = { ...hit, ...second!.patch };
    expect(
      nextPlacement(
        startPlacement("s-return", "far"),
        { x: 0, y: 1 },
        placed,
        [],
      )!.patch,
    ).toEqual({
      contact_x: 0,
      contact_y: 1,
      result: "net",
      result_called: false,
    });
  });

  test("the landing click's result follows the stroke being placed", () => {
    const landing = {
      shotId: "s",
      target: "landing",
      half: "far",
      flipped: false,
    } as const;
    const from = (stroke: ShotGeometry["stroke"]): ShotGeometry => ({
      ...UNPLACED,
      stroke,
      contact_x: 1,
      contact_y: -0.5,
    });
    // Deep in the far court, past the service line: a rally ball is in, a
    // serve is long.
    const deep = { x: -2, y: 20 };
    expect(
      nextPlacement(landing, deep, from("backhand"), [])!.patch.result,
    ).toBe("in");
    expect(
      nextPlacement(landing, deep, from("first_serve"), [])!.patch.result,
    ).toBe("out");
    // A landing click on a stroke with no contact stored derives nothing.
    expect(nextPlacement(landing, deep, UNPLACED, [])!.patch).toEqual({
      landing_x: -2,
      landing_y: 20,
    });
  });

  test("with nothing selected a click places nothing and there is no prompt", () => {
    expect(
      nextPlacement(NO_PLACEMENT, { x: 0, y: 0 }, UNPLACED, []),
    ).toBeNull();
    expect(placementPrompt(NO_PLACEMENT, null)).toBeNull();
    expect(placementPrompt(startPlacement("gone"), null)).toBeNull();
  });
});

test.describe("which half the court zooms to", () => {
  const clue = (hitter: "p1" | "p2" | null, contactY: number | null) => ({
    hitter,
    contactY,
  });

  test("the hitter's half: the stored contact, else read off the stroke before, else near", () => {
    // Its own contact wins, whatever came before.
    expect(hitterHalf(clue("p1", 24.5), [clue("p2", 25)])).toBe("far");
    expect(hitterHalf(clue("p1", -0.3))).toBe("near");
    // Unplaced: across the net from the other player's last contact…
    expect(hitterHalf(clue("p2", null), [clue("p1", -0.3)])).toBe("far");
    expect(hitterHalf(clue("p1", null), [clue("p2", 24.5)])).toBe("near");
    // …on the same side as this player's own (a second serve after a fault).
    expect(hitterHalf(clue("p1", null), [clue("p1", 24.5)])).toBe("far");
    // The nearest earlier stroke WITH a contact; tombstones say nothing.
    expect(
      hitterHalf(clue("p1", null), [
        clue("p2", 24.5),
        clue("p1", null),
        { ...clue("p1", 20), status: "deleted" },
      ]),
    ).toBe("near");
    // Nothing to go on: near.
    expect(hitterHalf(clue("p1", null))).toBe("near");
    expect(hitterHalf(clue("p1", null), [clue("p2", null)])).toBe("near");
  });

  test("contact shows the hitter's half, landing the other", () => {
    const contact = startPlacement("s", "far");
    expect(contact).toEqual({
      shotId: "s",
      target: "contact",
      half: "far",
      flipped: false,
    });
    const landing = setPlacementTarget(contact, "landing");
    expect(landing).toMatchObject({ target: "landing", half: "near" });
    expect(setPlacementTarget(landing, "contact")).toEqual(contact);
    // The same target changes nothing; nothing selected has no target to set.
    expect(setPlacementTarget(contact, "contact")).toBe(contact);
    expect(setPlacementTarget(NO_PLACEMENT, "landing")).toBe(NO_PLACEMENT);
  });

  test("a click moves on to the other end, on the half that end belongs on", () => {
    // Contact placed in the near half: the landing is asked for on the far.
    const first = nextPlacement(
      startPlacement("s", "near"),
      { x: 1, y: -0.5 },
      UNPLACED,
      [],
    )!;
    expect(first.state).toEqual({
      shotId: "s",
      target: "landing",
      half: "far",
      flipped: false,
    });
    // A contact placed just across the net line still decides by its own y.
    const across = nextPlacement(
      startPlacement("s", "near"),
      { x: 0, y: 12.2 },
      UNPLACED,
      [],
    )!;
    expect(across.state.half).toBe("near");
  });

  test("Flip side shows the other half, and is dropped with the end it was for", () => {
    const landing = setPlacementTarget(startPlacement("s", "near"), "landing");
    const flipped = flipPlacement(landing);
    expect(flipped).toEqual({
      shotId: "s",
      target: "landing",
      half: "near",
      flipped: true,
    });
    expect(flipPlacement(flipped)).toEqual(landing);
    expect(flipPlacement(NO_PLACEMENT)).toBe(NO_PLACEMENT);

    // A net ball: the landing click on the hitter's own half derives "net",
    // and the cycle returns to the contact on that same half, unflipped.
    const hit = { ...UNPLACED, contact_x: 1, contact_y: -0.5 };
    const net = nextPlacement(flipped, { x: 0.4, y: 11.2 }, hit, [
      { id: "s", hitter: "p1", contactY: -0.5 },
      { id: "s2", hitter: "p2", contactY: null },
    ])!;
    expect(net.patch).toEqual({
      landing_x: 0.4,
      landing_y: 11.2,
      result: "net",
      result_called: false,
    });
    // On to the next stroke's contact, unflipped, across from the hitter.
    expect(net.state).toEqual({
      shotId: "s2",
      target: "contact",
      half: "far",
      flipped: false,
    });

    // Switching ends drops the flip: back to the contact on the hitter's
    // half, and the landing is across the net again.
    expect(setPlacementTarget(flipped, "contact")).toEqual(
      startPlacement("s", "near"),
    );
    // A flipped CONTACT is the labeller saying the hitter stood on the other
    // side — so the landing goes across from where they put it…
    const wrongGuess = flipPlacement(startPlacement("s", "near"));
    expect(wrongGuess).toMatchObject({ half: "far", flipped: true });
    expect(setPlacementTarget(wrongGuess, "landing")).toMatchObject({
      half: "near",
      flipped: false,
    });
    // …unless a contact is already stored, which outranks the screen.
    expect(setPlacementTarget(wrongGuess, "landing", -0.5)).toMatchObject({
      half: "far",
    });
  });

  test("a click in the surround still writes a coordinate, and the pair's result", () => {
    // The far half's top-left corner region: long and wide of the lines.
    const out = toCourtInHalf("far", { sx: 4, sy: 3 });
    expect(out.x).toBeLessThan(-5.485);
    expect(out.y).toBeGreaterThan(23.77);
    const hit = { ...UNPLACED, contact_x: 1, contact_y: -0.5 };
    const landing = setPlacementTarget(startPlacement("s", "near"), "landing");
    const step = nextPlacement(landing, out, hit, [])!;
    expect(step.patch).toEqual({
      landing_x: -9.28,
      landing_y: 26.78,
      result: "out",
      result_called: false,
    });

    // Deep contact, in the run-off behind the near baseline.
    const deep = toCourtInHalf("near", { sx: 50, sy: 97 });
    const contact = nextPlacement(
      startPlacement("s", "near"),
      deep,
      UNPLACED,
      [],
    )!;
    expect(contact.patch).toEqual({ contact_x: 0, contact_y: -3.01 });
  });
});

test.describe("the header's save line", () => {
  const run = (...events: SaveEvent[]) =>
    events.reduce(saveStatusReducer, INITIAL_SAVE_STATUS);
  const NOW = 1_000_000;

  test("draws nothing before the first edit", () => {
    expect(saveStatusView(INITIAL_SAVE_STATUS, NOW)).toEqual({ tone: "idle" });
  });

  test("Saving… while a write is in flight, then Saved · just now", () => {
    expect(saveStatusView(run({ type: "start" }), NOW)).toEqual({
      tone: "saving",
      text: "Saving…",
    });
    expect(
      saveStatusView(run({ type: "start" }, { type: "success", at: NOW }), NOW),
    ).toEqual({ tone: "saved", text: "Saved · just now" });
  });

  test("an error after a failed write", () => {
    const view = saveStatusView(
      run({ type: "start" }, { type: "failure", message: "write refused" }),
      NOW,
    );
    expect(view).toEqual({ tone: "error", text: "Not saved · write refused" });
  });

  test("stays Saving… until every write settles; the last to settle wins", () => {
    const two = run({ type: "start" }, { type: "start" });
    const oneFailed = saveStatusReducer(two, {
      type: "failure",
      message: "x",
    });
    expect(saveStatusView(oneFailed, NOW).tone).toBe("saving");
    expect(
      saveStatusView(
        saveStatusReducer(oneFailed, { type: "success", at: NOW }),
        NOW,
      ).tone,
    ).toBe("saved");
  });

  test('"just now" ages into minutes and hours', () => {
    const saved = run({ type: "start" }, { type: "success", at: NOW });
    expect(saveStatusView(saved, NOW + 59_000)).toMatchObject({
      text: "Saved · just now",
    });
    expect(saveStatusView(saved, NOW + 5 * 60_000)).toMatchObject({
      text: "Saved · 5 min ago",
    });
    expect(saveStatusView(saved, NOW + 2 * 3_600_000)).toMatchObject({
      text: "Saved · 2 h ago",
    });
  });
});

test.describe("cell text", () => {
  test("time parses what formatVideoTime prints", () => {
    for (const seconds of [0, 12.3, 2472, 2473.1, 3723.4]) {
      expect(parseVideoTime(formatVideoTime(seconds))).toBeCloseTo(seconds, 6);
    }
    expect(parseVideoTime("41:13.1")).toBeCloseTo(2473.1, 6);
    expect(parseVideoTime("1:02:03.4")).toBeCloseTo(3723.4, 6);
    expect(parseVideoTime("2472.5")).toBeCloseTo(2472.5, 6);
    expect(parseVideoTime("  ")).toBeNull();
    for (const bad of ["41:61", "1:60:00", "abc", "-3", "1:2:3:4", "4 1"]) {
      expect(parseVideoTime(bad), bad).toBeUndefined();
    }
  });

  test("time on a trimmed file: the player's clock in, the stored clock out", () => {
    // Gimena v Vicente: the vendor's copy starts 852.08 s into the upload, and
    // the first stroke is stored at 853.751 — 0:01.7 in the player.
    const offset = 852.0812548480718;
    expect(formatFileTime(853.751, offset)).toBe("0:01.7");
    expect(formatFileTime(853.751)).toBe("14:13.8");
    expect(parseFileTime("0:01.7", offset)).toBe(853.781);
    expect(parseFileTime("0:01.7")).toBe(1.7);
    expect(parseFileTime("", offset)).toBeNull();
    expect(parseFileTime("41:61", offset)).toBeUndefined();
  });

  test("a position parses what formatCourtPoint prints", () => {
    expect(parseCourtPoint(formatCourtPoint(-0.8, 17.79)!)).toEqual({
      x: -0.8,
      y: 17.79,
    });
    expect(parseCourtPoint("1.2 3")).toEqual({ x: 1.2, y: 3 });
    expect(parseCourtPoint("")).toBeNull();
    for (const bad of ["1.2", "1, 2, 3", "x, 2", "1e3, 2"]) {
      expect(parseCourtPoint(bad), bad).toBeUndefined();
    }
  });
});

test.describe("a typed position and a picked spin", () => {
  test("spin reads as the match Video tab prints it", () => {
    const { spinLabel } = createLoader().load(
      "src/components/admin/labels/label-format.ts",
    ) as {
      spinLabel: (stroke: string | null, spin: string | null) => string | null;
    };
    const { shotSpinLabel } = createLoader().load(
      "src/components/dashboard/matches/match-detail/film/film-shots.ts",
    ) as {
      shotSpinLabel: (shot: {
        shotType: string | null;
        spinType: string | null;
      }) => string | null;
    };
    // The same vendor value, on the row the Video tab would draw it on.
    for (const spin of ["topspin", "flat", "backspin", "sidespin"]) {
      // Backspin on a serve is no serve spin: here it is still to be set.
      expect(spinLabel("second_serve", spin)).toBe(
        spin === "backspin"
          ? null
          : shotSpinLabel({ shotType: "Second Serve", spinType: spin }),
      );
      expect(spinLabel("backhand", spin)).toBe(
        shotSpinLabel({ shotType: "Backhand", spinType: spin }),
      );
    }
    expect(spinLabel("first_serve", "topspin")).toBe("Kick");
    expect(spinLabel("forehand", "topspin")).toBe("Topspin");
    expect(spinLabel("forehand", null)).toBeNull();
    expect(spinLabel(null, "sidespin")).toBe("Sidespin");
  });

  test("the result is deriveShotResult of the row after the edit", () => {
    const { positionPatch } = createLoader().load(
      "src/lib/services/labels/shot-derived.ts",
    ) as {
      positionPatch: (
        shot: LabelShot,
        end: "contact" | "landing",
        point: { x: number; y: number } | null,
      ) => LabelShotPatch;
    };
    const shots = labelSessionFixture().points.flatMap((p) => p.shots);
    const serve = shots.find((shot) => shot.id === "s-serve")!;
    // The stroke decides: 20.0 m deep is long for a serve…
    expect(positionPatch(serve, "landing", { x: 0.6, y: 20 })).toEqual({
      landing_x: 0.6,
      landing_y: 20,
      result: "out",
      result_called: false,
    });
    // …and in for the return, whose contact is on the far side.
    const back = shots.find((shot) => shot.id === "s-return")!;
    expect(positionPatch(back, "landing", { x: 0.6, y: 2 }).result).toBe("in");
    // A cleared end leaves nothing to derive from: no `result` key, so the
    // stored value stands — the court click's own rule.
    expect(positionPatch(back, "landing", null)).toEqual({
      landing_x: null,
      landing_y: null,
    });
  });
});

test.describe("let patch guard", () => {
  const { planShotWrite } = createLoader().load(
    "src/components/admin/labels/shot-write-plan.ts",
  ) as {
    planShotWrite: (
      before: LabelShot,
      patch: LabelShotPatch,
    ) => { error: string } | { row: LabelShot };
  };
  const shots = labelSessionFixture().points.flatMap((p) => p.shots);

  test("a let on a non-serve is refused and yields no row", () => {
    const back = shots.find((shot) => shot.id === "s-return")!;
    const plan = planShotWrite(back, { result: "let" });
    expect(plan).toEqual({ error: "Only a serve can be a let." });
    expect("row" in plan).toBe(false);
  });

  test("a let on a serve returns the patched row", () => {
    const serve = shots.find((shot) => shot.id === "s-serve")!;
    const plan = planShotWrite(serve, { result: "let" });
    expect("error" in plan).toBe(false);
    expect((plan as { row: LabelShot }).row.result).toBe("let");
  });
});

/**
 * `TextEditor` rendered by hand: a `react` whose `useState` / `useRef` keep
 * their slots between calls, so a handler from one render can be fired after
 * another — or, as the console's window Escape does, before any re-render.
 */
function textEditorHarness() {
  const slots: unknown[] = [];
  let cursor = 0;
  let dirty = false;
  const react = {
    ...React,
    useState: (init: unknown) => {
      const at = cursor++;
      if (!(at in slots)) {
        slots[at] =
          typeof init === "function" ? (init as () => unknown)() : init;
      }
      const set = (next: unknown) => {
        slots[at] =
          typeof next === "function"
            ? (next as (v: unknown) => unknown)(slots[at])
            : next;
        dirty = true;
      };
      return [slots[at], set];
    },
    useRef: (init: unknown) => {
      const at = cursor++;
      if (!(at in slots)) slots[at] = { current: init };
      return slots[at];
    },
    useLayoutEffect: () => {},
  };
  const { TextEditor } = createLoader({ stubs: { react } }).load(
    "src/components/admin/labels/label-cells.tsx",
  ) as {
    TextEditor: (props: Record<string, unknown>) => React.ReactElement;
  };
  const commits: unknown[] = [];
  /** One render — re-run while the render itself set state — → the input. */
  function render(props: { text: string; draftKey?: string }) {
    let tree: React.ReactElement | null = null;
    for (let pass = 0; pass === 0 || (dirty && pass < 5); pass++) {
      dirty = false;
      cursor = 0;
      tree = TextEditor({
        label: "Shot 3 time",
        parse: (text: string) => parseFileTime(text, 940),
        onCommit: (value: unknown) => commits.push(value),
        ...props,
      });
    }
    const input = elements(tree).find((el) => el.type === "input")!;
    const on = input.props as Record<string, (event?: unknown) => void>;
    return {
      value: input.props.value,
      type: (value: string) => on.onChange({ target: { value } }),
      key: (key: string, blur: () => void = () => {}) =>
        on.onKeyDown({
          key,
          preventDefault() {},
          currentTarget: { blur },
        }),
      blur: () => on.onBlur(),
    };
  }
  return { render, commits };
}

test.describe("the time cell's editor", () => {
  test("its draft belongs to the shot, so the shown time changing under it keeps it", () => {
    const { render, commits } = textEditorHarness();
    render({ text: "0:10.2", draftKey: "w-return" }).type("0:12.0");
    // The film scrubs: the same stroke's editor, drawn again over another
    // shown time, keeps what was typed rather than resetting or remounting.
    expect(render({ text: "0:11.0", draftKey: "w-return" }).value).toBe(
      "0:12.0",
    );
    const again = render({ text: "0:10.5", draftKey: "w-return" });
    expect(again.value).toBe("0:12.0");
    // Leaving writes it, on the analysis clock (file + 940).
    again.blur();
    expect(commits).toEqual([952]);
    // Another stroke's editor starts from its own time.
    commits.length = 0;
    render({ text: "0:10.2", draftKey: "w-return" }).type("0:13.0");
    expect(render({ text: "0:20.3", draftKey: "w-lit" }).value).toBe("0:20.3");
    expect(commits).toEqual([]);
  });

  test("Escape reverts and writes nothing, even through the blur the console's Escape causes", () => {
    const { render, commits } = textEditorHarness();
    render({ text: "0:10.2", draftKey: "w-return" }).type("0:12.0");
    const typed = render({ text: "0:10.2", draftKey: "w-return" });
    expect(typed.value).toBe("0:12.0");
    // The window's Escape handler blurs the field in the same keydown: the
    // blur runs with this render's handlers, the draft still in them.
    typed.key("Escape");
    typed.blur();
    expect(commits).toEqual([]);
    expect(render({ text: "0:10.2", draftKey: "w-return" }).value).toBe(
      "0:10.2",
    );

    // Typing again after an Escape is a new draft: leaving writes it.
    render({ text: "0:10.2", draftKey: "w-return" }).type("0:14.0");
    render({ text: "0:10.2", draftKey: "w-return" }).blur();
    expect(commits).toEqual([954]);

    // Enter writes once: its blur commits, nothing else does.
    commits.length = 0;
    render({ text: "0:10.2", draftKey: "w-return" }).type("0:12.5");
    const entered = render({ text: "0:10.2", draftKey: "w-return" });
    entered.key("Enter", () => entered.blur());
    expect(commits).toEqual([952.5]);
  });
});

test.describe("forced or unforced, through undo and redo", () => {
  test("a kind set by the tray's click or by E is reverted by ⌘Z and re-applied by ⌘⇧Z", () => {
    const { BlackShotRow } = createLoader().load(
      "src/components/admin/labels/label-black-shot-row.tsx",
    ) as {
      BlackShotRow: (props: Record<string, unknown>) => React.ReactElement;
    };
    // A serve, a return, and p1's forehand out: an error point.
    let row: LabelPoint = labelPoint("u-point", 0, {
      winner: "p2",
      ending: "error",
      endedBy: "p1",
      shots: [
        labelShot("u-serve", "u-point", {
          stroke: "first_serve",
          result: "in",
          videoTime: 1,
        }),
        labelShot("u-return", "u-point", {
          hitter: "p2",
          stroke: "backhand",
          result: "in",
          videoTime: 2,
        }),
        labelShot("u-last", "u-point", {
          stroke: "forehand",
          // Without one the strip asks for the spin, and the toggle waits.
          spin: "topspin",
          result: "out",
          videoTime: 3,
        }),
      ],
    });
    // The server's journal, as `label_row_history_capture` keeps it: each
    // write pushes the whole row it replaced; undo and redo swap whole rows,
    // and the console takes the answer through `applyUndoDiff`.
    let server = row;
    const undo: LabelPoint[] = [];
    const redo: LabelPoint[] = [];
    const save = (pointId: string, patch: LabelPointPatch) => {
      expect(pointId).toBe("u-point");
      undo.push(server);
      redo.length = 0;
      server = applyLabelPointPatch(server, patch);
      // The console's own optimistic row (`patchPoint`).
      row = applyLabelPointPatch(row, patch);
    };
    const rewind = (from: LabelPoint[], to: LabelPoint[]) => {
      const image = from.pop()!;
      to.push(server);
      server = image;
      [row] = applyUndoDiff([row], [image], []);
    };
    const pressed = () => {
      const tree = BlackShotRow({
        shot: row.shots[2],
        number: 3,
        point: row,
        pointNumber: 1,
        edit: editContext({ selectedShotId: "u-last", onPatchPoint: save }),
      });
      const buttons = elements(tree).filter(
        (element) =>
          typeof element.type === "function" &&
          "data-error-kind" in element.props,
      );
      return {
        kind: buttons[0].props["data-error-kind"] || null,
        click: () =>
          (
            buttons[0].props.onClick as (e: {
              stopPropagation: () => void;
            }) => void
          )({ stopPropagation: () => {} }),
      };
    };

    expect(pressed().kind).toBeNull();
    // The tray's click: Forced.
    pressed().click();
    expect(pressed().kind).toBe("forced");
    // E on the same stroke: on to Unforced, through the same point write.
    save("u-point", errorKindKeyPatch(row, "u-last")!);
    expect(server.errorKind).toBe("unforced");
    expect(pressed().kind).toBe("unforced");
    // Neither made the point edited: the kind is not a seeded field.
    expect(row.status).toBe("unchanged");

    // ⌘Z reverts E's write, then the click's.
    rewind(undo, redo);
    expect(pressed().kind).toBe("forced");
    rewind(undo, redo);
    expect(pressed().kind).toBeNull();
    expect(server.errorKind).toBeNull();
    // ⌘⇧Z re-applies them in order.
    rewind(redo, undo);
    expect(pressed().kind).toBe("forced");
    rewind(redo, undo);
    expect(pressed().kind).toBe("unforced");
    expect(server.errorKind).toBe("unforced");
    // And E carries on from the restored kind.
    expect(errorKindKeyPatch(row, "u-last")).toEqual({
      error_kind: "forced",
    });
  });
});
