import { expect, test } from "@playwright/test";

import {
  mergeShots,
  type DrawnShot,
} from "@/components/dashboard/matches/match-detail/film/clean/clean-shot-motion";

/** Clean match: a deleted shot stays drawn, in its place, while it folds. */

const shot = (id: string) => ({ id, row: id });
const still = (...ids: string[]) =>
  ids.map((id) => ({ shot: shot(id), leaving: false, arrived: false }));
const read = (drawn: DrawnShot<{ id: string; row: unknown }>[]) =>
  drawn.map(
    (d) => d.shot.id + (d.leaving ? " out" : "") + (d.arrived ? " in" : ""),
  );

test("a deleted shot leaves from where it stood", () => {
  const { a, b, c } = { a: shot("a"), b: shot("b"), c: shot("c") };
  expect(read(mergeShots(still("a", "b", "c"), [a, c]))).toEqual([
    "a",
    "b out",
    "c",
  ]);
  expect(read(mergeShots(still("a", "b", "c"), [b, c]))[0]).toBe("a out");
  // A split takes the rest of the point at once.
  expect(read(mergeShots(still("a", "b", "c"), [a]))).toEqual([
    "a",
    "b out",
    "c out",
  ]);
});

test("a shot brought back arrives; the others do not", () => {
  const back = [shot("a"), shot("b"), shot("c")];
  expect(read(mergeShots(still("a", "c"), back))).toEqual(["a", "b in", "c"]);
});
