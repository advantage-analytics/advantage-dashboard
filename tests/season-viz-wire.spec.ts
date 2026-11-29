import { expect, test } from "@playwright/test";

import { decodeSeason, encodeSeason } from "@/lib/data/season-viz-wire";
import {
  buildSeasonCards,
  buildSeasonLightbox,
  canonicalSeasonState,
  parseSeasonVizState,
  urlNamesState,
  type SeasonVizMatch,
} from "@/lib/data/player-season-viz";
import { DEFAULT_BANDS } from "@/lib/data/viz-bands";
import { MATCH } from "./fixtures/approach-points";
import { RALLY_POINTS } from "./fixtures/viz-rally-points";
import { ASYMMETRIC_SERVES } from "./fixtures/viz-serve-points";

/**
 * The season's points as they travel to the browser: what is folded from the
 * decoded season there is what the server folds from the original. Only the
 * ids differ (they are renamed), so they are blanked on both sides.
 */

const BANDS = { bands: DEFAULT_BANDS, unit: "ft" as const };
const NAMES = { you: "Avery Kim", opponent: "Opponents" };

const SEASON: SeasonVizMatch[] = [
  {
    matchId: "m-1",
    points: [...ASYMMETRIC_SERVES, ...RALLY_POINTS],
    isPlayer1: true,
    isDerived: false,
    errorSplitJudged: true,
    date: "2026-11-03",
    opponent: "Jordan Lee",
    opponentHand: "left",
    won: true,
    score: "6–3, 6–4",
    courtType: "Clay Court",
  },
  {
    matchId: "m-2",
    points: MATCH.map((p, i) => ({
      ...p,
      pointNumber: i + 1,
      // Digits a rounding would lose, and a shotless point.
      ...(i === 0 ? { shots: undefined } : {}),
      ...(i === 1
        ? {
            shots: p.shots?.map((s) => ({
              ...s,
              contactY: 0.484999999999999,
              landingX: null,
            })),
          }
        : {}),
    })),
    isPlayer1: false,
    isDerived: true,
    errorSplitJudged: false,
    date: null,
  },
];

const URLS = [
  "cut=serve",
  "cut=serve&player=opponent",
  "cut=returnPlacement",
  "cut=rallyPlacement&vball=second",
  "cut=rallyPosition",
  "cut=errors",
  "cut=approaches",
  "cut=serve&vm=m-1",
  "cut=serve&chart=zones&vopp=left",
];

/** Everything but the ids: marks keep their order, so the order is compared. */
const blank = (value: unknown) =>
  JSON.parse(
    JSON.stringify(value, (key, v) =>
      key === "id" || key === "pointId" || key === "shotId" ? "id" : v,
    ),
  );

test("a decoded season folds to the same cards and opened courts", () => {
  const decoded = decodeSeason(encodeSeason(SEASON));
  for (const side of ["you", "opponent"] as const)
    expect(blank(buildSeasonCards(decoded, side, BANDS))).toEqual(
      blank(buildSeasonCards(SEASON, side, BANDS)),
    );
  for (const url of URLS) {
    const state = parseSeasonVizState(
      Object.fromEntries(new URLSearchParams(url)),
      false,
    );
    const got = buildSeasonLightbox(decoded, state, BANDS, NAMES);
    expect(got, url).not.toBeNull();
    expect(blank(got), url).toEqual(
      blank(buildSeasonLightbox(SEASON, state, BANDS, NAMES)),
    );
  }
});

test("nothing is rounded, and only what the fold does not read is left out", () => {
  const decoded = decodeSeason(encodeSeason(SEASON));
  expect(decoded.map((m) => m.matchId)).toEqual(["m-1", "m-2"]);
  decoded.forEach((match, m) =>
    match.points.forEach((point, p) => {
      const was = SEASON[m].points[p];
      const { id, description, saved, savedBy, shots, ...rest } = point;
      expect(id).toBe(`${m}.${p}`);
      expect([description, saved, savedBy]).toEqual(["", false, []]);
      const { shots: wasShots, ...original } = JSON.parse(
        JSON.stringify(was),
      ) as typeof was;
      expect(original).toMatchObject(rest);
      expect(shots?.map(({ id: shotId, ...s }) => [typeof shotId, s])).toEqual(
        wasShots?.map(({ id: shotId, ...s }) => [typeof shotId, s]),
      );
    }),
  );
  const text = encodeSeason(SEASON);
  for (const word of [ASYMMETRIC_SERVES[0].id, "savedBy", "description"])
    expect(text).not.toContain(`"${word}"`);
});

test("ids stay unique across the season", () => {
  const ids = decodeSeason(encodeSeason(SEASON)).flatMap((m) =>
    m.points.flatMap((p) => [p.id, ...(p.shots ?? []).map((s) => s.id)]),
  );
  expect(new Set(ids).size).toBe(ids.length);
});

test("the URL names a state only once it is the one that state asked for", () => {
  const read = (url: string) =>
    parseSeasonVizState(Object.fromEntries(new URLSearchParams(url)), true);
  const wall = read("tab=visualizations");
  const open = read("cut=serve&zone=t");
  // The card's round trip is still on its way: the URL is the wall's.
  expect(urlNamesState("?tab=visualizations", open, true)).toBe(false);
  expect(
    urlNamesState("?tab=visualizations&cut=serve&zone=t", open, true),
  ).toBe(true);
  expect(urlNamesState("?tab=visualizations&cut=serve", open, true)).toBe(
    false,
  );
  // The page's own parameters are not the store's.
  expect(urlNamesState("?tab=visualizations&sres=won", wall, true)).toBe(true);
  // A checklist in click order is the same state.
  const errors = read("cut=errors&verr=double,forced");
  expect(
    urlNamesState(
      "?cut=errors&verr=double,forced",
      { ...errors, filters: { ...errors.filters } },
      true,
    ),
  ).toBe(true);
  expect(canonicalSeasonState(open, true)).toEqual(open);
});
