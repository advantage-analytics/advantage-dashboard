import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  LABEL_MARK_META,
  type LabelMark,
  type LabelMarkCode,
  type LabelMarks,
} from "@/lib/services/labels/marks";
import {
  firstAmberStop,
  LABELLER_SIDE_NAMES,
  labellerSession,
} from "@/lib/services/labels/labeller-view";
import type { LabelSession } from "@/lib/services/labels/session";
import { text } from "./fixtures/html-probe";
import { labelPoint, labelSessionFixture } from "./fixtures/label-session";
import { createLoader } from "./fixtures/vm-modules";

/**
 * The labeller's console (`/label/[sessionId]`), rendered offline: what a
 * labeller sees and does not, what the header offers each of them, and the
 * point the page opens on. No database.
 */

type Props = Record<string, unknown>;

function render(props: Props): string {
  const { LabelConsole } = createLoader().load(
    "src/components/admin/labels/label-console.tsx",
  ) as { LabelConsole: React.ComponentType<Props> };
  return renderToStaticMarkup(React.createElement(LabelConsole, props));
}

/** The whole element (a `<div>`) carrying `attr`, matched to its close. */
function divAt(html: string, attr: string): string {
  const at = html.indexOf(attr);
  expect(at, attr).toBeGreaterThan(-1);
  const start = html.lastIndexOf("<div", at);
  const tags = /<div\b|<\/div>/g;
  tags.lastIndex = start;
  let depth = 0;
  for (let m = tags.exec(html); m; m = tags.exec(html)) {
    depth += m[0] === "</div>" ? -1 : 1;
    if (depth === 0) return html.slice(start, m.index + m[0].length);
  }
  throw new Error(`unbalanced <div> at ${attr}`);
}

const save = async () => ({ ok: true });
/** Every operation, never called by a static render. */
const OPERATIONS = new Proxy({}, { get: () => save });

function consoleProps(overrides: Props = {}): Props {
  return {
    session: labelSessionFixture(),
    video: null,
    onSaveShot: save,
    onSavePoint: save,
    operations: OPERATIONS,
    ...overrides,
  };
}

const NAMES = ["Jordan Lee", "Elena Vargas", "Lee", "Vargas"];

