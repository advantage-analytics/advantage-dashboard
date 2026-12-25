import { expect, test } from "@playwright/test";

import {
  toLabelPoints,
  toMatchPoints,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { gameGuide } from "@/components/dashboard/matches/match-detail/film/clean/clean-games";
import {
  cantSeeGameRows,
  cantSeePointRows,
  isUnseen,
  isUnseenGame,
  seeRows,
  winGameRows,
  winPointRows,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-unseen";
import { roomMarks } from "@/components/dashboard/matches/match-detail/film/clean/clean-flags";
import { buildAppliedRows, pointInsertRow } from "@/lib/services/labels/apply";
import { planCleanSave } from "@/lib/services/labels/clean-save";
import {
  applyPointCombine,
  planPointCombine,
} from "@/lib/services/labels/point-combine";
import { gameKey, labelScores } from "@/lib/services/labels/score";
import type { LabelPoint } from "@/lib/services/labels/session";
import { GAME_RIGHT_KEY } from "@/lib/services/labels/suggestions";

import { UNSEEN_POINTS } from "./fixtures/clean-unseen-points";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

const AT = "2026-12-23T00:00:00.000Z";
const ok = (r: LabelPoint[] | { error: string }): LabelPoint[] => {
  if ("error" in r) throw new Error(r.error);
  return r;
};
const seeded = () => toLabelPoints(UNSEEN_POINTS);
const inGame = (rows: LabelPoint[], n: number) =>
  rows.filter((p) => p.gameNumber === n);
const winners = (rows: LabelPoint[]) =>
  labelScores(rows, true, null).games.map((g) => g.winner);
const keyOf = (rows: LabelPoint[], n: number) => gameKey(inGame(rows, n)[0]);

test("a point nobody can see keeps its winner, loses its shots and is checked", () => {
  const before = seeded();
  const rows = ok(cantSeePointRows(before, "g1p2", AT));
  const point = rows[1];
  expect(point).toMatchObject({ winner: "p1", ending: null, checkedAt: AT });
  expect(point.shots.every((s) => s.status === "deleted")).toBe(true);
  expect(isUnseen(point)).toBe(true);
  // The count is what it was, and the film's row says it can't be seen.
  expect(winners(rows)).toEqual(["p1", "p2"]);
  expect(toMatchPoints(rows, before, UNSEEN_POINTS)[1]).toMatchObject({
    offVideo: true,
    wonByPlayer1: true,
    videoTime: 1040,
  });
  // Said again, it is as it was read.
  const back = seeRows(rows, ["g1p2"], before);
  expect(back[1]).toEqual({ ...before[1], checkedAt: null });
});

test("seen again after a combine, it keeps the strokes it took in", () => {
  const before = seeded();
  const plan = planPointCombine(before, "g1p2", "below");
  if ("error" in plan) throw new Error(plan.error);
  const joined = applyPointCombine(before, plan.write);
  const live = (p: LabelPoint) =>
    p.shots.filter((s) => s.status !== "deleted").map((s) => s.id);
  const back = seeRows(
    ok(cantSeePointRows(joined, "g1p2", AT)),
    ["g1p2"],
    before,
  );
  expect(live(back[1])).toEqual(expect.arrayContaining(live(joined[1])));
  expect(back[1].shots.map((s) => s.id)).toEqual(
    joined[1].shots.map((s) => s.id),
  );
  expect(live(back[1]).length).toBeGreaterThan(live(before[1]).length);
});

test("a point whose last stroke was just deleted is not one that can't be seen", () => {
  const before = seeded();
  const marked = ok(cantSeePointRows(before, "g1p2", AT));
  const editing = marked.map((p) =>
    p.id === "g1p2" ? { ...p, checkedAt: null } : p,
  );
  expect(isUnseen(editing[1])).toBe(false);
  expect(toMatchPoints(editing, before, UNSEEN_POINTS)[1].offVideo).toBe(false);
});

test("a game nobody can see is all of its points, and asks nothing more", () => {
  const before = seeded();
  const rows = cantSeeGameRows(before, keyOf(before, 1), AT);
  expect(isUnseenGame(inGame(rows, 1))).toBe(true);
  expect(isUnseenGame(inGame(rows, 2))).toBe(false);
  expect(rows[0].dismissed).toContain(GAME_RIGHT_KEY);
  expect(winners(rows)).toEqual(["p1", "p2"]);
});

test("who won a point: its last shot is called to agree", () => {
  const before = seeded();
  const rows = ok(winPointRows(before, "g1p4", "p2"));
  expect(rows[3]).toMatchObject({ winner: "p2", ending: "error" });
  expect(rows[3].shots[2].result).toBe("out");
  const back = ok(winPointRows(rows, "g1p4", "p1"));
  expect(back[3]).toMatchObject({ winner: "p1", ending: "winner" });
  // A point that can't be seen takes the winner alone.
  const unseen = ok(cantSeePointRows(before, "g1p4", AT));
  const taken = ok(winPointRows(unseen, "g1p4", "p2"));
  expect(taken[3].winner).toBe("p2");
  expect(isUnseen(taken[3])).toBe(true);
});

test("who won an estimated point: naming the player already shown settles it", () => {
  const source = UNSEEN_POINTS.map((p) =>
    p.id === "g1p4" ? { ...p, winnerGuessed: true } : p,
  );
  const before = toLabelPoints(source);
  const guessed = (rows: LabelPoint[]) =>
    toMatchPoints(rows, before, source)[3].winnerGuessed;
  expect(guessed(before)).toBe(true);
  const rows = ok(winPointRows(before, "g1p4", "p1"));
  expect(guessed(rows)).toBe(false);
  // Nothing else of the point moves, and saying it twice does nothing.
  const { shots, ...point } = rows[3];
  const { shots: was, ...pointBefore } = before[3];
  expect(point).toEqual(pointBefore);
  expect(shots.map((s) => ({ ...s, resultCalled: false }))).toEqual(was);
  expect(winPointRows(rows, "g1p4", "p1")).toBe(rows);
});

test("who won a point of first serve alone: an answer, not a guess", () => {
  const before = seeded().map((p) =>
    p.id === "g1p1" ? { ...p, shots: p.shots.slice(0, 1) } : p,
  );
  expect(winPointRows(before, "g1p1", "p2")).toHaveProperty("error");
});

test("who won a game: its last point's, one added only where it was not seen", () => {
  const before = seeded();
  const key = keyOf(before, 1);
  // It is theirs already: only the question goes.
  const same = ok(winGameRows(before, key, "p1", "new", AT));
  expect(same).toHaveLength(8);
  expect(same[0].dismissed).toContain(GAME_RIGHT_KEY);
  // The other player: no point anybody saw changes hands.
  const other = ok(winGameRows(before, key, "p2", "new", AT));
  expect(inGame(other, 1).map((p) => p.winner)).toEqual([
    "p1",
    "p1",
    "p1",
    "p1",
    "p2",
  ]);
  expect(winners(other)).toEqual(["p2", "p2"]);
  // And back again leaves nothing behind.
  const back = ok(winGameRows(other, key, "p1", "new2", AT));
  expect(back.map((p) => p.id)).toEqual(before.map((p) => p.id));
  expect(back.map((p) => p.pointIndex)).toEqual(
    before.map((p) => p.pointIndex),
  );
  expect(winners(back)).toEqual(["p1", "p2"]);
});

test("who won a game nobody can see: its last point goes to them", () => {
  const before = seeded();
  const key = keyOf(before, 1);
  const unseen = cantSeeGameRows(before, key, AT);
  const rows = ok(winGameRows(unseen, key, "p2", "new", AT));
  expect(rows).toHaveLength(8);
  expect(winners(rows)).toEqual(["p2", "p2"]);
});

test("a game cut short is flagged until it is said who won it", () => {
  const before = seeded().filter((p) => p.id !== "g1p4");
  const asks = (rows: LabelPoint[]) =>
    gameGuide(
      {
        rows,
        marks: roomMarks(rows),
        scores: labelScores(rows, true, null),
        adScoring: true,
        startScore: null,
      } as unknown as Parameters<typeof gameGuide>[0],
      null,
      null,
    ).issues.filter((i) => i.firstPointId === "g1p1").length;
  expect(asks(before)).toBeGreaterThan(0);
  const rows = ok(winGameRows(before, keyOf(before, 1), "p1", "new", AT));
  expect(asks(rows)).toBe(0);
});

test("saved: the point keeps its place on the film, and the game its answer", () => {
  const before = seeded();
  const built = buildAppliedRows({
    points: before,
    adScoring: true,
    bestOf: 3,
  });
  const published = {
    points: built.points.map((p) => ({
      id: p.labelPointId,
      ...pointInsertRow("m1", p),
      flags: [] as string[],
    })),
    shots: built.points.flatMap((p) =>
      p.shots.map((s, i) => ({
        id: p.shotIds[i],
        point_id: p.labelPointId,
        ...s,
      })),
    ),
  };
  const save = (after: LabelPoint[]) =>
    planCleanSave({
      matchId: "m1",
      published,
      before,
      after,
      adScoring: true,
      bestOf: 3,
      start: null,
      newId: () => "new",
    });
  const plan = save(cantSeeGameRows(before, keyOf(before, 1), AT));
  expect(plan.problems).toEqual([]);
  const first = plan.updatePoints.find((p) => p.id === "g1p1")!.patch;
  expect(first.flags).toEqual(
    expect.arrayContaining(["self_cleaned", "off_video", "game_settled"]),
  );
  expect(first).toMatchObject({ result_type: null, rally_length: null });
  expect(first).not.toHaveProperty("video_time");
  expect(first).not.toHaveProperty("duration");
  expect(plan.updatePoints.map((p) => p.id).sort()).toEqual([
    "g1p1",
    "g1p2",
    "g1p3",
    "g1p4",
  ]);

  // Opened again: the row still can't be seen, and nothing is asked.
  const reopened = toLabelPoints(
    UNSEEN_POINTS.map((p) =>
      p.gameNumber === 1
        ? {
            ...p,
            shots: [],
            resultType: "",
            cleaned: true,
            offVideo: true,
            ...(p.id === "g1p1" ? { gameSettled: true } : {}),
          }
        : p,
    ),
  );
  expect(isUnseenGame(inGame(reopened, 1))).toBe(true);
  expect(reopened[0].dismissed).toContain(GAME_RIGHT_KEY);
  expect(reopened[0].checkedAt).not.toBeNull();

  // Said right while the point after it goes: the answer is kept.
  const right = save(
    ok(winGameRows(before, keyOf(before, 1), "p1", "new", AT)).map((p) =>
      p.id === "g2p2" ? { ...p, ending: "not_a_point" as const } : p,
    ),
  );
  expect(right.deletePoints).toEqual(["g2p2"]);
  expect(right.updatePoints.find((p) => p.id === "g1p1")!.patch.flags).toEqual(
    expect.arrayContaining(["self_edited", "game_settled"]),
  );

  // A point added for the winner is saved as one that can't be seen.
  const added = save(
    ok(winGameRows(before, keyOf(before, 1), "p2", "extra", AT)),
  );
  expect(added.problems).toEqual([]);
  expect(added.insertPoints).toHaveLength(1);
  expect(added.insertPoints[0]).toMatchObject({ won_by_player1: false });
});

test.describe("on screen", () => {
  let origin = "";
  let close = async () => {};
  test.beforeAll(async () => {
    ({ origin, close } = await startStyledHarness(
      "tests/fixtures/clean-unseen-harness.tsx",
    ));
  });
  test.afterAll(() => close());

  test("Undo goes back to the point it changes, and Redo to it again", async ({
    page,
  }) => {
    await page.goto(origin);
    await expect(page.locator("[data-point-id]")).toHaveCount(8);
    const at = () => page.locator("html").getAttribute("data-open-point");
    await expect.poll(at).toBe("g1p1");
    await page.keyboard.press("Meta+Enter");
    await expect.poll(at).toBe("g1p2");
    await page.keyboard.press("Meta+Enter");
    await expect.poll(at).toBe("g1p3");
    await page.keyboard.press("Meta+z");
    await expect.poll(at).toBe("g1p2");
    await page.keyboard.press("Meta+z");
    await expect.poll(at).toBe("g1p1");
    await page.keyboard.press("Meta+Shift+z");
    await expect.poll(at).toBe("g1p1");
    await page.keyboard.press("Meta+Shift+z");
    await expect.poll(at).toBe("g1p2");
  });

  test("Undo and Redo go back to the shot edited, from the point after it", async ({
    page,
  }) => {
    await page.goto(origin);
    const html = page.locator("html");
    const shot = () => html.getAttribute("data-open-shot");
    // Up from no shot is the last one; again, the one before it.
    await page.keyboard.press("ArrowUp");
    await page.keyboard.press("ArrowUp");
    await expect.poll(shot).toBe("g1p1s2");
    await page.keyboard.press("b");
    await page.keyboard.press("v");
    await page.keyboard.press("Meta+Enter");
    await expect(html).toHaveAttribute("data-open-point", "g1p2");
    await expect.poll(shot).toBe("");
    // The tick is an edit of the point; the one before it, of the shot.
    await page.keyboard.press("Meta+z");
    await expect(html).toHaveAttribute("data-open-point", "g1p1");
    await expect.poll(shot).toBe("");
    await page.keyboard.press("Meta+z");
    await expect.poll(shot).toBe("g1p1s2");
    await page.keyboard.press("ArrowUp");
    await expect.poll(shot).toBe("g1p1s1");
    await page.keyboard.press("Meta+Shift+z");
    await expect.poll(shot).toBe("g1p1s2");
  });

  test("both menus have a glyph on every row; a game folds to one row and back", async ({
    page,
  }) => {
    const shots = process.env.UNSEEN_SHOTS;
    const snap = async (name: string) => {
      if (!shots) return;
      await page.waitForTimeout(350);
      await page.screenshot({ path: `${shots}/${name}.png` });
    };
    await page.setViewportSize({ width: 640, height: 780 });
    await page.goto(origin);
    const rows = page.locator("[data-point-id]");
    await expect(rows).toHaveCount(8);
    await snap("1-rest");

    const menu = page.locator('[role="menu"]');
    const everyRowHasAGlyph = async () => {
      const items = menu.locator("button:has(> span)");
      for (const item of await items.all()) {
        expect(await item.locator("svg").count()).toBeGreaterThan(0);
      }
    };
    await page.getByRole("button", { name: "Set 1 · Game 1 actions" }).click();
    await expect(menu).toContainText("Can’t see this game");
    await expect(menu).toContainText("Johnson won this game");
    await expect(menu).toContainText("Switch server to Sharipov");
    await expect(
      menu.getByRole("menuitemradio", { name: "Johnson won this game" }),
    ).toHaveAttribute("aria-checked", "true");
    await everyRowHasAGlyph();
    await snap("2-game-menu");

    await menu.getByText("Can’t see this game").click();
    await expect(rows).toHaveCount(5);
    await expect(rows.first()).toContainText("Can’t see");
    await expect(rows.first()).toContainText("Johnson won · 4 points left out");
    await snap("3-game-folded");

    await page.getByRole("button", { name: "Set 1 · Game 1 actions" }).click();
    await menu.getByText("Can’t see this game").click();
    await expect(rows).toHaveCount(8);
    await expect(menu).toHaveCount(0);

    const second = page.locator('[data-point-id="g1p2"]');
    await second.hover();
    await second.locator("[data-point-menu]").click();
    await expect(menu).toContainText("Can’t see this point");
    await expect(menu).not.toContainText("this game");
    await everyRowHasAGlyph();
    await snap("4-point-menu");
    await menu.getByText("Can’t see this point").click();
    await expect(second).toContainText("Can’t see");
    await expect(second).toContainText("Johnson won");
    await snap("5-point-unseen");
  });
});
