import { expect, test } from "@playwright/test";

import {
  findOpponent,
  opponentMatchesCut,
  opponentProfileHref,
  opponentProfileId,
  opponentProfileMatchesHref,
} from "@/lib/data/opponent-profile";

/** Which opponent an address names, and the Matches list's cut to them. */

const row = (over: Record<string, unknown> = {}) => ({
  key: "name:jake sterling",
  name: "Jake Sterling",
  scoutingOnly: false,
  scoutedPlayerId: null as string | null,
  matchIds: ["m1"],
  scoutingMatchIds: [] as string[],
  ...over,
});

const SCOUTED = "20e1385b-73f4-4029-bc2d-4b0442787c41";

test("an address is stable, opaque, and holds no name", () => {
  const id = opponentProfileId(row());
  expect(id).toBe(opponentProfileId(row({ name: "JAKE STERLING" })));
  expect(id).toMatch(/^o-[a-z0-9]+$/);
  expect(id).not.toContain("sterling");
  expect(opponentProfileId(row({ key: "name:jake sterlin" }))).not.toBe(id);
  expect(opponentProfileHref(row())).toBe(`/dashboard/opponents/${id}`);
});

test("no two of many keys share an address", () => {
  const ids = new Set(
    Array.from({ length: 5000 }, (_, i) =>
      opponentProfileId(row({ key: `name:player ${i}` })),
    ),
  );
  expect(ids.size).toBe(5000);
});

test("a player only on film keeps the recorded id; one also met does not take it", () => {
  expect(
    opponentProfileId(row({ scoutingOnly: true, scoutedPlayerId: SCOUTED })),
  ).toBe(SCOUTED);
  // Saved by name only: no recorded row, so a key like anyone else's.
  expect(opponentProfileId(row({ scoutingOnly: true }))).toMatch(/^o-/);
  // Met: a coach's link has to open for a player, who reads no film id.
  expect(opponentProfileId(row({ scoutedPlayerId: SCOUTED }))).toMatch(/^o-/);
});

test("an address finds its opponent, a recorded id even after they were met", () => {
  const met = row({ scoutedPlayerId: SCOUTED });
  const other = row({ key: "name:someone else" });
  expect(findOpponent([other, met], opponentProfileId(met))).toBe(met);
  expect(findOpponent([other, met], SCOUTED)).toBe(met);
  expect(findOpponent([other, met], SCOUTED.toUpperCase())).toBe(met);
  expect(findOpponent([other, met], "o-nobody")).toBeNull();
});

test("the Matches cut is the profile's own matches, meetings and film", () => {
  const met = row({ matchIds: ["m1", "m2"], scoutingMatchIds: ["f1"] });
  const id = opponentProfileId(met);
  expect(opponentProfileMatchesHref(id)).toBe(
    `/dashboard/matches?versus=${id}`,
  );
  expect(opponentMatchesCut([met], id)).toEqual({
    profileId: id,
    name: "Jake Sterling",
    matchIds: ["m1", "m2", "f1"],
  });
  expect(opponentMatchesCut([met], "o-nobody")).toBeNull();
});
