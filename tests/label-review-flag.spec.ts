/**
 * The review flag (marks-state.ts `reviewFlag`): one flag per point, its
 * marks folded into six ordered items. Pure, so the fixtures are label rows
 * built by hand; no player names.
 */

import { expect, test } from "@playwright/test";
import {
  LABEL_MARK_META,
  type LabelMark,
  type LabelMarkCode,
  type LabelMarkParams,
  type LabelMarks,
  type LabelSuggestion,
} from "@/lib/services/labels/marks";
import { REVIEW_ITEM_QUESTION } from "@/lib/services/labels/marks-copy";
import { flagStopLabel, openFlags } from "@/lib/services/labels/flag-nav";
import { openReviewItems, reviewStep } from "@/lib/services/labels/review-step";
import {
  acceptAsIs,
  markSummary,
  REVIEW_ITEMS,
  reviewChip,
  reviewFlag,
  TICK_KEEPS_DATA_FROM,
  reviewItemQuestion,
  type ReviewFlag,
  type ReviewItem,
  type ReviewItemId,
} from "@/lib/services/labels/marks-state";
import {
  currentReviewItem,
  flaggedPlace,
  reviewItemTarget,
} from "@/lib/services/labels/review-target";
import type { LabelPoint, LabelShot } from "@/lib/services/labels/session";
import {
  hintDismissKey,
  pointEndedKey,
} from "@/lib/services/labels/suggestions";
import { labelPoint, labelShot } from "./fixtures/label-session";

function mark<C extends LabelMarkCode>(
  code: C,
  params: LabelMarkParams[C],
): LabelMark {
  const meta = LABEL_MARK_META[code];
  return { code, tier: meta.tier, scope: meta.scope, params } as LabelMark;
}

/** One mark of every code the flag can carry, with plain params. */
const SAMPLES: { [C in LabelMarkCode]: LabelMarkParams[C] } = {
  winner_disputed: { scoreWinner: "p2", lastStrokeWinner: "p1" },
  last_call_overruled: { vendorCall: "out", eventId: 7 },
  let_or_fault: {
    shotId: "s-serve",
    side: "deuce",
    gap: 9,
    likely: "let",
    why: "low",
  },
  last_ball_against_game: { shotId: "s9", call: "out", gameWinner: "p1" },
  last_shot_untracked: { eventId: 7 },
  net_by_trajectory: {},
  winner_to_error_by_bounce: { loser: "p1" },
  ending_suspect_line: {},
  second_serve_called_out: {},
  same_player_consecutive: { hitter: "p1" },
  reserve_after_in: {},
  service_court_repeat: { side: "deuce" },
  score_side_mismatch: { score: "0-15", expected: "ad", actual: "deuce" },
  tiebreak_score_off_six_all: {},
  result_type_unknown: {},
  serve_fault: {},
  shot_after_point_end: { shotId: "s1", after: ["s2"] },
  ending_stale: { ending: "error", endedBy: "p2", winner: "p1" },
  ending_contradicts_winner: {
    ending: "ace",
    endedBy: "p1",
    winner: "p2",
    server: "p1",
  },
  second_serve_as_first: { shotId: "s1" },
  last_landing_missing: {},
  last_shot_unresolved: {},
  first_serve_fault_alone: {},
  serve_in_landing_out: { shotId: "s1", landing: "out" },
  return_in_landing_out: { shotId: "s2", landing: "out" },
  serve_after_serve_in: { shotId: "s1" },
  hit_before_serve: { shotId: "s1", strokes: ["s2"] },
  first_serve_after_let: { shotId: "s1" },
  serves_from_both_sides: { shotId: "s1" },
  serve_by_receiver: { shotId: "s1", hitter: "p1", server: "p2" },
  placement_missing: { shotId: "s1", stroke: "serve", missing: "landing" },
  groundstroke_at_net: { shotId: "s-5", stroke: "forehand" },
  pick_winner: {},
  net_hit_contradicts_height: {},
  phantom_strokes_dropped: { eventIds: [41], hitter: "p2" },
  winner_guessed: {},
  score_frozen: {},
  segment_proposal_differs: {
    proposedGame: 4,
    proposedServer: "p2",
    mergedWith: null,
    systemic: false,
  },
  out_ball_rally_continued: { nextHitter: "p1" },
  geometry_discarded: {},
};

const sample = <C extends LabelMarkCode>(code: C) => mark(code, SAMPLES[code]);

const marksOf = (
  points: Record<string, LabelMark[]>,
  shots: Record<string, LabelMark[]> = {},
  suggestions: LabelSuggestion[] = [],
): LabelMarks => ({ points, shots, suggestions, serveSides: {} });

const POINT = "pt";

/** A point with no strokes: nothing is read live off its rows. */
const point = (over: Partial<LabelPoint> = {}): LabelPoint =>
  labelPoint(POINT, 0, over);

/** A kept forehand by p1, its seed what it holds. */
const forehand = (over: Partial<LabelShot> = {}): LabelShot => {
  const shot = labelShot("s1", POINT, {
    eventId: 7,
    hitter: "p1",
    stroke: "forehand",
    result: "in",
    // Placed, so no fixture carries "Shot placement" unless a test asks.
    contactX: 0,
    contactY: 1,
    videoTime: 10,
    ...over,
  });
  return {
    ...shot,
    seed: {
      hitter: shot.hitter,
      stroke: shot.stroke,
      result: shot.result,
      spin: shot.spin,
      contact_x: shot.contactX,
      contact_y: shot.contactY,
      landing_x: shot.landingX,
      landing_y: shot.landingY,
      video_time: shot.videoTime,
    },
  };
};

/** A point ending on p1's forehand in: a winner, the ending in step with it. */
const wonOnForehand = (over: Partial<LabelPoint> = {}): LabelPoint =>
  point({
    winner: "p1",
    ending: "winner",
    endedBy: "p1",
    shots: [forehand({ landingX: 2, landingY: 20 })],
    ...over,
  });

/** The flag of `own` marks on a bare point, or on `p` when given. */
const flagOf = (
  own: LabelMark[],
  p: LabelPoint = point(),
  marks: LabelMarks = marksOf({ [p.id]: own }),
): ReviewFlag | null => reviewFlag(p, marks, [p]);

const ids = (flag: ReviewFlag | null) => flag?.items.map((item) => item.id);
const codes = (flag: ReviewFlag | null, id: number) =>
  flag?.items
    .find((item) => item.id === id)
    ?.members.map((member) => member.mark.code);

const CHECKED_AT = "2026-10-15T12:00:00.000Z";

