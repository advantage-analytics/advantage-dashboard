import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import {
  analyzeResults,
  BASELINE_M,
  buildTranscript,
  DERIVATION_VERSION,
  type RawSplitStepStroke,
} from "@/lib/services/splitstep/derivation";
import { isServeStroke, type MatchScore } from "@/lib/services/labels/session";
import { deriveShotResult } from "@/lib/services/labels/shot-derived";
import {
  buildLabelSeed,
  endedBy,
  fixSettledServeRepeats,
  type LabelPointSeed,
  labelEnding,
  labelShotResult,
  labelSpin,
  labelStroke,
  seedEnding,
} from "@/lib/services/labels/seed";
import {
  seedLabelSession,
  seedLabelSessionForJob,
} from "@/lib/services/labels/seed-session";
import type { AdminClient } from "@/lib/supabase/admin";

const clean = JSON.parse(
  readFileSync(
    path.join(__dirname, "fixtures", "splitstep", "clean-match.json"),
    "utf8",
  ),
) as RawSplitStepStroke[];

const analysis = analyzeResults(clean, { startTimeSeconds: 0 });

/** The fixture's own folded score, so the transcript reconciles. */
const SCORE: MatchScore = (() => {
  const probe = buildTranscript({
    rallies: analysis.rallies,
    labels: analysis.players,
    score: { player1: [], player2: [] },
    initialTopIsPlayer1: null,
  });
  const [p1, p2] = analysis.players;
  const sets = probe.reconciliation.foldedSets;
  return {
    player1: sets.map((s) => s[p1] ?? 0),
    player2: sets.map((s) => s[p2] ?? 0),
  };
})();

const transcript = buildTranscript({
  rallies: analysis.rallies,
  labels: analysis.players,
  score: SCORE,
  initialTopIsPlayer1: null,
});

const seed = buildLabelSeed(transcript, clean);
const rawById = new Map(clean.map((r) => [r.event_id, r]));
const side = (isPlayer1: boolean) => (isPlayer1 ? "p1" : "p2");

