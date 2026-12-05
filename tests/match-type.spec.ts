import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";

/**
 * The Match type list and the row tests (`lib/matches/match-type.ts`).
 * `match_type` still carries the discipline from older writers, so only
 * "Practice" may read as practice. `scouting` is read only when it is true,
 * and a match counts toward a record when it is neither.
 */

const loader = createLoader();
type Row = {
  match_type: string | null | undefined;
  scouting?: boolean | null;
};

const {
  MATCH_TYPE_OPTIONS,
  isPracticeMatch,
  isScoutingMatch,
  countsTowardRecord,
} = loader.load("src/lib/matches/match-type.ts") as {
  MATCH_TYPE_OPTIONS: readonly { value: string; label: string }[];
  isPracticeMatch: (value: string | null | undefined) => boolean;
  isScoutingMatch: (row: Row) => boolean;
  countsTowardRecord: (row: Row) => boolean;
};

test("the options are Tournament, Dual Match, Practice, in that order", () => {
  expect(MATCH_TYPE_OPTIONS.map((o) => o.value)).toEqual([
    "Tournament",
    "Dual Match",
    "Practice",
  ]);
  expect(MATCH_TYPE_OPTIONS.map((o) => o.label)).toEqual([
    "Tournament",
    "Dual Match",
    "Practice",
  ]);
});

test("isPracticeMatch is true for Practice in any case or padding", () => {
  for (const v of ["Practice", " practice ", "PRACTICE"]) {
    expect(isPracticeMatch(v)).toBe(true);
  }
});

test("isPracticeMatch is false for everything else", () => {
  for (const v of [
    null,
    undefined,
    "",
    "Singles",
    "Doubles",
    "Dual",
    "Dual Match",
    "Tournament",
  ]) {
    expect(isPracticeMatch(v)).toBe(false);
  }
});

test("isScoutingMatch is true only when scouting is true", () => {
  expect(isScoutingMatch({ match_type: null, scouting: true })).toBe(true);
  expect(isScoutingMatch({ match_type: "Practice", scouting: true })).toBe(
    true,
  );
  expect(isScoutingMatch({ match_type: "Singles", scouting: false })).toBe(
    false,
  );
  expect(isScoutingMatch({ match_type: "Singles", scouting: null })).toBe(
    false,
  );
  expect(isScoutingMatch({ match_type: "Singles" })).toBe(false);
});

test("isScoutingMatch ignores match_type", () => {
  for (const match_type of ["Practice", "Tournament", "Dual Match", null]) {
    expect(isScoutingMatch({ match_type, scouting: false })).toBe(false);
  }
});

test("countsTowardRecord is false for a practice row", () => {
  expect(countsTowardRecord({ match_type: "Practice", scouting: false })).toBe(
    false,
  );
  expect(countsTowardRecord({ match_type: " practice " })).toBe(false);
});

test("countsTowardRecord is false for a scouting row", () => {
  expect(countsTowardRecord({ match_type: "Tournament", scouting: true })).toBe(
    false,
  );
  expect(countsTowardRecord({ match_type: null, scouting: true })).toBe(false);
});

test("countsTowardRecord is false for a row that is both practice and scouting", () => {
  expect(countsTowardRecord({ match_type: "Practice", scouting: true })).toBe(
    false,
  );
});

test("countsTowardRecord is true for every other row", () => {
  for (const match_type of [
    null,
    undefined,
    "",
    "Singles",
    "Doubles",
    "Dual Match",
    "Tournament",
  ]) {
    expect(countsTowardRecord({ match_type, scouting: false })).toBe(true);
    expect(countsTowardRecord({ match_type, scouting: null })).toBe(true);
  }
});

test("a row whose scouting is undefined reads as not scouting", () => {
  const row: Row = { match_type: "Tournament", scouting: undefined };
  expect(isScoutingMatch(row)).toBe(false);
  expect(countsTowardRecord(row)).toBe(true);
  // A select that left the column out entirely reads the same way.
  expect(countsTowardRecord({ match_type: "Tournament" })).toBe(true);
  expect(countsTowardRecord({ match_type: "Practice" })).toBe(false);
});
