import { expect, test } from "@playwright/test";

import {
  allows,
  USER_REVIEW_ACTIONS,
  type RailAction,
} from "@/components/admin/labels/label-row-parts";
import { cleanPermissions } from "@/components/dashboard/matches/match-detail/film/clean/clean-rail";

const EVERY_ACTION: RailAction[] = [
  "time",
  "hitter",
  "stroke",
  "spin",
  "positions",
  "result",
  "errorKind",
  "addShot",
  "splitPoint",
  "resetShot",
  "deleteShot",
  "insertPoint",
  "combinePoints",
  "movePoint",
  "deletePoint",
  "letOrNotAPoint",
  "switchPlayers",
  "resetPoint",
  "gameBoundary",
  "tiebreakFold",
];

test.describe("rail permissions", () => {
  test("the label console passes none, and so may do everything", () => {
    for (const action of EVERY_ACTION) {
      expect(allows({}, action)).toBe(true);
    }
  });

  test("a reviewer of an analysed match: the shot's values, split, add or delete a shot, combine, let or not a point, game ends, resets", () => {
    expect([...USER_REVIEW_ACTIONS].sort()).toEqual(
      [
        "hitter",
        "stroke",
        "spin",
        "positions",
        "switchPlayers",
        "combinePoints",
        "letOrNotAPoint",
        "addShot",
        "deleteShot",
        "gameBoundary",
        "resetPoint",
        "resetShot",
        "result",
        "splitPoint",
      ].sort(),
    );
    for (const never of [
      // Its own step, once the match is clean.
      "errorKind",
      "deletePoint",
      "insertPoint",
      "movePoint",
      "time",
    ] as RailAction[]) {
      expect(allows({ permissions: USER_REVIEW_ACTIONS }, never)).toBe(false);
    }
  });

  test("the room gives a reviewer the whole review preset, and nothing on a verified match", () => {
    expect(cleanPermissions(false)).toBe(USER_REVIEW_ACTIONS);
    expect([...cleanPermissions(true)]).toEqual([]);
  });

  test("compare mode has the review preset even on a verified match", () => {
    expect(cleanPermissions(true, true)).toBe(USER_REVIEW_ACTIONS);
  });
});