test.describe("buildLabelSeed", () => {
  test("one label point per transcript point, carrying its rally id", () => {
    expect(seed.points).toHaveLength(transcript.points.length);
    seed.points.forEach((point, i) => {
      const derived = transcript.points[i];
      expect(point.point_index).toBe(i);
      expect(point.vendor_rally_ids).toEqual([derived.rally_id]);
      expect(point.set_number).toBe(derived.set_number);
      expect(point.game_number).toBe(derived.game_number);
      expect(point.server).toBe(side(derived.server_is_player1));
      expect(point.status).toBe("unchanged");
    });
  });

  test("one label shot per vendor stroke in a seeded rally, keyed by unique event ids", () => {
    const labelIds = seed.points.flatMap((p) => p.shots.map((s) => s.event_id));
    expect(new Set(labelIds).size).toBe(labelIds.length);
    // Every stroke of every rally the transcript turned into a point — the
    // ones the derivation kept and the phantoms it removed alike.
    const rallyIds = new Set(transcript.points.map((p) => p.rally_id));
    const vendorIds = analysis.rallies
      .filter((r) => rallyIds.has(r.rallyId))
      .flatMap((r) => r.strokes.map((s) => s.eventId));
    expect([...labelIds].sort((a, b) => a - b)).toEqual(
      [...vendorIds].sort((a, b) => a - b),
    );
    // Per point, too: a stroke never moves to another point.
    const rallyById = new Map(analysis.rallies.map((r) => [r.rallyId, r]));
    seed.points.forEach((point, i) => {
      const rally = rallyById.get(transcript.points[i].rally_id)!;
      expect(point.shots.map((s) => s.event_id).sort()).toEqual(
        rally.strokes.map((s) => s.eventId).sort(),
      );
    });
  });

  test("strokes the derivation removed are seeded as plain rows with no result", () => {
    const derivedIds = new Set(
      transcript.points.flatMap((p) => p.shots.map((s) => s.event_id)),
    );
    const strokeById = new Map(
      analysis.rallies.flatMap((r) => r.strokes.map((s) => [s.eventId, s])),
    );
    const [p1] = analysis.players;
    const added = seed.points.flatMap((p) =>
      p.shots.filter((s) => !derivedIds.has(s.event_id)),
    );
    expect(added.length).toBeGreaterThan(0);
    for (const shot of added) {
      const stroke = strokeById.get(shot.event_id)!;
      expect(stroke.strokeType).not.toBe("serve");
      expect(shot.status).toBe("kept");
      expect(shot.result).toBeNull();
      // Its landing is the vendor's bounce, for the day it is restored.
      expect(shot.landing_x).toBe(stroke.bounceX);
      expect(shot.landing_y).toBe(
        stroke.bounceY === null ? null : stroke.bounceY + BASELINE_M,
      );
      expect(shot.video_time).toBe(stroke.videoTime);
      // A dropped stroke still has a vendor spin, and it is seeded.
      expect(shot.spin).toBe(labelSpin(stroke.spinType));
      expect(shot.vendor).toEqual(rawById.get(shot.event_id));
      const p1Hit = stroke.playerLabel === p1;
      const p1IsPlayer1 = transcript.points
        .flatMap((p) => p.shots)
        .some(
          (s) => s.is_player1 && strokeById.get(s.event_id)?.playerLabel === p1,
        );
      expect(shot.hitter).toBe(side(p1Hit === p1IsPlayer1));
    }
  });

  test("a stroke the derivation removed is marked as the site's removal; a kept one is not", () => {
    const derivedIds = new Set(
      transcript.points.flatMap((p) => p.shots.map((s) => s.event_id)),
    );
    let removed = 0;
    for (const point of seed.points) {
      for (const shot of point.shots) {
        if (derivedIds.has(shot.event_id)) {
          expect(shot.site_removal).toBeNull();
        } else {
          removed += 1;
          expect(shot.site_removal).toBe("hit_after_fault");
          // The site's removal is a fact about the row, never a value the
          // labeller edits — so it is not frozen in the seed either.
          expect("site_removal" in shot.seed).toBe(false);
        }
      }
    }
    expect(removed).toBeGreaterThan(0);
  });

  test("each shot freezes its raw vendor stroke verbatim and copies the derived geometry", () => {
    const derivedById = new Map(
      transcript.points.flatMap((p) => p.shots.map((s) => [s.event_id, s])),
    );
    const strokeById = new Map(
      analysis.rallies.flatMap((r) => r.strokes.map((s) => [s.eventId, s])),
    );
    let keptBounces = 0;
    let pulledBackServes = 0;
    for (const point of seed.points) {
      for (const shot of point.shots) {
        const derived = derivedById.get(shot.event_id);
        expect(shot.vendor).toEqual(rawById.get(shot.event_id));
        // A stroke the derivation removed has no derived shot to copy from.
        if (!derived) continue;
        expect(shot.vendor.event_id).toBe(shot.event_id);
        expect(shot.hitter).toBe(side(derived.is_player1));
        expect(shot.contact_x).toBe(derived.contact_x);
        expect(shot.contact_y).toBe(derived.contact_y);
        if (derived.landing_x !== null && derived.landing_y !== null) {
          const pulledBack =
            shot.landing_x !== derived.landing_x ||
            shot.landing_y !== derived.landing_y;
          if (pulledBack) {
            // The seed's serve autofix (serve-autofix.ts): an in serve whose
            // derived bounce read out now lands in, in the frozen seed too.
            pulledBackServes += 1;
            expect(isServeStroke(shot.stroke)).toBe(true);
            expect(shot.result).toBe("in");
            const ends = {
              stroke: shot.stroke,
              contact_x: shot.contact_x,
              contact_y: shot.contact_y,
            };
            expect(
              deriveShotResult({
                ...ends,
                landing_x: derived.landing_x,
                landing_y: derived.landing_y,
              }),
            ).toBe("out");
            expect(
              deriveShotResult({
                ...ends,
                landing_x: shot.landing_x,
                landing_y: shot.landing_y,
              }),
            ).toBe("in");
            expect(shot.seed.landing_x).toBe(shot.landing_x);
            expect(shot.seed.landing_y).toBe(shot.landing_y);
          }
        } else {
          // The transcript's cut is for stats; the seed keeps the bounce.
          const stroke = strokeById.get(shot.event_id)!;
          expect(shot.landing_x).toBe(stroke.bounceX);
          expect(shot.landing_y).toBe(
            stroke.bounceY === null ? null : stroke.bounceY + BASELINE_M,
          );
          if (stroke.bounceX !== null) keptBounces += 1;
        }
        expect(shot.video_time).toBe(derived.video_time);
        expect(shot.result).toBe(labelShotResult(derived.result));
        expect(shot.spin).toBe(labelSpin(derived.spin_type));
        expect(shot.status).toBe("kept");
        expect(shot.unclear).toEqual([]);
      }
    }
    // The fixture has balls the transcript's cut dropped; the seed kept them.
    expect(keptBounces).toBeGreaterThan(0);
    expect(pulledBackServes).toBeGreaterThan(0);
  });

  test("every row freezes its own values as its seed", () => {
    for (const point of seed.points) {
      expect(point.seed).toEqual({
        set_number: point.set_number,
        game_number: point.game_number,
        server: point.server,
        serve_side: null,
        winner: point.winner,
        ending: point.ending,
        ended_by: point.ended_by,
        game_type: "game",
      });
      // serve_side is a seed key only, never a seeded column.
      expect("serve_side" in point).toBe(false);
      // Without a match record every game is an ordinary one, and the seed
      // carries that type for the opening scorecard.
      expect(point.game_type).toBe("game");
      for (const shot of point.shots) {
        expect(shot.seed).toEqual({
          hitter: shot.hitter,
          stroke: shot.stroke,
          result: shot.result,
          spin: shot.spin,
          contact_x: shot.contact_x,
          contact_y: shot.contact_y,
          landing_x: shot.landing_x,
          landing_y: shot.landing_y,
          video_time: shot.video_time,
        });
        // A copy, not the row: nothing that edits one reaches the other.
        expect(shot.seed).not.toBe(shot);
      }
    }
  });

  test("shots are in video order within a point", () => {
    for (const point of seed.points) {
      const times = point.shots.map((s) => s.video_time ?? Infinity);
      expect(times).toEqual([...times].sort((a, b) => a - b));
    }
  });

  test("winner, ending and ended_by are prefilled from the derivation", () => {
    const settled = new Map(
      transcript.reconciliation.settledWinners.map((w) => [
        w.rallyId,
        w.winner,
      ]),
    );
    seed.points.forEach((point, i) => {
      const derived = transcript.points[i];
      expect(point.winner).toBe(
        settled.get(derived.rally_id) ? side(derived.won_by_player1) : null,
      );
      expect(point.ending).toBe(seedEnding(derived.result_type, point.shots));
      expect(point.ended_by).toBe(endedBy(point.shots.map(toDerivedLike)));
    });
    // Not vacuous: the fixture resolves winners and endings for most points.
    const filled = seed.points.filter(
      (p) => p.winner && p.ending && p.ended_by,
    );
    expect(filled.length).toBeGreaterThan(seed.points.length * 0.8);
  });

  test("a transcript shot with no raw stroke is refused", () => {
    const missing = transcript.points[0].shots[0].event_id;
    expect(() =>
      buildLabelSeed(
        transcript,
        clean.filter((r) => r.event_id !== missing),
      ),
    ).toThrow(String(missing));
  });
});