test.describe("a Volley? question beside an amber question", () => {
  // p1's forehand from 4 m off the net, still as the vendor typed it.
  const atNet = wonOnForehand({
    shots: [
      forehand({
        id: "a",
        eventId: 8,
        videoTime: 1,
        contactY: 11.885 - 4,
        landingX: 1,
        landingY: 18,
      }),
      forehand({
        id: "b",
        eventId: 9,
        videoTime: 2,
        landingX: 2,
        landingY: 20,
      }),
    ],
  });
  const amber = marksOf({ [POINT]: [sample("pick_winner")] });
  const names = { p1: "Ann", p2: "Bea" };

  test("item 8 is grey, off the amber chip, and waits behind it in the list", () => {
    const flag = reviewFlag(atNet, amber, [atNet])!;
    expect(ids(flag)).toEqual([5, 8]);
    expect(flag.items.find((item) => item.id === 8)!.tone).toBe("data");
    expect(reviewChip(flag)!.open.map((item) => item.id)).toEqual([5]);
    expect(
      openFlags([atNet], amber).map((f) => [
        f.data,
        f.items.map((item) => item.id),
      ]),
    ).toEqual([[false, [5]]]);
    // Check match counts each, so its rule still lists both.
    expect(openFlags([atNet], amber, "score").map((f) => f.data)).toEqual([
      false,
      true,
    ]);
    // The amber question gone, the point moves to the grey list.
    expect(
      openFlags([atNet], marksOf({ [POINT]: [] })).map((f) => [
        f.data,
        f.items.map((item) => item.id),
      ]),
    ).toEqual([[true, [8]]]);
  });

  test("on the earlier stroke it is asked first, with a one-click volley", () => {
    const asked = reviewStep(atNet, amber, [atNet], names, true)!;
    expect(asked.item.id).toBe(8);
    expect(asked.target.shotId).toBe("a");
    const volley = asked.answers.find((a) => a.id === "volley-forehand")!;
    expect(volley.label).toBe("Forehand volley");
    expect(asked.answers.some((a) => a.id === "volley-backhand")).toBe(true);
    // The stroke made a volley, and the question stored as answered.
    expect(volley.writes).toEqual([
      { write: "dismiss", keys: ["volley:a"] },
      { write: "shot", shotId: "a", patch: { stroke: "forehand_volley" } },
    ]);
  });

  test("answered or retyped, it is not asked", () => {
    const dismissed = { ...atNet, dismissed: ["volley:a"] };
    expect(ids(reviewFlag(dismissed, amber, [dismissed]))).toEqual([5]);
    const retyped = {
      ...atNet,
      shots: atNet.shots.map((shot) =>
        shot.id === "a"
          ? { ...shot, stroke: "forehand_volley" as const }
          : shot,
      ),
    };
    expect(ids(reviewFlag(retyped, amber, [retyped]))).toEqual([5]);
  });
});

test.describe("a placement gap beside an amber question", () => {
  const gapped = wonOnForehand({
    shots: [
      forehand({ id: "a", eventId: 8, videoTime: 1 }),
      forehand({
        id: "b",
        eventId: 9,
        videoTime: 2,
        landingX: 2,
        landingY: 20,
      }),
    ],
  });
  const amber = marksOf({ [POINT]: [sample("pick_winner")] });

  test("the chip asks the amber question alone", () => {
    const chip = reviewChip(reviewFlag(gapped, amber, [gapped])!)!;
    expect(chip.tone).toBe("score");
    expect(chip.text).toBe(REVIEW_ITEM_QUESTION[5]);
    expect(chip.open.map((item) => item.id)).toEqual([5]);
  });

  test("the point is in one list, the amber one, while its amber question is open", () => {
    expect(
      openFlags([gapped], amber).map((flag) => [
        flag.data,
        flag.items.map((item) => item.id),
      ]),
    ).toEqual([[false, [5]]]);
  });

  test("the gap on the first stroke is asked, and then the amber question on the last", () => {
    const names = { p1: "Ann", p2: "Bea" };
    const asked = reviewStep(gapped, amber, [gapped], names, true)!;
    expect(asked.item.id).toBe(7);
    expect(asked.target.shotId).toBe("a");
    expect(asked.then).toBe("Then: pick the winner");
    // With the gap answered, the amber question is next.
    const placed = {
      ...gapped,
      dismissed: ["placement:a"],
    };
    expect(reviewStep(placed, amber, [placed], names, true)!.item.id).toBe(5);
  });

  test("a settled amber question the queue still asks waits its turn", () => {
    const names = { p1: "Ann", p2: "Bea" };
    // An edit has settled the counted mark, so the flag now reads grey.
    const edited = { ...gapped, status: "edited" as const };
    expect(reviewFlag(edited, amber, [edited])!.tone).toBe("data");
    // With nothing queued it is grey alone; with item 5 queued the gap still
    // comes first, and the court and the panel read the same step.
    expect(
      reviewStep(edited, amber, [edited], names, true, [5, 7])!.item.id,
    ).toBe(7);
  });

  test("an amber question on an earlier stroke stays ahead of the gap", () => {
    const names = { p1: "Ann", p2: "Bea" };
    const placed = { landingX: 2, landingY: 20 };
    // The game and serve order question is on the first stroke, the gap on
    // the second.
    const middle = wonOnForehand({
      shots: [
        forehand({ id: "a", eventId: 8, videoTime: 1, ...placed }),
        forehand({ id: "b", eventId: 9, videoTime: 2 }),
        forehand({ id: "c", eventId: 10, videoTime: 3, ...placed }),
      ],
    });
    const order = marksOf({ [POINT]: [sample("score_side_mismatch")] });
    expect(
      openReviewItems(middle, order, [middle]).map((item) => [
        item.id,
        item.tone,
      ]),
    ).toEqual([
      [6, "score"],
      [7, "data"],
    ]);
    const asked = reviewStep(middle, order, [middle], names, true)!;
    expect([asked.item.id, asked.target.shotId]).toEqual([6, "a"]);
  });

  test("with nothing amber it is one grey flag, and the chip asks it", () => {
    const none = marksOf({});
    expect(
      openFlags([gapped], none).map((flag) => [
        flag.data,
        flag.items.map((item) => item.id),
      ]),
    ).toEqual([[true, [7]]]);
    expect(reviewChip(reviewFlag(gapped, none, [gapped])!)!.text).toBe(
      REVIEW_ITEM_QUESTION[7],
    );
  });

  test("a stroke missing only its contact is asked as Contact point", () => {
    const hitOnly = wonOnForehand({
      shots: [
        forehand({
          id: "a",
          eventId: 8,
          videoTime: 1,
          contactX: null,
          contactY: null,
          landingX: 2,
          landingY: 20,
        }),
        forehand({
          id: "b",
          eventId: 9,
          videoTime: 2,
          landingX: 2,
          landingY: 20,
        }),
      ],
    });
    const none = marksOf({});
    expect(reviewChip(reviewFlag(hitOnly, none, [hitOnly])!)!.text).toBe(
      "Contact point",
    );
    expect(openFlags([hitOnly], none).map(flagStopLabel)).toEqual([
      "Contact point",
    ]);
  });
});

test.describe("the item table", () => {
  test("eight items in id order, each with its question and its codes", () => {
    expect(REVIEW_ITEMS.map((item) => item.id)).toEqual([
      1, 2, 3, 4, 5, 6, 7, 8,
    ]);
    for (const item of REVIEW_ITEMS) {
      expect(item.question).toBe(REVIEW_ITEM_QUESTION[item.id]);
    }
    expect(REVIEW_ITEMS.map((item) => [...item.codes])).toEqual([
      ["same_player_consecutive"],
      ["shot_after_point_end", "last_shot_untracked"],
      [
        "let_or_fault",
        "second_serve_as_first",
        "first_serve_after_let",
        "hit_before_serve",
        "first_serve_fault_alone",
        "serve_by_receiver",
        "second_serve_called_out",
        "serve_in_landing_out",
        "serve_after_serve_in",
        "serves_from_both_sides",
      ],
      [
        "last_call_overruled",
        "last_ball_against_game",
        "net_by_trajectory",
        "winner_disputed",
        "ending_suspect_line",
        "ending_stale",
        "ending_contradicts_winner",
        "last_landing_missing",
        "last_shot_unresolved",
        "result_type_unknown",
      ],
      ["pick_winner", "winner_guessed"],
      [
        "score_side_mismatch",
        "service_court_repeat",
        "tiebreak_score_off_six_all",
        "segment_proposal_differs",
      ],
      ["placement_missing", "return_in_landing_out"],
      ["groundstroke_at_net"],
    ]);
  });

  test("every count and hint code belongs to exactly one item; no hidden one does", () => {
    const owners = (code: LabelMarkCode) =>
      REVIEW_ITEMS.filter((item) => item.codes.includes(code)).length;
    for (const [code, meta] of Object.entries(LABEL_MARK_META)) {
      expect(owners(code as LabelMarkCode), code).toBe(
        meta.tier === "hidden" ? 0 : 1,
      );
    }
  });
});

