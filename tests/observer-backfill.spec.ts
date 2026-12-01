import { expect, test } from "@playwright/test";
import {
  backfillMatch,
  bestInsights,
  blankNames,
  FAILED_CALL_WAIT_S,
  isPermanent,
  missingSeats,
  parseOptions,
  type Answer,
  type BackfillSteps,
  type Insights,
} from "../scripts/lib/observer-backfill";

/** `scripts/backfill-observer-summaries.ts`: what it picks, and what it keeps. */

const seat = (summary: string | null, observer_summary?: string) => ({
  summary,
  observer_summary,
});
const BEFORE: Insights = { player1: seat("You a."), player2: seat("You b.") };
const FULL: Insights = {
  player1: seat("You c.", "[PLAYER] c."),
  player2: seat("You d.", "[PLAYER] d."),
};
const PARTIAL: Insights = {
  player1: seat("You e.", "[PLAYER] e."),
  player2: seat("You f."),
};
const LOST: Insights = {
  player1: seat("You g.", "[PLAYER] g."),
  player2: seat(null),
};

test("a seat is missing only when it has a summary to reword", () => {
  expect(missingSeats(BEFORE)).toEqual(["player1", "player2"]);
  expect(missingSeats(PARTIAL)).toEqual(["player2"]);
  expect(missingSeats(FULL)).toEqual([]);
  expect(missingSeats(null)).toEqual([]);
  expect(missingSeats({ player1: seat("You.", "  ") })).toEqual(["player1"]);
});

test("a blank name is reported by seat", () => {
  const match = { id: "m", insights: BEFORE };
  expect(
    blankNames({ ...match, player1_name: "Ana Reid", player2_name: " " }),
  ).toEqual(["player2"]);
  expect(
    blankNames({ ...match, player1_name: null, player2_name: "Mia Okafor" }),
  ).toEqual(["player1"]);
  expect(
    blankNames({ ...match, player1_name: "Ana", player2_name: "Mia" }),
  ).toEqual([]);
});

test("the fullest answer is kept, and an answer that gains nothing is not", () => {
  expect(bestInsights(BEFORE, [PARTIAL, FULL])).toBe(FULL);
  expect(bestInsights(BEFORE, [PARTIAL, BEFORE])).toBe(PARTIAL);
  expect(bestInsights(BEFORE, [{ ...BEFORE }])).toBe(BEFORE);
  expect(bestInsights(BEFORE, [])).toBe(BEFORE);
});

test("an answer that lost a summary is never kept", () => {
  expect(bestInsights(BEFORE, [LOST])).toBe(BEFORE);
  expect(bestInsights(BEFORE, [LOST, PARTIAL])).toBe(PARTIAL);
});

test("the command line refuses a word nothing claims", () => {
  expect(parseOptions([])).toMatchObject({ apply: false, match: null });
  expect(
    parseOptions(["--apply", "--match", "abc", "--limit", "5"]),
  ).toMatchObject({ apply: true, match: "abc", limit: 5, delaySeconds: 20 });
  // `--match` forgotten: this would otherwise rewrite every match.
  expect(() => parseOptions(["--apply", "abc"])).toThrow("Unknown argument");
  expect(() => parseOptions(["--aply"])).toThrow("Unknown argument");
  expect(() => parseOptions(["--match", "--apply"])).toThrow("needs a value");
  expect(() => parseOptions(["--limit", "x"])).toThrow("positive");
  expect(() => parseOptions(["--delay", "1"])).toThrow("at least 5");
});

test("only a refusal that waiting cannot change is permanent", () => {
  expect([400, 401, 403, 404].every(isPermanent)).toBe(true);
  expect([408, 429, 500, 503].some(isPermanent)).toBe(false);
});

