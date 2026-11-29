import { expect, test } from "@playwright/test";

import { ACTS_ON_DATA } from "../scripts/eyes-on/path-spec.mjs";
import { compareRuns, median, verdictOf } from "../scripts/speed/compare.mjs";

/** The rules of /pr-check's speed stage (`scripts/speed/compare.mjs`). */

const load = { ttfbMs: 600, settledMs: 1500, bytes: 900_000, dbRequests: 40 };
const click = (over: object = {}) => ({
  name: "T",
  ms: 70,
  serverRenders: 0,
  dbRequests: 0,
  ...over,
});
const run = (over: object = {}) => ({
  pages: [{ path: "/p", load, clicks: [click()], ...over }],
});
const levels = (head: object, base: object | null) =>
  compareRuns(head, base).map((f: { level: string }) => f.level);

test("the same numbers pass", () => {
  expect(compareRuns(run(), run())).toEqual([]);
  expect(verdictOf([])).toBe("pass");
});

test("a click that renders the page on the server fails unless it did before", () => {
  const slow = run({ clicks: [click({ serverRenders: 1, dbRequests: 27 })] });
  expect(levels(slow, run())).toEqual(["FAIL", "FAIL"]);
  // A page the base does not have: nothing to compare, and still a fail.
  expect(levels(slow, null)).toEqual(["FAIL"]);
  expect(levels(slow, { pages: [] })).toEqual(["WARN", "FAIL"]);
  expect(levels(slow, slow)).toEqual(["WARN"]);
});

test("database requests fail on a real rise, and not on one or two", () => {
  expect(levels(run({ load: { ...load, dbRequests: 48 } }), run())).toEqual([]);
  expect(levels(run({ load: { ...load, dbRequests: 49 } }), run())).toEqual([
    "FAIL",
  ]);
  // A small page: a fifth of five is one, which is noise.
  const small = { ...load, dbRequests: 5 };
  expect(
    levels(run({ load: { ...small, dbRequests: 7 } }), run({ load: small })),
  ).toEqual([]);
  expect(levels(run({ clicks: [click({ dbRequests: 1 })] }), run())).toEqual(
    [],
  );
  expect(levels(run({ clicks: [click({ dbRequests: 2 })] }), run())).toEqual([
    "FAIL",
  ]);
});

test("time and weight only ever warn", () => {
  const slow = run({
    load: { ...load, settledMs: 9000, bytes: 3_000_000 },
    clicks: [click({ ms: 1500 })],
  });
  expect(levels(slow, run())).toEqual(["WARN", "WARN", "WARN"]);
  expect(verdictOf(compareRuns(slow, run()))).toBe("warn");
});

test("a page that could not be measured fails, and a base that could not is no baseline", () => {
  const broken = run({ load: null, clicks: [], error: "bounced to /login" });
  expect(levels(broken, run())).toEqual(["FAIL"]);
  expect(verdictOf(compareRuns(broken, run()))).toBe("fail");
  // Said, not silent.
  expect(levels(run(), broken)).toEqual(["WARN"]);
});

test("a click is compared only with the same click", () => {
  const base = run({ clicks: [click({ name: "Filters", dbRequests: 9 })] });
  expect(levels(run({ clicks: [click({ dbRequests: 12 })] }), base)).toEqual(
    [],
  );
});

test("the median", () => {
  expect(median([3, 1, 2])).toBe(2);
  expect(median([4, 1, 2, 3])).toBe(2.5);
  expect(median([])).toBeNull();
});

test("a click that acts on data is refused by both harnesses", () => {
  for (const name of ["Save as view", "Remove from roster", "Delete"])
    expect(ACTS_ON_DATA.test(name)).toBe(true);
  for (const name of ["Filters", "T", "All serves*", "Opponents"])
    expect(ACTS_ON_DATA.test(name)).toBe(false);
});

test("a control the base does not have keeps the page's baseline", () => {
  const base = run({ clicks: [{ name: "T", error: "no such control" }] });
  expect(levels(run(), base)).toEqual([]);
  expect(levels(run({ load: { ...load, dbRequests: 70 } }), base)).toEqual([
    "FAIL",
  ]);
  // On the branch itself a click that could not be pressed is a fail.
  expect(levels(base, run())).toEqual(["FAIL"]);
});
