import { expect, test } from "@playwright/test";
import {
  EndingFollows,
  pointEndingPatch,
  shotEndingPatch,
  withReconciledEndings,
} from "../src/components/admin/labels/ending-follow";
import { deriveEnding } from "../src/lib/services/labels/ending-derived";
import type { LabelPoint, LabelShot } from "../src/lib/services/labels/session";
import { fixtureGame } from "../src/app/design/admin-cleaning/fixture";

/** A made-up rally whose last ball missed, its ending as the rows say. */
function missedRally(): LabelPoint {
  const point = fixtureGame().find((p) => p.shots.length > 3)!;
  return called({ ...point, status: "unchanged" }, "out", true);
}

/** `point` with its last ball called, and with `settle` the ending too. */
function called(
  point: LabelPoint,
  result: LabelShot["result"],
  settle = false,
): LabelPoint {
  const shots = point.shots.map((shot, i) =>
    i === point.shots.length - 1 ? { ...shot, result } : shot,
  );
  const next = { ...point, shots };
  const now = settle ? deriveEnding(next, true)! : null;
  return now
    ? {
        ...next,
        ending: now.ending,
        endedBy: now.endedBy,
        winner: now.winner ?? next.winner,
      }
    : next;
}

const agrees = (point: LabelPoint) => {
  const now = deriveEnding(point, true)!;
  expect([point.ending, point.endedBy, point.winner]).toEqual([
    now.ending,
    now.endedBy,
    now.winner,
  ]);
};
const answer = ({ ending, endedBy, winner, status }: LabelPoint) => ({
  ending,
  endedBy,
  winner,
  status,
});

test.describe("a point's ending while its edits save", () => {
  test("a call pressed twice: the first answer never undoes the second", () => {
    const follows = new EndingFollows();
    const out = missedRally();
    const inCall = called(out, "in");
    const first = follows.begin(out, shotEndingPatch(out, inCall, true));
    let rows = first.apply([inCall]);
    agrees(rows[0]);
    const inRow = rows[0];

    const netCall = called(inRow, "net");
    const second = follows.begin(inRow, shotEndingPatch(inRow, netCall, true));
    rows = second.apply([netCall]);
    agrees(rows[0]);
    const netRow = rows[0];

    // "In" is answered while "net" is still out: nothing on screen moves.
    const one = first.land(answer(inRow));
    expect(one.last).toBe(false);
    rows = one.draw(rows);
    expect(rows[0]).toEqual(netRow);

    const two = second.land(answer(netRow));
    expect(two.last).toBe(true);
    rows = two.draw(rows);
    agrees(rows[0]);
  });

  test("the last answer refused: the row takes what the server holds", () => {
    const follows = new EndingFollows();
    const out = missedRally();
    const inCall = called(out, "in");
    const first = follows.begin(out, shotEndingPatch(out, inCall, true));
    const inRow = first.apply([inCall])[0];
    const netCall = called(inRow, "net");
    const second = follows.begin(inRow, shotEndingPatch(inRow, netCall, true));
    let rows = second.apply([netCall]);
    rows = first.land(answer(inRow)).draw(rows);
    rows = second.land().draw(rows);
    expect(answer(rows[0])).toEqual(answer(inRow));
  });

  test("a point deleted while the edit saves stays deleted", () => {
    const follows = new EndingFollows();
    const out = missedRally();
    const inCall = called(out, "in");
    const edit = follows.begin(out, shotEndingPatch(out, inCall, true));
    const row = edit.apply([inCall])[0];
    const gone: LabelPoint = { ...row, status: "deleted" };
    expect(edit.land(answer(row)).draw([gone])[0]).toEqual(gone);
  });

  test("an edit that moves no ending leaves the row alone", () => {
    const follows = new EndingFollows();
    const out = missedRally();
    const edit = follows.begin(out, shotEndingPatch(out, out, true));
    const rows = edit.apply([out]);
    expect(edit.land().draw(rows)[0]).toEqual(out);
  });

  test("a winner picked alone keeps the pick; one with an ending is as written", () => {
    const out = missedRally();
    const other = out.winner === "p1" ? "p2" : "p1";
    expect(
      pointEndingPatch(out, { winner: other }, true) ?? {},
    ).not.toHaveProperty("winner");
    expect(
      pointEndingPatch(out, { winner: other, ending: "winner" }, true),
    ).toBeNull();
  });

  test("a combine or split has its ending at once, and keeps its status", () => {
    const out = missedRally();
    const stale: LabelPoint = {
      ...called(out, "in"),
      status: "edited",
    };
    const [row] = withReconciledEndings([stale], [stale.id], true);
    agrees(row);
    expect(row.status).toBe("edited");
    expect(withReconciledEndings([stale], [], true)[0]).toBe(stale);
  });
});