test.describe("the flag", () => {
  test("a deleted point, or one with nothing to ask, has none", () => {
    expect(flagOf([])).toBeNull();
    expect(
      flagOf([sample("winner_disputed")], point({ status: "deleted" })),
    ).toBeNull();
    // A hidden mark is never a member.
    expect(flagOf([sample("phantom_strokes_dropped")])).toBeNull();
  });

  test("items come in id order and only where a member raised them", () => {
    const flag = flagOf([
      sample("score_side_mismatch"),
      sample("winner_disputed"),
      sample("same_player_consecutive"),
    ]);
    expect(ids(flag)).toEqual([1, 4, 6]);
    expect(flag?.items.map((item) => item.question)).toEqual([
      "Missing shot?",
      "How did the last ball end?",
      "Right game and server?",
    ]);
  });

  test("count marks are gathered off the point and its live strokes, hints off the last one", () => {
    const p = wonOnForehand({
      shots: [
        forehand({ id: "s0", eventId: 6, videoTime: 5, status: "deleted" }),
        forehand({ landingX: 2, landingY: 20 }),
      ],
    });
    const flag = reviewFlag(
      p,
      marksOf(
        { [POINT]: [sample("pick_winner")] },
        {
          s0: [sample("winner_disputed")],
          s1: [sample("last_shot_unresolved"), sample("ending_suspect_line")],
        },
      ),
      [p],
    );
    expect(ids(flag)).toEqual([4, 5]);
    // The deleted stroke's mark is not read; the hint on the last one is.
    expect(codes(flag, 4)).toEqual([
      "last_shot_unresolved",
      "ending_suspect_line",
    ]);
  });

  test("a dismissed hint is not a member; a live row read is", () => {
    const dismissed = flagOf(
      [sample("ending_suspect_line"), sample("result_type_unknown")],
      point({ dismissed: [hintDismissKey("ending_suspect_line")] }),
    );
    expect(codes(dismissed, 4)).toEqual(["result_type_unknown"]);
    // The last stroke has no landing placed: read off the rows, not stored.
    const unplaced = wonOnForehand({ shots: [forehand()] });
    const flag = reviewFlag(unplaced, marksOf({}), [unplaced]);
    expect(codes(flag, 4)).toEqual(["last_landing_missing"]);
    expect(flag?.items[0].members[0].state).toBe("open");
  });

  test('a hidden "Net or out?" is never a member, with or without "Was the last ball in?"', () => {
    const p = wonOnForehand();
    const netHit = { s1: [sample("net_hit_contradicts_height")] };
    expect(reviewFlag(p, marksOf({}, netHit), [p])).toBeNull();
    const answered = marksOf(
      { [POINT]: [sample("last_call_overruled")] },
      netHit,
    );
    expect(codes(reviewFlag(p, answered, [p]), 4)).toEqual([
      "last_call_overruled",
    ]);
  });

  test("each member keeps the key its Dismiss stores", () => {
    const flag = flagOf([
      sample("same_player_consecutive"),
      sample("ending_suspect_line"),
      sample("service_court_repeat"),
    ]);
    const extra = flagOf([sample("shot_after_point_end")]);
    const keys = Object.fromEntries(
      [...flag!.items, ...extra!.items].flatMap((item) =>
        item.members.map((member) => [member.mark.code, member.dismissKey]),
      ),
    );
    expect(keys).toEqual({
      same_player_consecutive: undefined,
      shot_after_point_end: pointEndedKey("s1"),
      ending_suspect_line: hintDismissKey("ending_suspect_line"),
      service_court_repeat: "missing_point",
    });
  });
});

test.describe("one question about the end of a point (2026-12-24)", () => {
  const extra = sample("last_shot_untracked");
  const winner = sample("winner_disputed");

  test("an extra shot is asked before the last ball, in its tone, which comes back once that is answered", () => {
    const flag = flagOf([extra, winner])!;
    expect(ids(flag)).toEqual([2]);
    expect(flag.items[0].tone).toBe("score");
    expect(reviewChip(flag)!.text).toBe(REVIEW_ITEM_QUESTION[2]);
    // A grey last ball leaves it grey.
    expect(flagOf([extra, sample("ending_suspect_line")])!.tone).toBe("data");
    // "No, it is a shot": the last ball is the question again, still amber.
    const kept = point({ dismissed: [hintDismissKey("last_shot_untracked")] });
    const after = flagOf([extra, winner], kept)!;
    expect(after.items.map((item) => [item.id, item.state])).toEqual([
      [2, "dismissed"],
      [4, "open"],
    ]);
    expect(after.tone).toBe("score");
  });

  test("Check match's rule keeps both", () => {
    const marks = marksOf({ [POINT]: [extra, winner] });
    const p = point();
    expect(ids(reviewFlag(p, marks, [p], "score"))).toEqual([2, 4]);
  });

  test("a guessed winner alone is a grey flag: Publish lists it, so the lists do too", () => {
    const flag = flagOf([sample("winner_guessed")])!;
    expect(flag.demoted).toBe(false);
    expect(flag.tone).toBe("data");
    expect(ids(flag)).toEqual([5]);
    expect(reviewChip(flag)).not.toBeNull();
  });

  test("every counted mark Publish lists is in a flag list first", () => {
    for (const code of Object.keys(LABEL_MARK_META) as LabelMarkCode[]) {
      if (LABEL_MARK_META[code].tier !== "count") continue;
      const p = point();
      const marks = marksOf({ [POINT]: [sample(code)] });
      expect(openFlags([p], marks).length > 0, code).toBe(
        markSummary([p], marks).open > 0,
      );
    }
  });
});

