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

  test("a reviewer of an analysed match: the call, forced/unforced, split, add, game ends, resets", () => {
    expect([...USER_REVIEW_ACTIONS].sort()).toEqual(
      [
        "addShot",
        "errorKind",
        "gameBoundary",
        "resetPoint",
        "resetShot",
        "result",
        "splitPoint",
      ].sort(),
    );
    for (const never of [
      "deleteShot",
      "deletePoint",
      "insertPoint",
      "combinePoints",
      "movePoint",
      "stroke",
      "spin",
      "hitter",
      "positions",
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

  test("compare mode adds what an analyst re-types, verified or not", () => {
    for (const verified of [false, true]) {
      const compare = cleanPermissions(verified, true);
      for (const action of [
        "hitter",
        "stroke",
        "spin",
        "positions",
        "switchPlayers",
        "splitPoint",
        "result",
      ] as const) {
        expect(compare.has(action)).toBe(true);
      }
      expect(compare.has("deletePoint")).toBe(false);
    }
  });
});