/** A row, and a function that writes each answer it returns, as the real one does. */
function stub(
  replies: Answer[],
  overrides: (row: {
    insights: Insights;
  }) => Partial<BackfillSteps> = () => ({}),
) {
  const row = { insights: BEFORE };
  const waits: number[] = [];
  const queue = [...replies];
  const steps: BackfillSteps = {
    read: async () => ({
      id: "m",
      player1_name: "Ana Reid",
      player2_name: "Mia Okafor",
      insights: row.insights,
    }),
    inFlight: async () => false,
    backup: () => "m.json",
    generate: async () => {
      const reply = queue.shift()!;
      if ("insights" in reply) row.insights = reply.insights;
      return reply;
    },
    swap: async (from, to) => {
      if (JSON.stringify(row.insights) !== JSON.stringify(from)) return false;
      row.insights = to;
      return true;
    },
    wait: async (seconds) => waits.push(seconds),
  };
  return { row, waits, queue, steps: { ...steps, ...overrides(row) } };
}

test("a good first answer ends the match", async () => {
  const run = stub([{ insights: FULL }]);
  expect(await backfillMatch(run.steps, 20)).toEqual({
    result: "written",
    attempts: 1,
  });
  expect(run.row.insights).toBe(FULL);
  expect(run.waits).toEqual([]);
});

test("the best answer is left on the row, not the last", async () => {
  const run = stub([
    { insights: PARTIAL },
    { insights: LOST },
    { insights: LOST },
  ]);
  expect(await backfillMatch(run.steps, 20)).toMatchObject({
    result: "partial",
    stillMissing: ["player2"],
  });
  expect(run.row.insights).toBe(PARTIAL);
});

test("the old value comes back when reads fail after a bad write", async () => {
  let reads = 0;
  const run = stub([{ insights: LOST }], (row) => ({
    read: async () => {
      reads += 1;
      if (reads > 1) throw new Error("network down");
      return {
        id: "m",
        player1_name: "Ana",
        player2_name: "Mia",
        insights: row.insights,
      };
    },
  }));
  const result = await backfillMatch(run.steps, 20);
  expect(result.result).toBe("restored");
  expect(result.detail).toContain("network down");
  expect(run.row.insights).toBe(BEFORE);
});

test("a put-back that keeps failing names the backup", async () => {
  const run = stub(
    [{ insights: LOST }, { insights: LOST }, { insights: LOST }],
    () => ({
      swap: async () => {
        throw new Error("network down");
      },
    }),
  );
  const result = await backfillMatch(run.steps, 20);
  expect(result.result).toBe("error");
  expect(result.detail).toContain("restore m.json");
});

test("a summary someone else writes meanwhile is left alone", async () => {
  // During the wait between attempts: not asked again.
  const between = stub([{ insights: PARTIAL }, { insights: FULL }]);
  const THEIRS: Insights = { ...PARTIAL, player2: seat("You theirs.") };
  between.steps.wait = async () => {
    between.row.insights = THEIRS;
  };
  expect((await backfillMatch(between.steps, 20)).result).toBe("error");
  expect(between.row.insights).toBe(THEIRS);
  expect(between.queue).toHaveLength(1);

  // Just before the put-back.
  const late = stub([
    { insights: LOST },
    { insights: LOST },
    { insights: LOST },
  ]);
  const swap = late.steps.swap;
  late.steps.swap = async (from, to) => {
    late.row.insights = THEIRS;
    return swap(from, to);
  };
  expect((await backfillMatch(late.steps, 20)).result).toBe("error");
  expect(late.row.insights).toBe(THEIRS);
});

test("a match whose analysis is running is not asked for", async () => {
  const run = stub([{ insights: FULL }], () => ({
    inFlight: async () => true,
  }));
  expect((await backfillMatch(run.steps, 20)).result).toBe("skipped");
  expect(run.queue).toHaveLength(1);
});

test("a rate limit waits longer; a permanent refusal is not retried", async () => {
  const limited = stub([
    { error: "HTTP 500 quota", permanent: false },
    { insights: FULL },
  ]);
  expect((await backfillMatch(limited.steps, 20)).result).toBe("written");
  expect(limited.waits).toEqual([FAILED_CALL_WAIT_S]);

  const refused = stub([{ error: "HTTP 401", permanent: true }]);
  expect(await backfillMatch(refused.steps, 20)).toMatchObject({
    result: "error",
    attempts: 1,
  });
  expect(refused.row.insights).toBe(BEFORE);
});