test.describe("tone", () => {
  const tone = (flag: ReviewFlag | null, id: number) =>
    flag?.items.find((item) => item.id === id)?.tone;

  test("item 1 is never amber, wherever the gap sits (2026-12-07)", () => {
    const shots = ["a", "b", "c", "d", "e"].map((id, i) =>
      labelShot(id, POINT, { videoTime: i }),
    );
    const p = wonOnForehand({ shots });
    const slot = (afterShotId: string): LabelSuggestion => ({
      kind: "missing_shot",
      key: "missing_shot:1",
      pointId: POINT,
      afterShotId,
      hitter: "p2",
      videoTime: null,
    });
    const own = { [POINT]: [sample("same_player_consecutive")] };
    expect(tone(reviewFlag(p, marksOf(own, {}, [slot("a")]), [p]), 1)).toBe(
      "data",
    );
    // Among the rally's last three strokes: amber until 2026-12-07.
    expect(tone(reviewFlag(p, marksOf(own, {}, [slot("c")]), [p]), 1)).toBe(
      "data",
    );
  });

  test("item 2 is never amber; a serve replayed after one in is the serves' question, grey too", () => {
    expect(tone(flagOf([sample("shot_after_point_end")]), 2)).toBe("data");
    expect(tone(flagOf([sample("last_shot_untracked")]), 2)).toBe("data");
    const serves = flagOf([
      sample("serve_after_serve_in"),
      sample("reserve_after_in"),
    ]);
    expect(serves?.items.map((i) => i.id)).toEqual([3]);
    expect(tone(serves, 3)).toBe("data");
  });

  test("item 3 is amber only for a let in question, a fault alone, a serve by the receiver or from both sides", () => {
    expect(tone(flagOf([sample("second_serve_as_first")]), 3)).toBe("data");
    expect(tone(flagOf([sample("serve_in_landing_out")]), 3)).toBe("data");
    expect(tone(flagOf([sample("second_serve_called_out")]), 3)).toBe("data");
    expect(tone(flagOf([sample("first_serve_fault_alone")]), 3)).toBe("score");
    expect(tone(flagOf([sample("serve_by_receiver")]), 3)).toBe("score");
    // Two points in one rally is a point missing from the score.
    expect(tone(flagOf([sample("serves_from_both_sides")]), 3)).toBe("score");
  });

  test("item 4 is amber with the last ball's call in doubt or a contradicted winner, else grey", () => {
    expect(tone(flagOf([sample("ending_suspect_line")]), 4)).toBe("data");
    expect(
      tone(
        flagOf([sample("ending_suspect_line"), sample("winner_disputed")]),
        4,
      ),
    ).toBe("score");
    // The strokes say p1 lost the point on an error; the point says p1 won.
    const contradicted = point({
      winner: "p1",
      ending: "error",
      endedBy: "p1",
      shots: [forehand({ result: "out", landingX: 2, landingY: 30 })],
    });
    const flag = reviewFlag(contradicted, marksOf({}), [contradicted]);
    expect(codes(flag, 4)).toEqual(["ending_stale"]);
    expect(tone(flag, 4)).toBe("score");
  });

  test("item 6 is grey for a match-wide Game cut differs", () => {
    const systemic = {
      ...sample("segment_proposal_differs"),
      params: { ...SAMPLES.segment_proposal_differs, systemic: true },
    } as LabelMark;
    expect(tone(flagOf([systemic]), 6)).toBe("data");
    // A serve from the wrong side beside it still makes the item amber.
    expect(tone(flagOf([systemic, sample("score_side_mismatch")]), 6)).toBe(
      "score",
    );
  });

  test("Serve replayed is hidden: no item asks it (2026-12-07)", () => {
    expect(LABEL_MARK_META.reserve_after_in.tier).toBe("hidden");
    expect(flagOf([sample("reserve_after_in")])).toBeNull();
  });

  test("item 6 is amber for the serve-side marks alone (2026-11-19)", () => {
    expect(tone(flagOf([sample("score_side_mismatch")]), 6)).toBe("score");
    expect(tone(flagOf([sample("service_court_repeat")]), 6)).toBe("score");
    expect(flagOf([sample("service_court_repeat")])?.tone).toBe("score");
    // A match-wide game cut stays grey alone, but not beside one of them.
    const systemic = {
      ...sample("segment_proposal_differs"),
      params: { ...SAMPLES.segment_proposal_differs, systemic: true },
    } as LabelMark;
    expect(tone(flagOf([systemic]), 6)).toBe("data");
    expect(tone(flagOf([systemic, sample("service_court_repeat")]), 6)).toBe(
      "score",
    );
  });

  test("item 5 is amber with nobody named; a guess, a game cut and a tiebreak score are grey", () => {
    expect(tone(flagOf([sample("winner_guessed")]), 5)).toBe("data");
    expect(tone(flagOf([sample("pick_winner")]), 5)).toBe("score");
    expect(tone(flagOf([sample("segment_proposal_differs")]), 6)).toBe("data");
    expect(tone(flagOf([sample("tiebreak_score_off_six_all")]), 6)).toBe(
      "data",
    );
  });

  test("Check match's rule still asks all that can move the score", () => {
    for (const code of [
      "winner_guessed",
      "second_serve_called_out",
      "segment_proposal_differs",
      "tiebreak_score_off_six_all",
    ] as const) {
      const p = point({});
      const marks = marksOf({ [POINT]: [sample(code)] });
      expect(reviewFlag(p, marks, [p], "score")?.tone, code).toBe("score");
      expect(
        openFlags([p], marks, "score").some((flag) => !flag.data),
        code,
      ).toBe(true);
    }
  });

  test("the flag is amber if any item is", () => {
    expect(flagOf([sample("same_player_consecutive")])?.tone).toBe("data");
    expect(
      flagOf([sample("same_player_consecutive"), sample("pick_winner")])?.tone,
    ).toBe("score");
  });

  test("a tone speaks for what is open: an answered amber question leaves a grey one grey", () => {
    // The winner settled by an edit; the grey serve hint is still open.
    const across = flagOf(
      [sample("pick_winner"), sample("serve_in_landing_out")],
      point({ status: "edited" }),
    );
    expect(across?.items.map((item) => [item.id, item.state])).toEqual([
      [3, "open"],
      [5, "settled"],
    ]);
    expect(across?.tone).toBe("data");

    // Inside item 4: "Check the ending" settled, "Close to the line" open —
    // grey, and one of the demoted signatures.
    const within = flagOf(
      [sample("winner_disputed"), sample("ending_suspect_line")],
      point({ status: "edited" }),
    );
    expect(tone(within, 4)).toBe("data");
    expect(within?.tone).toBe("data");
    expect(within?.demoted).toBe(true);

    // With nothing open, the tone is every item's again.
    const settled = flagOf(
      [sample("pick_winner")],
      point({ status: "edited" }),
    );
    expect(settled?.state).toBe("settled");
    expect(settled?.tone).toBe("score");
  });
});