test.describe("a deciding set the entered score spells as a match tiebreak", () => {
  // The fixture's third set (6–0 as the vendor's games fold it) entered as
  // the wizard stores a 10-point match tiebreak: 1–0 games in the deciding
  // set, its points in the tiebreak arrays. The vendor still cut it into
  // several games.
  const ENTERED: MatchScore = {
    player1: [SCORE.player1[0], SCORE.player1[1], 1],
    player2: [SCORE.player2[0], SCORE.player2[1], 0],
    player1_tiebreaks: [null, null, 10],
    player2_tiebreaks: [null, null, 6],
  };
  const typed = buildLabelSeed(transcript, clean, {
    score: ENTERED,
    bestOf: 3,
  });
  const inSet = (points: typeof typed.points, set: number) =>
    points.filter((p) => p.set_number === set);

  test("the set's points are typed match_tiebreak, in ONE game — the set's first — with the seed saying so", () => {
    const third = inSet(typed.points, 3);
    expect(third.length).toBeGreaterThan(2);
    const vendorGames = new Set(
      inSet(seed.points, 3).map((p) => p.game_number),
    );
    // Not vacuous: the vendor split the set into several games.
    expect(vendorGames.size).toBeGreaterThan(1);
    const firstGame = inSet(seed.points, 3)[0].game_number;
    for (const point of third) {
      expect(point.game_type).toBe("match_tiebreak");
      expect(point.game_number).toBe(firstGame);
      // The frozen seed carries the fold too, so the rows read `unchanged`
      // and Reset puts the tiebreak's shape back, not the vendor's games.
      expect(point.seed.game_number).toBe(firstGame);
      expect(point.seed.server).toBe(point.server);
      expect(point.seed.game_type).toBe("match_tiebreak");
      expect(point.status).toBe("unchanged");
    }
    // The other sets are as they were.
    for (const set of [1, 2]) {
      expect(inSet(typed.points, set)).toEqual(inSet(seed.points, set));
    }
    // Everything but the fold is untouched: same rallies, winners, shots.
    typed.points.forEach((point, i) => {
      const plain = seed.points[i];
      expect(point.vendor_rally_ids).toEqual(plain.vendor_rally_ids);
      expect(point.winner).toBe(plain.winner);
      expect(point.ending).toBe(plain.ending);
      expect(point.shots).toEqual(plain.shots);
    });
  });

  test("the serve rotates 1-2-2 from the set's first server", () => {
    const third = inSet(typed.points, 3);
    const first = inSet(seed.points, 3)[0].server;
    const other = first === "p1" ? "p2" : "p1";
    const expected = third.map((_, i) => {
      // Point 1 is the first server's; after that, pairs alternate.
      const pair = i === 0 ? 0 : Math.floor((i - 1) / 2) + 1;
      return pair % 2 === 0 ? first : other;
    });
    expect(third.map((p) => p.server)).toEqual(expected);
    expect(third.slice(0, 5).map((p) => p.server)).toEqual([
      first,
      other,
      other,
      first,
      first,
    ]);
  });

  test("a record with no match tiebreak, a retirement, no record at all, or a tiebreak set the transcript never reaches, types nothing", () => {
    expect(
      buildLabelSeed(transcript, clean, { score: SCORE, bestOf: 3 }),
    ).toEqual(seed);
    expect(buildLabelSeed(transcript, clean, { score: null })).toEqual(seed);
    // The same 1–0 third set with no tiebreak points is a retirement.
    const retired: MatchScore = {
      player1: ENTERED.player1,
      player2: ENTERED.player2,
    };
    expect(
      buildLabelSeed(transcript, clean, { score: retired, bestOf: 3 }),
    ).toEqual(seed);
    // Best of 5 with a 1–0 third set: not the deciding set.
    expect(
      buildLabelSeed(transcript, clean, { score: ENTERED, bestOf: 5 }),
    ).toEqual(seed);
    // Entered as a fourth-set match tiebreak the video never shows.
    const fourth: MatchScore = {
      player1: [...SCORE.player1, 1],
      player2: [...SCORE.player2, 0],
      player1_tiebreaks: [null, null, null, 10],
      player2_tiebreaks: [null, null, null, 7],
    };
    expect(
      buildLabelSeed(transcript, clean, { score: fourth, bestOf: 5 }),
    ).toEqual(seed);
  });
});

