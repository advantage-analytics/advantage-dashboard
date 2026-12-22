import { expect, test } from "@playwright/test";

import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { pointPlace } from "@/lib/services/labels/point-place";
import { capitalize } from "@/lib/utils";

import { pt } from "./fixtures/film-point";

/**
 * A message about one point names it by what the Check room's list shows
 * (set, game, score), never by a point number the list does not print.
 */

const rows = toLabelPoints(
  ["1", "1", "2", "1"].map((w, i) =>
    pt({
      id: `p${i + 1}`,
      pointNumber: i + 1,
      videoTime: (i + 1) * 10,
      setNumber: 2,
      gameNumber: 9,
      serverIsPlayer1: true,
      wonByPlayer1: w === "1",
      resultType: "Ace",
      shots: [],
    }),
  ),
);

test("a point is named by its score, set and game", () => {
  expect(pointPlace(rows, true, null, "p1")).toBe(
    "the point at 0–0 in Set 2, Game 1",
  );
  expect(pointPlace(rows, true, null, "p4")).toBe(
    "the point at 30–15 in Set 2, Game 1",
  );
  expect(capitalize(pointPlace(rows, true, null, "p4"))).toBe(
    "The point at 30–15 in Set 2, Game 1",
  );
});

test("never a point number, and a plain fallback where there is no game", () => {
  for (const row of rows) {
    expect(pointPlace(rows, true, null, row.id)).not.toMatch(/[Pp]oint \d/);
  }
  expect(pointPlace(rows, true, null, "nobody")).toBe("a point");
  const loose = rows.map((p) =>
    p.id === "p2" ? { ...p, setNumber: null, gameNumber: null } : p,
  );
  expect(pointPlace(loose, true, null, "p2")).toBe("a point");
});