test.describe("state", () => {
  test("an item is as open as its most open member, the flag as its most open item", () => {
    // "Same side twice" dismissed through its slot; the score mark still open.
    const dismissed = flagOf(
      [sample("service_court_repeat"), sample("score_side_mismatch")],
      point({ dismissed: ["missing_point"] }),
    );
    expect(dismissed?.items[0].members.map((member) => member.state)).toEqual([
      "dismissed",
      "open",
    ]);
    expect(dismissed?.items[0].state).toBe("open");

    // An edit settles the counted ending mark; the hint beside it, read live
    // off the rows, is still open, and so is the item.
    const edited = flagOf(
      [sample("winner_disputed"), sample("ending_suspect_line")],
      point({ status: "edited" }),
    );
    expect(edited?.items[0].members.map((member) => member.state)).toEqual([
      "settled",
      "open",
    ]);
    expect(edited?.items[0].state).toBe("open");

    // Across items: item 6 dismissed, item 4 open — the flag is open.
    const across = flagOf(
      [sample("service_court_repeat"), sample("ending_suspect_line")],
      point({ dismissed: ["missing_point"] }),
    );
    expect(across?.items.map((item) => [item.id, item.state])).toEqual([
      [4, "open"],
      [6, "dismissed"],
    ]);
    expect(across?.state).toBe("open");

    const settled = flagOf(
      [sample("winner_disputed")],
      point({ status: "edited" }),
    );
    expect(settled?.state).toBe("settled");
  });

  test("answering the last ball settles the vendor-ball marks, not the row-read ones", () => {
    // "Close to the line" settles as a hint on the answer; "Ending unknown",
    // counted, settles on the edit as every counted mark does.
    const vendorHints = [
      sample("ending_suspect_line"),
      sample("result_type_unknown"),
    ];
    const statesOf = (p: LabelPoint) =>
      reviewFlag(p, marksOf({ [POINT]: vendorHints }), [p])?.items.find(
        (item) => item.id === 4,
      );
    // Untouched: every hint still asks.
    const untouched = statesOf(wonOnForehand());
    expect(untouched?.state).toBe("open");

    // The last ball's call edited: both settle and the question closes.
    const edited = wonOnForehand({
      winner: "p2",
      ending: "error",
      endedBy: "p1",
      shots: [
        {
          ...forehand({ landingX: 2, landingY: 20 }),
          result: "out",
          status: "edited",
        },
      ],
    });
    const item = statesOf(edited);
    expect(
      item?.members
        .filter((m) => vendorHints.some((h) => h.code === m.mark.code))
        .map((m) => m.state),
    ).toEqual(["settled", "settled"]);

    // A dead-ball tail cut after the last ball answers it too.
    const tail = wonOnForehand({
      shots: [
        forehand({ landingX: 2, landingY: 20 }),
        labelShot("s2", POINT, {
          eventId: 8,
          hitter: "p2",
          stroke: "forehand",
          videoTime: 11,
          status: "deleted",
          deleteReason: "dead_ball_after_point",
        }),
      ],
    });
    expect(statesOf(tail)?.state).toBe("settled");

    // "No landing on the last shot" is read off the rows: an edit that leaves
    // the landing empty has not answered it.
    const unplaced = wonOnForehand({
      shots: [
        {
          ...forehand({ landingX: null, landingY: null }),
          result: "in",
          spin: "topspin",
          status: "edited",
        },
      ],
    });
    const open = statesOf(unplaced)?.members.filter((m) => m.state === "open");
    expect(open?.map((m) => m.mark.code)).toEqual(["last_landing_missing"]);
  });

  test("a checked point's flag is not open unless its winner is contradicted", () => {
    const checked = flagOf(
      [sample("winner_disputed"), sample("ending_suspect_line")],
      point({ checkedAt: CHECKED_AT }),
    );
    expect(checked?.items[0].members.map((member) => member.state)).toEqual([
      "checked-as-is",
      "checked-as-is",
    ]);
    expect(checked?.state).toBe("checked-as-is");

    const contradicted = point({
      checkedAt: CHECKED_AT,
      winner: "p1",
      ending: "error",
      endedBy: "p1",
      shots: [forehand({ result: "out", landingX: 2, landingY: 30 })],
    });
    const flag = reviewFlag(
      contradicted,
      marksOf({ [POINT]: [sample("ending_suspect_line")] }),
      [contradicted],
    );
    expect(
      flag?.items[0].members.map((member) => [member.mark.code, member.state]),
    ).toEqual([
      ["ending_suspect_line", "checked-as-is"],
      ["ending_stale", "open"],
    ]);
    expect(flag?.state).toBe("open");
    expect(flag?.tone).toBe("score");
  });

  test.describe("Ending and winner disagree", () => {
    const NAMES = { p1: "Ace", p2: "Goodman" };
    // The strokes derive this very service winner, so "Different ending?" has
    // nothing to say; the point names the returner as its server.
    const returnMissed = () =>
      point({
        checkedAt: CHECKED_AT,
        server: "p1",
        winner: "p2",
        ending: "service_winner",
        endedBy: "p1",
        shots: [
          forehand({
            id: "s-serve",
            hitter: "p2",
            stroke: "first_serve",
            result: "in",
            videoTime: 1,
          }),
          forehand({
            id: "s-return",
            hitter: "p1",
            result: "net",
            landingX: 2,
            landingY: 12,
            videoTime: 2,
          }),
        ],
      });
    const members = (flag: ReviewFlag | null) =>
      flag?.items.flatMap((item) =>
        item.members.map((member) => [member.mark.code, member.state]),
      );

    test("a checked point gets an open grey question where the strokes agree with the ending", () => {
      const p = returnMissed();
      const flag = reviewFlag(p, marksOf({}), [p]);
      expect(members(flag)).toContainEqual([
        "ending_contradicts_winner",
        "open",
      ]);
      expect(members(flag)?.some(([code]) => code === "ending_stale")).toBe(
        false,
      );
      expect(flag?.state).toBe("open");
      // Grey: the winner, and so the score, is right.
      expect(flag?.tone).toBe("data");
      expect(flag?.demoted).toBe(false);
      expect(reviewChip(flag!)?.tone).toBe("data");
      // In the rail's list and the grey jump, as an open flag.
      expect(openFlags([p], marksOf({}))[0]).toMatchObject({ data: true });
    });

    test("a tick that closes the amber question it waited behind still leaves it open", () => {
      const doubted = marksOf({
        [POINT]: [sample("last_shot_untracked"), sample("result_type_unknown")],
      });
      const p = returnMissed();
      const read = (checkedAt: string | null) => {
        const q = { ...p, checkedAt };
        return reviewFlag(q, doubted, [q])!
          .items.filter(
            // The rally's landings are asked about on their own (item 7).
            (item) => item.state === "open" && item.id !== 7,
          )
          .map((item) => [item.id, item.tone]);
      };
      expect(read(null)).toEqual([[2, "score"]]);
      expect(read(TICK_KEEPS_DATA_FROM)).toEqual([[4, "data"]]);
    });

    test("a stored winner or error is asked about with no strokes to read", () => {
      const noStrokes = point({
        checkedAt: CHECKED_AT,
        winner: "p2",
        ending: "winner",
        endedBy: "p1",
        shots: [],
      });
      expect(members(reviewFlag(noStrokes, marksOf({}), [noStrokes]))).toEqual([
        ["ending_contradicts_winner", "open"],
      ]);
    });

    test("it never doubles “Different ending?”, and nothing is asked of an ending that fits", () => {
      const stale = point({
        checkedAt: CHECKED_AT,
        winner: "p2",
        ending: "winner",
        endedBy: "p1",
        shots: [forehand({ result: "net", landingX: 2, landingY: 12 })],
      });
      expect(members(reviewFlag(stale, marksOf({}), [stale]))).toEqual([
        ["ending_stale", "open"],
      ]);
      const fits = { ...returnMissed(), server: "p2" as const };
      expect(
        members(reviewFlag(fits, marksOf({}), [fits]))?.some(
          ([code]) => code === "ending_contradicts_winner",
        ) ?? false,
      ).toBe(false);
    });

    test("a Dismiss closes it, for the labeller who has looked", () => {
      const p = {
        ...returnMissed(),
        dismissed: ["hint:ending_contradicts_winner"],
      };
      expect(
        members(reviewFlag(p, marksOf({}), [p]))?.some(
          ([code]) => code === "ending_contradicts_winner",
        ) ?? false,
      ).toBe(false);
    });

    test("the step says what disagrees and offers no last-ball answer that cannot fix it", () => {
      const p = returnMissed();
      const step = reviewStep(p, marksOf({}), [p], NAMES, true);
      expect(step?.question).toBe("Ending and winner disagree");
      expect(step?.explanation).toContain(
        "a service winner, but Goodman won it and Ace served",
      );
      const answers = step?.answers ?? [];
      expect(answers.map((answer) => answer.id)).toEqual(["dismiss"]);
      expect(answers[0].writes).toEqual([
        { write: "dismiss", keys: ["hint:ending_contradicts_winner"] },
      ]);
    });
  });

  test("an answered call does not name what is still asked beside it", () => {
    const item = (call: "open" | "settled") => ({
      id: 4 as const,
      question: "How did the last ball end?",
      members: [
        { mark: sample("last_call_overruled"), state: call },
        { mark: sample("ending_stale"), state: "open" as const },
      ],
    });
    expect(reviewItemQuestion(item("open"))).toBe("Was the last ball out?");
    expect(reviewItemQuestion(item("settled"))).toBe(
      "How did the last ball end?",
    );
  });

  test("a checked point stays open while its ending cannot be true of its winner", () => {
    const stale = point({
      checkedAt: CHECKED_AT,
      winner: "p2",
      ending: "winner",
      endedBy: "p1",
      shots: [forehand({ result: "net", landingX: 2, landingY: 12 })],
    });
    const flag = reviewFlag(stale, marksOf({}), [stale]);
    expect(
      flag?.items[0].members.map((member) => [member.mark.code, member.state]),
    ).toEqual([["ending_stale", "open"]]);
    // Grey: the winner, and so the score, is right.
    expect(flag?.tone).toBe("data");

    // A hand-set ending that fits its winner still reads as checked.
    const handSet = { ...stale, endedBy: "p2" as const };
    const fits = reviewFlag(handSet, marksOf({}), [handSet]);
    expect(fits?.state).toBe("checked-as-is");
  });
});