test.describe("viewerKind=labeller", () => {
  test("no player, admin link or derivation; Player 1 and Player 2; Publish", () => {
    const html = render(
      consoleProps({
        viewerKind: "labeller",
        exit: { href: "/label", label: "Back to my matches" },
      }),
    );
    for (const name of NAMES) expect(html).not.toContain(name);
    expect(html).not.toContain("/admin");
    expect(html).not.toContain("derivation");
    const footer = divAt(html, "data-label-rail-footer");
    expect(footer).toMatch(/data-submit-review="[^>]*>Publish</);
    expect(footer).toContain('href="/label"');
    expect(html).not.toContain("data-mark-complete");
    expect(html).not.toContain("data-reopen-session");
  });

  test("the rail and the tray say Player 1 and Player 2, never an end of the court", () => {
    const html = render(consoleProps({ viewerKind: "labeller" }));
    expect(html).toMatch(/>Player 1</);
    expect(html).toMatch(/>Player 2</);
    expect(html).not.toMatch(/>Near</);
    expect(html).not.toMatch(/>Far</);
  });

  test("a labeller can still switch a stroke's hitter, between Player 1 and Player 2", () => {
    const session = labellerSession(labelSessionFixture());
    const point = session.points.find((p) => p.shots.length > 0)!;
    const html = render(
      consoleProps({
        viewerKind: "labeller",
        session,
        initialExpandedPointId: point.id,
      }),
    );
    // Every stroke's hitter cell is there, editable, and names a side by
    // number — never a surname cut from "Player 1" (sideNames would give "1").
    const cells = [...html.matchAll(/data-cell="Shot \d+ player"/g)];
    expect(cells.length).toBeGreaterThan(0);
    for (const cell of cells) {
      // The cell's own `<span>`, matched to its close — never the page after
      // it, where a winner mark's "Player 1" would answer for a broken cell.
      const start = html.lastIndexOf("<span", cell.index!);
      const tags = /<span\b|<\/span>/g;
      tags.lastIndex = start;
      let depth = 0;
      let end = -1;
      for (let m = tags.exec(html); m; m = tags.exec(html)) {
        depth += m[0] === "</span>" ? -1 : 1;
        if (depth === 0) {
          end = m.index + m[0].length;
          break;
        }
      }
      expect(end, cell[0]).toBeGreaterThan(start);
      const own = html.slice(start, end);
      expect(own).toMatch(/>Player [12]</);
      expect(own).toContain('tabindex="0"');
    }
    // The menu the cell opens offers exactly the two numbered sides.
    const { sideOptions } = createLoader().load(
      "src/components/admin/labels/label-format.ts",
    ) as typeof import("@/components/admin/labels/label-format");
    expect(sideOptions(LABELLER_SIDE_NAMES).map((o) => o.label)).toEqual([
      "Player 1",
      "Player 2",
    ]);
  });

  test("the session the page passes carries no identifying field", () => {
    const stripped = labellerSession(labelSessionFixture());
    const json = JSON.stringify(stripped);
    for (const name of NAMES) expect(json).not.toContain(name);
    expect(json).not.toContain(labelSessionFixture().matchId);
    expect(json).not.toContain(labelSessionFixture().jobId as string);
    expect(json).not.toContain(labelSessionFixture().derivationVersion);
    expect(stripped.points).toEqual(labelSessionFixture().points);
  });

  test("a practice copy's button keeps Submit: it is graded, never published", () => {
    const footer = divAt(
      render(
        consoleProps({
          viewerKind: "labeller",
          session: { ...labelSessionFixture(), kind: "practice" },
        }),
      ),
      "data-label-rail-footer",
    );
    expect(footer).toMatch(/data-submit-review="[^>]*>Submit</);
    expect(text(footer)).not.toContain("Publish");
  });

  test("a submitted session is read only", () => {
    const html = render(
      consoleProps({
        viewerKind: "labeller",
        session: { ...labelSessionFixture(), status: "submitted" },
      }),
    );
    const footer = divAt(html, "data-label-rail-footer");
    expect(text(divAt(html, "data-label-rail-header"))).toContain("Read only");
    expect(footer).not.toContain("data-submit-review");
    expect(footer).not.toContain("data-mark-complete");
    expect(footer).not.toContain("data-reopen-session");
    // The rail offers no editors.
    expect(html).not.toContain("data-select-editor");
  });
});

test.describe("viewerKind=admin", () => {
  test("a labelling session: Publish, no Reopen, and the way back to Labels", () => {
    const footer = divAt(
      render(
        consoleProps({
          exit: { href: "/admin/labels", label: "Back to Labels" },
        }),
      ),
      "data-label-rail-footer",
    );
    expect(footer).toMatch(/data-mark-complete="[^>]*>Publish</);
    expect(footer).not.toContain("data-reopen-session");
    expect(footer).toContain('href="/admin/labels"');
    expect(text(footer)).toContain("Finish later");
  });

  test("a submitted session has Reopen and Publish", () => {
    const html = render(
      consoleProps({
        session: { ...labelSessionFixture(), status: "submitted" },
      }),
    );
    const footer = divAt(html, "data-label-rail-footer");
    expect(footer).toContain("data-reopen-session");
    expect(footer).toMatch(/data-mark-complete="[^>]*>Publish</);
    expect(footer).not.toContain("data-submit-review");
  });
});

test.describe("the point the labeller page opens on", () => {
  const mark = (code: LabelMarkCode): LabelMark => {
    const meta = LABEL_MARK_META[code];
    return {
      code,
      tier: meta.tier,
      scope: meta.scope,
      params: {},
    } as LabelMark;
  };

  /**
   * One finished game, four points won by the server on its alternating
   * sides, only the first checked, and no score entered — so nothing between
   * the rows is amber, and the console's own default is point 2.
   */
  function session(): LabelSession {
    const ids = ["q-1", "q-2", "q-3", "q-4"];
    return {
      ...labelSessionFixture(),
      matchScore: null,
      finalScore: null,
      points: ids.map((id, index) =>
        labelPoint(id, index, {
          serveSide: index % 2 === 0 ? "deuce" : "ad",
          winner: "p1",
          ending: "ace",
          endedBy: "p1",
          checkedAt: index === 0 ? "2026-09-28T10:00:00Z" : null,
        }),
      ),
    };
  }
  const marks = (byPoint: Record<string, LabelMarkCode[]>): LabelMarks => ({
    points: Object.fromEntries(
      Object.entries(byPoint).map(([id, codes]) => [id, codes.map(mark)]),
    ),
    shots: {},
    suggestions: [],
    serveSides: {},
  });

  test("nothing open: no stop, so the console keeps its own default", () => {
    expect(firstAmberStop(session(), marks({}))).toBeNull();
    expect(firstAmberStop(session(), null)).toBeNull();
  });

  test("a grey flag is not a stop", () => {
    expect(
      firstAmberStop(
        session(),
        marks({ "q-2": ["winner_to_error_by_bounce"] }),
      ),
    ).toBeNull();
  });

  test("the only amber stop is point 3: the console opens on point 3", () => {
    const s = labellerSession(session());
    const m = marks({ "q-3": ["pick_winner"] });
    const first = firstAmberStop(s, m);
    expect(first).toBe("q-3");
    const html = render(
      consoleProps({
        viewerKind: "labeller",
        session: s,
        marks: m,
        initialExpandedPointId: first,
      }),
    );
    expect(html).toContain('data-shots-for="q-3"');
    expect(html).not.toContain('data-shots-for="q-2"');
    // Without it the console would open on the first point to check.
    const plain = render(
      consoleProps({
        viewerKind: "labeller",
        session: s,
        marks: m,
      }),
    );
    expect(plain).toContain('data-shots-for="q-2"');
  });
});
