import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import {
  sourceKeysOf,
  stillStands,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-store";
import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";

import { pt } from "./fixtures/film-point";

/**
 * A save writes the difference between the match's points and the rows as
 * checked. A screen opened before someone else's save must be refused, or
 * the older values it holds go back over theirs.
 */

const shot: MatchShot = {
  id: "s1",
  shotNumber: 1,
  isPlayer1: true,
  shotType: "First Serve",
  spinType: "Topspin",
  zone: null,
  result: "In",
  videoTime: 10,
  bounceVideoTime: null,
  contactX: 1,
  contactY: 0.5,
  landingX: -2,
  landingY: 17,
};
const base = pt({
  id: "p1",
  videoTime: 10,
  resultType: "Forehand Winner",
  pointScore: "15-0",
  pointScoreRaw: "15-0",
  shots: [shot, { ...shot, id: "s2", shotNumber: 2, shotType: "Backhand" }],
});
const exact = (p: MatchPoint, ad = true) => sourceKeysOf([p], ad).exact;
const withShot = (patch: Partial<MatchShot>): MatchPoint => ({
  ...base,
  shots: [{ ...shot, ...patch }, ...base.shots!.slice(1)],
});

test("another save's landing, stroke, server or scoring makes a stale screen's save refused", () => {
  const seen = exact(base);
  expect(exact(withShot({ landingX: 3.1 }))).not.toBe(seen);
  expect(exact(withShot({ shotType: "Second Serve" }))).not.toBe(seen);
  expect(exact({ ...base, serverIsPlayer1: !base.serverIsPlayer1 })).not.toBe(
    seen,
  );
  expect(exact(base, false)).not.toBe(seen);
  // The older key saw none of the first three.
  const old = sourceKeysOf([base], true).points;
  expect(sourceKeysOf([withShot({ landingX: 3.1 })], true).points).toBe(old);
});

test("every field a checked row is made from is in the key", () => {
  // Read off `toLabelPoints` itself, so a field it starts to read has to be
  // added to the key too.
  const pointReads = new Set<string>();
  const shotReads = new Set<string>();
  const watched = <T extends object>(of: T, reads: Set<string>): T =>
    new Proxy(of, {
      get(target, name, self) {
        if (typeof name === "string") reads.add(name);
        return Reflect.get(target, name, self);
      },
    });
  toLabelPoints([
    watched(
      { ...base, shots: base.shots!.map((s) => watched(s, shotReads)) },
      pointReads,
    ),
  ]);
  pointReads.delete("shots");
  // Read only where there is no `pointScoreRaw`.
  pointReads.delete("pointScore");
  const other = (value: unknown) =>
    typeof value === "boolean"
      ? !value
      : typeof value === "number"
        ? value + 1
        : value === undefined
          ? true
          : `${value}x`;
  const seen = exact(base);
  expect(pointReads.size).toBeGreaterThan(6);
  expect(shotReads.size).toBeGreaterThan(8);
  for (const name of pointReads) {
    const now = {
      ...base,
      [name]: other(base[name as keyof MatchPoint]),
    } as MatchPoint;
    expect(exact(now), `point.${name}`).not.toBe(seen);
  }
  for (const name of shotReads) {
    const now = withShot({ [name]: other(shot[name as keyof MatchShot]) });
    expect(exact(now), `shot.${name}`).not.toBe(seen);
  }
});

test("what a save cannot write does not turn one away", () => {
  const seen = exact(base);
  // A bookmark, or the statistics rebuild filling in a zone.
  expect(exact({ ...base, saved: true })).toBe(seen);
  expect(exact(withShot({ zone: "T" }))).toBe(seen);
  // The browser gets the points as JSON: an absent field reads as before.
  expect(exact(JSON.parse(JSON.stringify(base)) as MatchPoint)).toBe(seen);
});

test("work kept in a browser stands only on the points it was made on", () => {
  const now = sourceKeysOf([base], true);
  const kept = {
    source: now.points,
    strokes: now.strokes,
    exact: now.exact,
  };
  expect(stillStands(kept, now, false)).toBe(true);
  const moved = sourceKeysOf([withShot({ landingX: 3.1 })], true);
  expect(stillStands(kept, moved, false)).toBe(false);
  // Kept before the fuller key existed: held to the one it has.
  expect(stillStands({ source: now.points }, moved, false)).toBe(true);
  expect(stillStands({ source: "1:other" }, now, false)).toBe(false);
  // Edit match changed the scoring: the session counts the work again.
  const noAd = sourceKeysOf([{ ...base, pointScoreRaw: "0-0" }], false);
  expect(stillStands(kept, noAd, false)).toBe(false);
  expect(stillStands(kept, noAd, true)).toBe(true);
  // Not when someone moved a ball besides: that is not the scoring's doing.
  const both = sourceKeysOf([withShot({ landingX: 3.1 })], false);
  expect(stillStands(kept, both, true)).toBe(false);
});

test("the room sends the key its rows began from, not the page's latest points", () => {
  const tab = readFileSync(
    "src/components/dashboard/matches/match-detail/film/clean/use-clean-autosave.ts",
    "utf8",
  );
  expect(tab).toContain("sourceKey: clean.beganFrom.exact");
});