test.describe("demoted", () => {
  const hints = (...list: LabelMarkCode[]) =>
    flagOf(list.map((code) => sample(code)));

  test("a grey flag open on item 4 alone with the one signature", () => {
    for (const signature of [["ending_suspect_line"]] as LabelMarkCode[][]) {
      const flag = hints(...signature);
      expect(flag?.tone, signature.join("+")).toBe("data");
      expect(flag?.state, signature.join("+")).toBe("open");
      expect(flag?.demoted, signature.join("+")).toBe(true);
    }
  });

  test("its neighbours are kept", () => {
    // "Close to the line" with the last landing unplaced.
    const unplaced = wonOnForehand({ shots: [forehand()] });
    const withLanding = reviewFlag(
      unplaced,
      marksOf({ [POINT]: [sample("ending_suspect_line")] }),
      [unplaced],
    );
    expect(codes(withLanding, 4)).toEqual([
      "ending_suspect_line",
      "last_landing_missing",
    ]);
    expect(withLanding?.tone).toBe("data");
    expect(withLanding?.demoted).toBe(false);

    // A "Then:" line under the question keeps it.
    expect(hints("ending_suspect_line", "ending_stale")?.demoted).toBe(false);

    // Any other item open keeps it, grey or not.
    const twoItems = hints("ending_suspect_line", "same_player_consecutive");
    expect(twoItems?.tone).toBe("data");
    expect(twoItems?.demoted).toBe(false);

    // An amber flag is never demoted.
    expect(hints("ending_suspect_line", "winner_disputed")?.demoted).toBe(
      false,
    );
  });

  test("a signature whose item 4 is the only open item, the rest settled, still demotes", () => {
    // The edit settles "Missing shot?" (grey, with no slot near the end);
    // the hint under item 4 is read live off the rows and stays open.
    const flag = flagOf(
      [sample("same_player_consecutive"), sample("ending_suspect_line")],
      point({ status: "edited" }),
    );
    expect(flag?.items.map((item) => [item.id, item.state])).toEqual([
      [1, "settled"],
      [4, "open"],
    ]);
    expect(flag?.demoted).toBe(true);
  });
});

test.describe("currentReviewItem", () => {
  const item = (id: ReviewItemId, state: ReviewItem["state"]): ReviewItem => ({
    id,
    question: REVIEW_ITEM_QUESTION[id],
    tone: "score",
    state,
    members: [{ mark: sample("winner_disputed"), state }],
  });
  const flag = (demoted: boolean, ...items: ReviewItem[]): ReviewFlag => ({
    tone: "data",
    state: "open",
    items,
    demoted,
  });

  test("the first open item in id order; none open, or no flag, is none", () => {
    expect(
      currentReviewItem(
        flag(false, item(1, "settled"), item(3, "open"), item(4, "open")),
      )?.id,
    ).toBe(3);
    expect(currentReviewItem(flag(false, item(2, "checked-as-is")))).toBeNull();
    expect(currentReviewItem(null)).toBeNull();
    // A demoted flag is still asked on the open point.
    expect(currentReviewItem(flag(true, item(4, "open")))?.id).toBe(4);
  });

  test("answered, the next open item is current", () => {
    const before = flag(false, item(2, "open"), item(4, "open"));
    const after = flag(false, item(2, "settled"), item(4, "open"));
    expect(currentReviewItem(before)?.id).toBe(2);
    expect(currentReviewItem(after)?.id).toBe(4);
  });
});

