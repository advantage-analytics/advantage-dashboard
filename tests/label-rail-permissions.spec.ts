import { expect, test } from "@playwright/test";

import {
  allows,
  USER_REVIEW_ACTIONS,
  VERIFIED_TAG_ACTIONS,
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

  test("a reviewer of an analysed match: the shot's values, forced/unforced, split, delete a shot, combine, let or not a point, game ends, resets", () => {
    expect([...USER_REVIEW_ACTIONS].sort()).toEqual(
      [
        "hitter",
        "stroke",
        "spin",
        "positions",
        "switchPlayers",
        "combinePoints",
        "letOrNotAPoint",
        "deleteShot",
        "errorKind",
        "gameBoundary",
        "resetPoint",
        "resetShot",
        "result",
        "splitPoint",
      ].sort(),
    );
    for (const never of [
      "addShot",
      "deletePoint",
      "insertPoint",
      "movePoint",
      "time",
    ] as RailAction[]) {
      expect(allows({ permissions: USER_REVIEW_ACTIONS }, never)).toBe(false);
    }
  });

  test("a verified match: forced / unforced alone", () => {
    expect([...VERIFIED_TAG_ACTIONS]).toEqual(["errorKind"]);
  });

  test("the room gives a reviewer the whole review preset", () => {
    expect(cleanPermissions(false)).toBe(USER_REVIEW_ACTIONS);
    expect([...cleanPermissions(true)]).toEqual(["errorKind"]);
  });

  test("compare mode has the review preset even on a verified match", () => {
    expect(cleanPermissions(true, true)).toBe(USER_REVIEW_ACTIONS);
  });
});