function toDerivedLike(shot: { hitter: string; result: string | null }) {
  return { is_player1: shot.hitter === "p1", result: shot.result };
}

test.describe("a serve repeat the strokes settle is fixed at setup", () => {
  /** A seeded point stored as `server`'s whose serve `serves` hits. */
  const seeded = (
    index: number,
    gameNumber: number,
    server: "p1" | "p2",
    serves: "p1" | "p2",
  ): LabelPointSeed => {
    const values = {
      set_number: 1,
      game_number: gameNumber,
      server,
      winner: serves,
      ending: null,
      ended_by: serves,
      game_type: "game" as const,
    };
    const stroke = (hitter: "p1" | "p2", stroke: string, t: number) => {
      const shot = {
        hitter,
        stroke,
        result: null,
        spin: null,
        contact_x: null,
        contact_y: null,
        landing_x: null,
        landing_y: null,
        video_time: t,
      };
      return {
        event_id: index * 10 + t,
        vendor: {},
        status: "kept",
        ...shot,
        unclear: [],
        site_removal: null,
        seed: shot,
      };
    };
    return {
      point_index: index,
      vendor_rally_ids: [index],
      ...values,
      status: "unchanged",
      seed: { ...values, serve_side: null },
      shots: [
        stroke(serves, "first_serve", 0),
        stroke(serves === "p1" ? "p2" : "p1", "forehand", 1),
      ],
    } as unknown as LabelPointSeed;
  };

  test("the game whose serves are all the other player's takes them, row and frozen seed", () => {
    // Game 2 stored as Lee's, as game 1 is, but Kim hit both its serves.
    const points = [
      seeded(0, 1, "p1", "p1"),
      seeded(1, 1, "p1", "p1"),
      seeded(2, 2, "p1", "p2"),
      seeded(3, 2, "p1", "p2"),
    ];
    const fixed = fixSettledServeRepeats(points);
    expect(fixed.map((p) => p.server)).toEqual(["p1", "p1", "p2", "p2"]);
    expect(fixed.map((p) => p.seed.server)).toEqual(["p1", "p1", "p2", "p2"]);
    // Nothing else moves: no winner, no ending, no stroke.
    expect(fixed.map((p) => p.winner)).toEqual(points.map((p) => p.winner));
    expect(fixed[2].shots).toBe(points[2].shots);
  });

  test("one that would switch players, or that the serves do not settle, is left", () => {
    // Both games' serves are Lee's, as stored: the slot asks, the seed does not.
    const agreeing = [
      seeded(0, 1, "p1", "p1"),
      seeded(1, 1, "p1", "p1"),
      seeded(2, 2, "p1", "p1"),
      seeded(3, 2, "p1", "p1"),
    ];
    expect(fixSettledServeRepeats(agreeing)).toBe(agreeing);
    // One serve of Kim's in game 2 is not enough.
    const thin = [
      seeded(0, 1, "p1", "p1"),
      seeded(1, 1, "p1", "p1"),
      seeded(2, 2, "p1", "p2"),
      { ...seeded(3, 2, "p1", "p2"), shots: [] },
      { ...seeded(4, 2, "p1", "p2"), shots: [] },
    ];
    expect(fixSettledServeRepeats(thin)).toBe(thin);
  });
});