test.describe("reviewItemTarget", () => {
  /**
   * A four-stroke rally, every contact and landing placed: p1's first serve
   * (a), then b, c, d. `d` is the last ball, seeded as it stands.
   */
  const stroke = (
    id: string,
    t: number,
    over: Partial<LabelShot> = {},
  ): LabelShot => {
    const shot = labelShot(id, POINT, {
      eventId: 100 + t,
      hitter: t % 2 === 1 ? "p1" : "p2",
      stroke: "forehand",
      result: "in",
      contactX: 1,
      contactY: 1,
      landingX: 2,
      landingY: 20,
      videoTime: t,
      ...over,
    });
    return {
      ...shot,
      seed: {
        hitter: shot.hitter,
        stroke: shot.stroke,
        result: shot.result,
        spin: shot.spin,
        contact_x: shot.contactX,
        contact_y: shot.contactY,
        landing_x: shot.landingX,
        landing_y: shot.landingY,
        video_time: shot.videoTime,
      },
    };
  };
  const rally = (...over: [string, Partial<LabelShot>][]) =>
    point({
      shots: [
        stroke("a", 1, { stroke: "first_serve" }),
        stroke("b", 2),
        stroke("c", 3),
        stroke("d", 4),
      ].map((shot) => ({
        ...shot,
        ...Object.assign(
          {},
          ...over.filter(([id]) => id === shot.id).map(([, fields]) => fields),
        ),
      })),
    });
  /** An item of `id` whose members are `marks`, open unless a state is given. */
  const itemOf = (
    id: ReviewItemId,
    ...members: (LabelMark | [LabelMark, ReviewItem["state"]])[]
  ): ReviewItem => {
    const list = members.map((m) =>
      Array.isArray(m)
        ? { mark: m[0], state: m[1] }
        : { mark: m, state: "open" as const },
    );
    return {
      id,
      question: REVIEW_ITEM_QUESTION[id],
      tone: "score",
      state: "open",
      members: list,
    };
  };
  const target = (
    item: ReviewItem | null,
    p: LabelPoint = rally(),
    marks: LabelMarks = marksOf({}),
  ) => reviewItemTarget(item, p, marks, true);
  const at = (shotId: string | null, place: "contact" | "landing" | null) => ({
    shotId,
    place,
  });

  test("a stroke gone back to opens on the end its open flag asks for", () => {
    const flag: LabelMark = {
      code: "serve_in_landing_out",
      tier: "count",
      scope: "shot",
      params: { shotId: "a" },
    } as LabelMark;
    const back = (item: ReviewItem, shotId: string, p: LabelPoint = rally()) =>
      flaggedPlace([item], shotId, p, marksOf({}), true);
    // Its landing is there, only doubted: nothing else says to open on it.
    expect(back(itemOf(3, flag), "a")).toBe("landing");
    expect(back(itemOf(3, flag), "b")).toBeNull();
    expect(back(itemOf(3, [flag, "settled"]), "a")).toBeNull();
    // A hit still missing comes first, as on the flag's own jump.
    const unhit = rally(["a", { contactX: null, contactY: null }]);
    expect(back(itemOf(3, flag), "a", unhit)).toBe("contact");
    // A flag that asks for no place leaves the stroke as it opens.
    expect(back(itemOf(6, sample("score_side_mismatch")), "a")).toBeNull();
  });

  test("1: the stroke before the first open missing-shot slot, no end", () => {
    const slot = (afterShotId: string, n: number): LabelSuggestion => ({
      kind: "missing_shot",
      key: `missing_shot:${n}`,
      pointId: POINT,
      afterShotId,
      hitter: "p2",
      videoTime: null,
    });
    // The slot after b is done (a stroke was added there): c's is the open one.
    const p = rally(["c", { hitter: "p2" }], ["d", { hitter: "p2" }]);
    const done = {
      ...p,
      shots: [
        ...p.shots,
        labelShot("added", POINT, { status: "added", afterEventId: 102 }),
      ],
    };
    const marks = marksOf({}, {}, [slot("b", 102), slot("c", 103)]);
    expect(
      target(itemOf(1, sample("same_player_consecutive")), done, marks),
    ).toEqual(at("c", null));
    // No open slot: no stroke to select.
    expect(target(itemOf(1, sample("same_player_consecutive")))).toEqual(
      at(null, null),
    );
  });

  test("2: the point-ended and serve-after-serve strokes, a re-serve at the first; no end", () => {
    expect(
      target(
        itemOf(2, mark("shot_after_point_end", { shotId: "c", after: ["d"] })),
      ),
    ).toEqual(at("c", null));
    expect(
      target(itemOf(2, mark("serve_after_serve_in", { shotId: "d" }))),
    ).toEqual(at("d", null));
    expect(target(itemOf(2, sample("reserve_after_in")))).toEqual(
      at("a", null),
    );
  });

  test("3: each serve question at its serve, on the landing where a bounce settles it", () => {
    expect(
      target(
        itemOf(
          3,
          mark("serve_in_landing_out", { shotId: "a", landing: "out" }),
        ),
      ),
    ).toEqual(at("a", "landing"));
    expect(
      target(itemOf(3, mark("second_serve_as_first", { shotId: "b" }))),
    ).toEqual(at("b", null));
    expect(target(itemOf(3, sample("first_serve_fault_alone")))).toEqual(
      at("d", "landing"),
    );
    expect(
      target(
        itemOf(
          3,
          mark("serve_by_receiver", {
            shotId: "b",
            hitter: "p1",
            server: "p2",
          }),
        ),
      ),
    ).toEqual(at("b", null));
    // The last second serve, not the last stroke.
    const seconds = rally(
      ["b", { stroke: "second_serve" }],
      ["c", { stroke: "second_serve" }],
    );
    expect(
      target(itemOf(3, sample("second_serve_called_out")), seconds),
    ).toEqual(at("c", "landing"));
    // No second serve to name: the next open member that names a stroke.
    expect(
      target(
        itemOf(
          3,
          sample("second_serve_called_out"),
          sample("first_serve_fault_alone"),
        ),
      ),
    ).toEqual(at("d", "landing"));
  });

  test("4: the called ball, the last ball, or the ball before the winner — on the landing", () => {
    // The vendor's call is on d; a phantom swing after it is the last stroke.
    const p = rally();
    const phantom = {
      ...p,
      shots: [...p.shots, stroke("e", 5, { result: null })],
    };
    const call = mark("last_call_overruled", {
      vendorCall: "out",
      eventId: 104,
    });
    expect(
      target(itemOf(4, call), phantom, marksOf({ [POINT]: [call] })),
    ).toEqual(at("d", "landing"));
    // No answer to write (the call is on another ball): the last stroke.
    const elsewhere = mark("last_call_overruled", {
      vendorCall: "out",
      eventId: 1,
    });
    expect(
      target(itemOf(4, elsewhere), phantom, marksOf({ [POINT]: [elsewhere] })),
    ).toEqual(at("e", "landing"));
    for (const code of [
      "last_landing_missing",
      "last_shot_unresolved",
      "net_hit_contradicts_height",
      "winner_disputed",
    ] as const) {
      expect(target(itemOf(4, sample(code))), code).toEqual(at("d", "landing"));
    }
    for (const code of [
      "ending_suspect_line",
      "winner_to_error_by_bounce",
    ] as const) {
      expect(target(itemOf(4, sample(code))), code).toEqual(at("c", "landing"));
    }
  });

  test("4: a stale or unreadable ending alone is the last stroke's landing; beside a ball, the ball", () => {
    // The end-of-point question is the last ball's bounce to settle, so the
    // court opens on that landing even when only the ending reads wrong.
    expect(target(itemOf(4, sample("ending_stale")))).toEqual(
      at("d", "landing"),
    );
    expect(target(itemOf(4, sample("result_type_unknown")))).toEqual(
      at("d", "landing"),
    );
    // Listed first, still taken after the line call beside it.
    expect(
      target(itemOf(4, sample("ending_stale"), sample("ending_suspect_line"))),
    ).toEqual(at("c", "landing"));
  });

  test("5 at the last stroke, 6 at the first; no end", () => {
    expect(target(itemOf(5, sample("pick_winner")))).toEqual(at("d", null));
    expect(target(itemOf(5, sample("winner_guessed")))).toEqual(at("d", null));
    for (const code of [
      "score_side_mismatch",
      "service_court_repeat",
      "tiebreak_score_off_six_all",
      "segment_proposal_differs",
    ] as const) {
      expect(target(itemOf(6, sample(code))), code).toEqual(at("a", null));
    }
  });

  test("a stroke with no contact opens on the contact first; an end of none stays none", () => {
    const noContact = rally(["d", { contactX: null, contactY: null }]);
    expect(target(itemOf(4, sample("winner_disputed")), noContact)).toEqual(
      at("d", "contact"),
    );
    expect(target(itemOf(5, sample("pick_winner")), noContact)).toEqual(
      at("d", null),
    );
    // A contact called unclear is not asked for.
    const unclear = rally([
      "d",
      { contactX: null, contactY: null, unclear: ["contact_x", "contact_y"] },
    ]);
    expect(target(itemOf(4, sample("winner_disputed")), unclear)).toEqual(
      at("d", "landing"),
    );
  });

  test("only open members, only live strokes; nothing to select is no target", () => {
    // The answered member is passed over for the open one.
    expect(
      target(
        itemOf(
          4,
          [sample("winner_disputed"), "settled"],
          sample("ending_suspect_line"),
        ),
      ),
    ).toEqual(at("c", "landing"));
    // A deleted last stroke: the one before it is last.
    const deleted = rally(["d", { status: "deleted" }]);
    expect(target(itemOf(5, sample("pick_winner")), deleted)).toEqual(
      at("c", null),
    );
    // A stroke named by a member that is no longer live.
    expect(
      target(itemOf(2, mark("serve_after_serve_in", { shotId: "d" })), deleted),
    ).toEqual(at(null, null));
    expect(target(itemOf(5, sample("pick_winner")), point())).toEqual(
      at(null, null),
    );
    expect(target(null)).toEqual(at(null, null));
  });
});

test.describe("acceptAsIs: a check takes the rows as true", () => {
  const openCodes = (p: LabelPoint) =>
    reviewFlag(p, marksOf({}), [p])
      ?.items.flatMap((item) => item.members)
      .filter((member) => member.state === "open")
      .map((member) => member.mark.code) ?? [];

  test("a stale ending takes the strokes' ending and winner, and the check then closes the flag", () => {
    // The live shape: no ending stored, the last ball in by p1, yet p2 won.
    const p = point({
      winner: "p2",
      ending: null,
      endedBy: "p2",
      shots: [forehand({ result: "in", landingX: 0, landingY: 20 })],
    });
    const { patch, dismiss } = acceptAsIs(p, marksOf({}));
    expect(patch).toEqual({ ending: "winner", ended_by: "p1", winner: "p1" });
    expect(dismiss).toEqual([]);
    const accepted = {
      ...p,
      ending: patch!.ending!,
      endedBy: patch!.ended_by!,
      winner: patch!.winner!,
      checkedAt: CHECKED_AT,
    };
    expect(openCodes(accepted)).toEqual([]);
    // A check alone leaves it standing — the bug this answers.
    expect(openCodes({ ...p, checkedAt: CHECKED_AT })).toContain(
      "ending_stale",
    );
  });

  test("an ending the rows cannot fix is a data question, so a check leaves it to its own answer", () => {
    const p = point({
      server: "p1",
      winner: "p2",
      ending: "winner",
      endedBy: "p1",
      shots: [],
    });
    const { patch, dismiss } = acceptAsIs(p, marksOf({}));
    expect(patch).toBeNull();
    expect(dismiss).toEqual([]);
    expect(openCodes({ ...p, checkedAt: CHECKED_AT })).toEqual([
      "ending_contradicts_winner",
    ]);
    expect(
      openCodes({
        ...p,
        dismissed: ["hint:ending_contradicts_winner"],
        checkedAt: CHECKED_AT,
      }),
    ).toEqual([]);
  });

  test("a point whose ending fits writes nothing before its check", () => {
    const p = point({
      winner: "p1",
      ending: "winner",
      endedBy: "p1",
      shots: [forehand({ result: "in", landingX: 0, landingY: 20 })],
    });
    expect(acceptAsIs(p, marksOf({}))).toEqual({ patch: null, dismiss: [] });
  });
});

test.describe("a serve landing nobody placed stays flagged", () => {
  const LONG = { landingX: -1, landingY: 23 };
  /** A first serve by p1 in, its seed what it holds unless `seedAt` says. */
  const served = (
    over: Partial<LabelShot> = {},
    seedAt: { landing_x: number; landing_y: number } | null = null,
  ): LabelShot => {
    const shot = forehand({
      stroke: "first_serve",
      contactX: 1,
      contactY: 0,
      ...LONG,
      ...over,
    });
    return seedAt ? { ...shot, seed: { ...shot.seed!, ...seedAt } } : shot;
  };
  const at = (shots: LabelShot[], over: Partial<LabelPoint> = {}) =>
    point({ winner: "p1", ending: "winner", endedBy: "p1", shots, ...over });
  const landing = (p: LabelPoint) =>
    flagOf([], p)
      ?.items.flatMap((item) => item.members)
      .find((member) => member.mark.code === "serve_in_landing_out");
  const listed = (p: LabelPoint) =>
    openFlags([p], marksOf({})).some((flag) =>
      flag.items.some((item) => item.id === 3),
    );

  test("through a check and a dismissal of the old kind", () => {
    for (const over of [
      {},
      { checkedAt: CHECKED_AT },
      { dismissed: [hintDismissKey("serve_in_landing_out")] },
      {
        checkedAt: CHECKED_AT,
        dismissed: [hintDismissKey("serve_in_landing_out")],
      },
    ]) {
      const p = at([served()], over);
      expect(landing(p)?.state).toBe("open");
      expect(landing(p)?.dismissKey).toBe("serve_landing:s1");
      expect(listed(p)).toBe(true);
    }
    // Grey: it moves no score.
    expect(flagOf([], at([served()], { checkedAt: CHECKED_AT }))?.tone).toBe(
      "data",
    );
  });

  test("closed by placing it, by the contact, or by its own Dismiss", () => {
    const seed = { landing_x: -1, landing_y: 23 };
    const closed = [
      at([served({ landingY: 16 }, seed)]),
      // Wrong box as seeded, until the server is put on the other side.
      at([{ ...served({ landingX: 1, landingY: 16 }), contactX: -1 }]),
      at([served()], { dismissed: ["serve_landing:s1"] }),
      at([served({ landingX: null, landingY: null }, seed)]),
    ];
    for (const p of closed) {
      expect(listed({ ...p, checkedAt: CHECKED_AT })).toBe(false);
    }
  });

  test("is placed or dismissed, never confirmed as it is", () => {
    const answers = (p: LabelPoint) =>
      reviewStep(p, marksOf({}), [p], { p1: "A", p2: "B" }, true)?.answers.map(
        (answer) => answer.id,
      );
    expect(answers(at([served()]))).toEqual(["dismiss"]);
    expect(answers(at([served()], { checkedAt: CHECKED_AT }))).toEqual([
      "dismiss",
    ]);
    // One placed outside the box by hand can be right.
    expect(
      answers(at([served({}, { landing_x: -2, landing_y: 20 })])),
    ).toContain("looks-right");
  });

  test("a landing placed outside the box is an ordinary hint: a check closes it", () => {
    const p = at([served({}, { landing_x: -2, landing_y: 20 })]);
    expect(landing(p)?.state).toBe("open");
    expect(landing({ ...p, checkedAt: CHECKED_AT })?.state).toBe(
      "checked-as-is",
    );
    expect(
      landing({ ...p, dismissed: [hintDismissKey("serve_in_landing_out")] }),
    ).toBeUndefined();
  });

  test("not on a serve hit again, nor on a point that counts for nothing", () => {
    const again = at(
      [
        served(),
        served({
          id: "s2",
          stroke: "second_serve",
          landingY: 16,
          videoTime: 20,
        }),
      ],
      { checkedAt: CHECKED_AT },
    );
    expect(landing(again)?.state).toBe("checked-as-is");
    for (const ending of ["let_replayed", "not_a_point"] as const) {
      const p = at([served()], { ending, checkedAt: CHECKED_AT });
      expect(landing(p)?.state).toBe("checked-as-is");
    }
  });
});

test.describe("a point moved to another game", () => {
  const seed = {
    set_number: 1,
    game_number: 2,
    server: "p1",
    serve_side: "deuce",
    winner: "p1",
    ending: "winner",
    ended_by: "p1",
  } as const;
  const inGame = (over: Partial<LabelPoint> = {}) =>
    wonOnForehand({
      status: "edited",
      setNumber: 1,
      gameNumber: 3,
      server: "p1",
      serveSide: "deuce",
      seed,
      ...over,
    });
  const stateOf = (code: LabelMarkCode, p: LabelPoint) =>
    flagOf([sample(code)], p)
      ?.items.flatMap((item) => item.members)
      .find((member) => member.mark.code === code)?.state;
  const ABOUT_POINT = [
    "result_type_unknown",
    "second_serve_called_out",
    "pick_winner",
  ] as const;
  const ABOUT_GAME = [
    "score_side_mismatch",
    "tiebreak_score_off_six_all",
    "segment_proposal_differs",
  ] as const;

  test("keeps what it asks about the point open, and settles what asks about the game", () => {
    for (const p of [inGame(), inGame({ setNumber: 2, gameNumber: 2 })]) {
      for (const code of ABOUT_POINT) expect(stateOf(code, p)).toBe("open");
      for (const code of ABOUT_GAME) expect(stateOf(code, p)).toBe("settled");
    }
    expect(
      stateOf("result_type_unknown", inGame({ checkedAt: CHECKED_AT })),
    ).toBe("checked-as-is");
  });

  test("any other change settles it as before, moved or not", () => {
    const others: Partial<LabelPoint>[] = [
      { winner: "p2" },
      { ending: "error" },
      { endedBy: "p2" },
      { server: "p2" },
      { serveSide: "ad" },
      { gameNumber: 2, winner: "p2" },
      { shots: [forehand({ status: "edited" })] },
      { status: "added", seed: null },
      { seed: null },
    ];
    for (const over of others) {
      expect(stateOf("result_type_unknown", inGame(over))).toBe("settled");
    }
  });
});