test.describe("seedEnding", () => {
  const serve = {
    stroke: "first_serve" as const,
    result: "in" as const,
    site_removal: null,
  };
  const ret = {
    stroke: "forehand" as const,
    result: "out" as const,
    site_removal: null,
  };

  test("an unreturned serve called in is an ace", () => {
    expect(seedEnding("Service Winner", [serve])).toBe("ace");
    expect(
      seedEnding("Service Winner", [
        { ...serve, result: "out" },
        { ...serve, stroke: "second_serve" },
      ]),
    ).toBe("ace");
  });

  test("a serve not called in stays a service winner", () => {
    expect(seedEnding("Service Winner", [{ ...serve, result: null }])).toBe(
      "service_winner",
    );
  });

  test("a return struck and missed stays a service winner", () => {
    expect(seedEnding("Service Winner", [serve, ret])).toBe("service_winner");
  });

  test("a site-removed stroke after the serve is no return", () => {
    expect(
      seedEnding("Service Winner", [
        serve,
        { ...ret, site_removal: "hit_after_fault" },
      ]),
    ).toBe("ace");
  });

  test("every other result type reads as labelEnding", () => {
    for (const resultType of [
      null,
      "Ace",
      "Double Fault",
      "Forehand Winner",
      "Backhand Unforced Error",
    ]) {
      expect(seedEnding(resultType, [serve])).toBe(labelEnding(resultType));
    }
  });

  test("the fixture's unreturned service winners seed as aces", () => {
    // Event 368 among them, though its landing reads 1.5 cm wide: the call
    // on a serve the server won comes from the score, and the landing is
    // tracking noise. The console's deriveEnding reads it the same way.
    const unreturned = seed.points.filter((point, i) => {
      const last = point.shots.filter((s) => s.site_removal === null).at(-1);
      return (
        transcript.points[i].result_type === "Service Winner" &&
        last?.result === "in" &&
        isServeStroke(last.stroke)
      );
    });
    expect(unreturned.length).toBeGreaterThan(0);
    for (const point of unreturned) expect(point.ending).toBe("ace");
  });
});

test.describe("label vocabulary", () => {
  test("result_type maps to an ending", () => {
    expect(labelEnding(null)).toBeNull();
    expect(labelEnding("Service Winner")).toBe("service_winner");
    expect(labelEnding("Ace")).toBe("ace");
    expect(labelEnding("Double Fault")).toBe("double_fault");
    for (const w of [
      "Winner",
      "Forehand Winner",
      "Backhand Winner",
      "Overhead Winner",
    ]) {
      expect(labelEnding(w)).toBe("winner");
    }
    for (const e of [
      "Unforced Error",
      "Forehand Unforced Error",
      "Backhand Unforced Error",
      "Overhead Unforced Error",
      "Forehand Forced Error",
    ]) {
      expect(labelEnding(e)).toBe("error");
    }
    expect(labelEnding("Something Else")).toBeNull();
  });

  test("shot_type maps to a stroke, volleys by the vendor's side", () => {
    expect(labelStroke("First Serve", "overhead")).toBe("first_serve");
    expect(labelStroke("Second Serve", "overhead")).toBe("second_serve");
    expect(labelStroke("Forehand", "forehand")).toBe("forehand");
    expect(labelStroke("Backhand", "backhand")).toBe("backhand");
    expect(labelStroke("Overhead", "overhead")).toBe("overhead");
    expect(labelStroke("Volley", "forehand")).toBe("forehand_volley");
    expect(labelStroke("Volley", " Backhand ")).toBe("backhand_volley");
    expect(labelStroke("Volley", "overhead")).toBe("overhead");
    expect(labelStroke("Volley", "None")).toBeNull();
    expect(labelStroke(null, "forehand")).toBeNull();
  });

  test("shot result maps to lower case", () => {
    expect(labelShotResult("In")).toBe("in");
    expect(labelShotResult("Out")).toBe("out");
    expect(labelShotResult("Net")).toBe("net");
    expect(labelShotResult(null)).toBeNull();
  });

  test("shot result never seeds a let: only In / Out / Net map", () => {
    expect(labelShotResult("Let")).toBeNull();
    expect(labelShotResult("let")).toBeNull();
    expect(labelShotResult("LET")).toBeNull();
    expect(labelShotResult("in")).toBeNull();
    expect(labelShotResult("")).toBeNull();
  });

  test("spin_type maps to the four spins, lower-cased, else null", () => {
    expect(labelSpin("topspin")).toBe("topspin");
    expect(labelSpin("Flat")).toBe("flat");
    expect(labelSpin(" BACKSPIN ")).toBe("backspin");
    expect(labelSpin("sidespin")).toBe("sidespin");
    // The vendor's "None", and anything it has not said yet, is no spin —
    // copied as is, never guessed.
    expect(labelSpin("None")).toBeNull();
    expect(labelSpin("slice")).toBeNull();
    expect(labelSpin("")).toBeNull();
    expect(labelSpin(null)).toBeNull();
    expect(labelSpin(undefined)).toBeNull();
    expect(labelSpin(3)).toBeNull();
  });

  test("ended_by skips result-less strokes and is null without any", () => {
    expect(
      endedBy([
        { is_player1: true, result: "In" },
        { is_player1: false, result: "Out" },
        { is_player1: true, result: null },
      ]),
    ).toBe("p2");
    expect(
      endedBy([
        { is_player1: true, result: null },
        { is_player1: false, result: null },
      ]),
    ).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// Orchestration, against a recording stand-in for the service-role client.
// ---------------------------------------------------------------------------

const JOB_ID = "d3bff342-b33a-417a-a332-b5a3192f3f4d";
const ADMIN_ID = "00000000-0000-4000-8000-000000000009";
const JOB = {
  id: JOB_ID,
  match_id: "1415029e-0000-4000-8000-000000000000",
  results_object_key: "jobs/d3bff342/results.json",
  start_time_seconds: 0,
  initial_top_player_is_player1: null,
  ad_scoring: true,
};
const MATCH = {
  id: JOB.match_id,
  score: SCORE,
  initial_top_player_is_player1: null,
  format: { ad_scoring: true, best_of: 3 },
};

interface Write {
  table: string;
  op: "insert" | "update" | "delete" | "upsert";
  rows?: unknown;
  filters: Record<string, unknown>;
}

function fakeClient({
  openSessionId = null as string | null,
  publishedSessionId = null as string | null,
  raceSessionId = null as string | null,
  failShots = false,
  match = MATCH as typeof MATCH,
  corrected = null as boolean | null,
} = {}) {
  const writes: Write[] = [];
  const reads: string[] = [];
  let downloads = 0;
  let sessionLookups = 0;
  const lookups: Record<string, unknown>[] = [];

  const client = {
    from(table: string) {
      const state: Write & { select: boolean } = {
        table,
        op: "insert",
        filters: {},
        select: true,
      };
      let writing = false;
      const answer = () => {
        if (!writing) {
          reads.push(table);
          if (table === "processing_jobs") return { data: JOB, error: null };
          if (table === "matches") return { data: match, error: null };
          if (table === "label_sessions" && state.filters.match_id) {
            return {
              data: corrected === null ? null : { ad_scoring: corrected },
              error: null,
            };
          }
          if (
            table === "label_sessions" &&
            state.filters.status === "complete"
          ) {
            // Answers only the lookup the seed must make: this job, never a
            // practice copy, so dropping either filter fails the spec.
            const scoped =
              state.filters.job_id === JOB_ID &&
              state.filters["not.kind"] === "practice";
            return {
              data:
                scoped && publishedSessionId
                  ? { id: publishedSessionId }
                  : null,
              error: null,
            };
          }
          if (table === "label_sessions") {
            lookups.push({ ...state.filters });
            sessionLookups += 1;
            const id = sessionLookups === 1 ? openSessionId : raceSessionId;
            return { data: id ? { id } : null, error: null };
          }
          // Nothing prepared: the seed builds the transcript and caches it.
          if (table === "label_transcript_cache") {
            return { data: null, error: null };
          }
          return { data: null, error: { message: `unexpected read ${table}` } };
        }
        if (state.op !== "insert") return { data: null, error: null };
        if (table === "label_sessions") {
          if (raceSessionId) {
            return {
              data: null,
              error: { code: "23505", message: "duplicate key" },
            };
          }
          return { data: { id: "new-session" }, error: null };
        }
        if (table === "label_points") {
          const rows = state.rows as Array<{ point_index: number }>;
          // Reversed, to prove the shots map by point_index, not position.
          return {
            data: rows
              .map((r) => ({
                id: `point-${r.point_index}`,
                point_index: r.point_index,
              }))
              .reverse(),
            error: null,
          };
        }
        if (table === "label_shots" && failShots) {
          return { data: null, error: { message: "shots refused" } };
        }
        return { data: null, error: null };
      };
      const write = (op: Write["op"], rows?: unknown) => {
        writing = true;
        state.op = op;
        state.rows = rows;
        writes.push(state);
        return builder;
      };
      const builder = {
        select: () => builder,
        insert: (rows: unknown) => write("insert", rows),
        upsert: (rows: unknown) => write("upsert", rows),
        update: (rows: unknown) => write("update", rows),
        delete: () => write("delete"),
        eq: (column: string, value: unknown) => {
          state.filters[column] = value;
          return builder;
        },
        in: (column: string, values: unknown) => {
          state.filters[column] = values;
          return builder;
        },
        neq: (column: string, value: unknown) => {
          state.filters[`not.${column}`] = value;
          return builder;
        },
        not: () => builder,
        order: () => builder,
        limit: () => builder,
        single: async () => answer(),
        maybeSingle: async () => answer(),
        then: (
          resolve: (v: unknown) => unknown,
          reject?: (e: unknown) => unknown,
        ) => Promise.resolve(answer()).then(resolve, reject),
      };
      return builder;
    },
    storage: {
      from: () => ({
        download: async () => {
          downloads += 1;
          return {
            data: { text: async () => JSON.stringify(clean) },
            error: null,
          };
        },
      }),
    },
  };

  return {
    writes,
    reads,
    lookups,
    downloads: () => downloads,
    supabase: client as unknown as AdminClient,
  };
}

const seedWith = (fake: ReturnType<typeof fakeClient>) =>
  seedLabelSessionForJob({
    supabase: fake.supabase,
    jobId: JOB_ID,
    labellerId: ADMIN_ID,
  });

test.describe("seedLabelSessionForJob", () => {
  test("a new session starts from the match's corrected scoring", async () => {
    const fake = fakeClient({ corrected: true });
    await seedWith(fake);
    const session = fake.writes.find((w) => w.table === "label_sessions")!
      .rows as Record<string, unknown>;
    expect(session.ad_scoring).toBe(true);
  });

  test("with no correction the column stays null, so the job's value stands in", async () => {
    const fake = fakeClient();
    await seedWith(fake);
    const session = fake.writes.find((w) => w.table === "label_sessions")!
      .rows as Record<string, unknown>;
    expect(session.ad_scoring).toBeNull();
  });

  test("writes a session, its points and its shots — and nothing outside label_*", async () => {
    const fake = fakeClient();
    const result = await seedWith(fake);
    expect(result).toEqual({ sessionId: "new-session", existing: false });

    expect(fake.writes.every((w) => w.table.startsWith("label_"))).toBe(true);
    // The transcript it built is cached, so the page the claim opens reads it.
    const cached = fake.writes.filter((w) => w.op === "upsert");
    expect(cached.map((w) => w.table)).toEqual(["label_transcript_cache"]);
    expect(
      fake.writes
        .filter((w) => w.op !== "upsert")
        .every((w) => w.op === "insert"),
    ).toBe(true);
    // Rebuilt from the stored file with current code, never from shots rows.
    expect(fake.downloads()).toBe(1);
    expect(fake.reads).not.toContain("points");
    expect(fake.reads).not.toContain("shots");

    const session = fake.writes.find((w) => w.table === "label_sessions")!
      .rows as Record<string, unknown>;
    expect(session).toMatchObject({
      job_id: JOB.id,
      match_id: JOB.match_id,
      results_object_key: JOB.results_object_key,
      derivation_version: DERIVATION_VERSION,
      labeller: ADMIN_ID,
      status: "labelling",
    });

    const points = fake.writes
      .filter((w) => w.table === "label_points")
      .flatMap((w) => w.rows as Array<Record<string, unknown>>);
    expect(points).toHaveLength(seed.points.length);
    expect(points.every((p) => p.session_id === "new-session")).toBe(true);
    expect(points.some((p) => "shots" in p)).toBe(false);

    const shots = fake.writes
      .filter((w) => w.table === "label_shots")
      .flatMap((w) => w.rows as Array<Record<string, unknown>>);
    const expected = seed.points.flatMap((p) =>
      p.shots.map((s) => [s.event_id, `point-${p.point_index}`]),
    );
    expect(shots.map((s) => [s.event_id, s.label_point_id])).toEqual(expected);
    expect(shots.every((s) => s.session_id === "new-session")).toBe(true);

    // Every inserted row carries its seed (the migration's `seed` jsonb).
    expect(points.map((p) => p.seed)).toEqual(seed.points.map((p) => p.seed));

    // The site's removal reaches the insert as the seed built it: set on the
    // strokes the derivation dropped, null on the rest, never absent.
    const seededShots = seed.points.flatMap((p) => p.shots);
    expect(shots.map((s) => s.site_removal)).toEqual(
      seededShots.map((s) => s.site_removal),
    );
    expect(shots.some((s) => s.site_removal === "hit_after_fault")).toBe(true);
    expect(shots.some((s) => s.site_removal === null)).toBe(true);
  });

  test("an open session is returned without re-seeding", async () => {
    const fake = fakeClient({ openSessionId: "open-session" });
    const result = await seedWith(fake);
    expect(result).toEqual({ sessionId: "open-session", existing: true });
    expect(fake.writes).toEqual([]);
    expect(fake.downloads()).toBe(0);
  });

  test("a submitted session holds the job too: it is returned, never seeded past", async () => {
    const fake = fakeClient({ openSessionId: "submitted-session" });
    const result = await seedWith(fake);
    expect(result).toEqual({ sessionId: "submitted-session", existing: true });
    expect(fake.writes).toEqual([]);
    // The lookup asks for both statuses label_sessions_one_open_per_job
    // counts, so a submitted session is found rather than tripping the index.
    const lookup = fake.lookups.find((l) => l.job_id === JOB_ID);
    expect(lookup?.status).toEqual(["labelling", "submitted"]);
    // Practice copies hold the job too, many at once; the lookup skips them.
    expect(lookup?.["not.kind"]).toBe("practice");
  });

  test("a published job is opened, never seeded again", async () => {
    // A fresh seed beside a published session would hold the match's one
    // open session (Send back refused) and could replace the labeller's
    // published work with the vendor's.
    const fake = fakeClient({ publishedSessionId: "published-session" });
    const result = await seedWith(fake);
    expect(result).toEqual({ sessionId: "published-session", existing: true });
    expect(fake.writes).toEqual([]);
    expect(fake.downloads()).toBe(0);
  });

  test("an open session wins over a published one", async () => {
    const fake = fakeClient({
      openSessionId: "open-session",
      publishedSessionId: "published-session",
    });
    expect(await seedWith(fake)).toEqual({
      sessionId: "open-session",
      existing: true,
    });
  });

  test("losing the insert race returns the winner's session", async () => {
    const fake = fakeClient({ raceSessionId: "raced-session" });
    const result = await seedWith(fake);
    expect(result).toEqual({ sessionId: "raced-session", existing: true });
    // The transcript it built is still cached: the winner's page reads it.
    expect(fake.writes.map((w) => w.table)).toEqual([
      "label_transcript_cache",
      "label_sessions",
    ]);
  });

  test("a failed shot insert deletes the half-seeded session", async () => {
    const fake = fakeClient({ failShots: true });
    const result = await seedWith(fake);
    expect(result).toEqual({
      error: expect.stringContaining("shots refused"),
    });
    const last = fake.writes[fake.writes.length - 1];
    expect(last).toMatchObject({
      table: "label_sessions",
      op: "delete",
      filters: { id: "new-session" },
    });
    expect(fake.writes.every((w) => w.table.startsWith("label_"))).toBe(true);
  });
});

test.describe("seedLabelSession", () => {
  test("refuses without an admin session, before any client is built", async () => {
    let clients = 0;
    const result = await seedLabelSession(JOB_ID, {
      requireLabelActor: async () => null,
      createAdminClient: () => {
        clients += 1;
        return fakeClient().supabase;
      },
    });
    expect(result).toEqual({ error: "Administrator access is required." });
    expect(clients).toBe(0);
  });

  test("refuses a labeller: only an admin opens a session", async () => {
    let clients = 0;
    const result = await seedLabelSession(JOB_ID, {
      requireLabelActor: async () => ({
        id: "labeller",
        kind: "labeller" as const,
      }),
      createAdminClient: () => {
        clients += 1;
        return fakeClient().supabase;
      },
    });
    expect(result).toEqual({ error: "Administrator access is required." });
    expect(clients).toBe(0);
  });

  test("refuses a malformed job id", async () => {
    const result = await seedLabelSession("not-a-uuid", {
      requireLabelActor: async () => ({ id: ADMIN_ID, kind: "admin" as const }),
      createAdminClient: () => fakeClient().supabase,
    });
    expect(result).toEqual({ error: "Invalid job id." });
  });

  test("names the admin as labeller", async () => {
    const fake = fakeClient();
    const result = await seedLabelSession(JOB_ID, {
      requireLabelActor: async () => ({ id: ADMIN_ID, kind: "admin" as const }),
      createAdminClient: () => fake.supabase,
    });
    expect(result).toEqual({ sessionId: "new-session", existing: false });
    const session = fake.writes.find((w) => w.table === "label_sessions")!
      .rows as Record<string, unknown>;
    expect(session.labeller).toBe(ADMIN_ID);
  });
});

test.describe("seedLabelSessionForJob and the entered score", () => {
  const TIEBREAK_RECORD = {
    player1: [SCORE.player1[0], SCORE.player1[1], 1],
    player2: [SCORE.player2[0], SCORE.player2[1], 0],
    player1_tiebreaks: [null, null, 10],
    player2_tiebreaks: [null, null, 8],
  };

  test("the match row's score and best_of reach the seed: a 1–0 deciding set with its points seeds as a match tiebreak", async () => {
    const fake = fakeClient({
      match: { ...MATCH, score: TIEBREAK_RECORD },
    });
    const result = await seedWith(fake);
    expect(result).toEqual({ sessionId: "new-session", existing: false });
    const rows = fake.writes
      .filter((w) => w.table === "label_points")
      .flatMap((w) => w.rows as Array<Record<string, unknown>>);
    const third = rows.filter((row) => row.set_number === 3);
    expect(third.length).toBeGreaterThan(2);
    expect(new Set(third.map((row) => row.game_type))).toEqual(
      new Set(["match_tiebreak"]),
    );
    expect(new Set(third.map((row) => row.game_number)).size).toBe(1);
    expect(
      rows
        .filter((row) => row.set_number !== 3)
        .every((row) => row.game_type === "game"),
    ).toBe(true);
    // One read of the match, as before: the transcript's own.
    expect(fake.reads.filter((t) => t === "matches")).toHaveLength(1);
  });

  test("best_of is read as labels-server's `readBestOf` reads it: a format without one is best of 3", async () => {
    const typesOf = async (format: unknown) => {
      const fake = fakeClient({
        match: {
          ...MATCH,
          score: TIEBREAK_RECORD,
          format: format as typeof MATCH.format,
        },
      });
      expect(await seedWith(fake)).toEqual({
        sessionId: "new-session",
        existing: false,
      });
      const rows = fake.writes
        .filter((w) => w.table === "label_points")
        .flatMap((w) => w.rows as Array<Record<string, unknown>>);
      return new Set(
        rows.filter((row) => row.set_number === 3).map((row) => row.game_type),
      );
    };
    // No `best_of`, a null format, a malformed one: 3, so set 3 decides.
    expect(await typesOf({ ad_scoring: true })).toEqual(
      new Set(["match_tiebreak"]),
    );
    expect(await typesOf(null)).toEqual(new Set(["match_tiebreak"]));
    expect(await typesOf({ best_of: "3" })).toEqual(
      new Set(["match_tiebreak"]),
    );
    // Best of 5: the third set is not the deciding one.
    expect(await typesOf({ best_of: 5 })).toEqual(new Set(["game"]));
  });
});
