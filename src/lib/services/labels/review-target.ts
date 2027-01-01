/**
 * The open point's current review item, and what a flag jump arms on the
 * court for it. The current item is the first item of the point's flag
 * (`reviewFlag`, marks-state.ts) still open — a demoted flag's too: the open
 * point still asks it. The court panel asks that one item; once it is
 * answered the next open item is current, by derivation on render.
 *
 * A flag jump selects the stroke the item is about and opens the court on the
 * end it wants placed (`reviewItemTarget`), so the labeller clicks the court
 * once and moves on. Pure, so a spec reads every rule without a console.
 */

import {
  contactMissingOn,
  lastCallAnswer,
  pointRowMarkList,
} from "./marks-state";
import type { LabelMarkCode, LabelMarks } from "./marks";
import type { ReviewFlag, ReviewItem, ReviewMember } from "./marks-state";
import { planAddedShot } from "./operations";
import { liveShotsInOrder, type LabelPoint, type LabelShot } from "./session";
import { suggestionState } from "./suggestions";

/** The court's two ends (court-placement.ts `PlacementTarget`). */
export type ReviewPlace = "contact" | "landing";

/** What a jump arms: the stroke to select and the end to open, if any. */
export interface ReviewTarget {
  shotId: string | null;
  place: ReviewPlace | null;
}

const NO_TARGET: ReviewTarget = { shotId: null, place: null };

/** The flag's first open item, in id order; null with none open. */
export function currentReviewItem(
  flag: ReviewFlag | null | undefined,
): ReviewItem | null {
  return flag?.items.find((item) => item.state === "open") ?? null;
}

/** The point's first open "Missing shot?" suggestion, or null. */
export function openMissingShot(point: LabelPoint, marks: LabelMarks) {
  for (const s of marks.suggestions) {
    if (
      s.kind === "missing_shot" &&
      s.pointId === point.id &&
      suggestionState(s, point) === "open"
    ) {
      return s;
    }
  }
  return null;
}

/**
 * The "Missing shot?" row Y fills and N dismisses: the open suggestion after
 * the selected stroke, else the point's first, whichever stroke is selected.
 * A slot no shot can be planned in is passed over, since the well draws no row
 * there. Null with none.
 */
export function missingShotAt(
  point: LabelPoint,
  marks: LabelMarks,
  selectedShotId: string | null,
) {
  const open = marks.suggestions.filter(
    (s): s is Extract<typeof s, { kind: "missing_shot" }> =>
      s.kind === "missing_shot" &&
      s.pointId === point.id &&
      suggestionState(s, point) === "open" &&
      !("error" in planAddedShot(point, s.afterShotId)),
  );
  return open.find((s) => s.afterShotId === selectedShotId) ?? open[0] ?? null;
}

/**
 * The stroke an open member's inline suggestion row sits under in the well,
 * if it has one: "Missing shot?" at its first open slot, "Did the point end
 * here?" at the ball called out, "Second serve?", "Serve after a serve in play"
 * and "Serve in, landing outside the box" at their own serve, and placement and
 * "Volley?" at their stroke. Null for every other member.
 */
export function memberShotId(
  member: ReviewMember,
  point: LabelPoint,
  marks: LabelMarks,
): string | null {
  const { mark } = member;
  switch (mark.code) {
    case "same_player_consecutive":
      return openMissingShot(point, marks)?.afterShotId ?? null;
    case "let_or_fault":
    case "shot_after_point_end":
    case "second_serve_as_first":
    case "first_serve_after_let":
    case "hit_before_serve":
    case "serve_after_serve_in":
    case "serves_from_both_sides":
    case "serve_in_landing_out":
    case "return_in_landing_out":
    case "serve_by_receiver":
    case "placement_missing":
    case "groundstroke_at_net":
      return mark.params.shotId;
    default:
      return null;
  }
}

/**
 * Item 4's members that say only that the ending reads wrong, with no ball to
 * place first: taken after every other open member of the item.
 */
const ENDING_ONLY: ReadonlySet<LabelMarkCode> = new Set([
  "ending_stale",
  "ending_contradicts_winner",
  "result_type_unknown",
]);

/**
 * Item 4's members asked of the ball before the winner (`memberTarget`): a
 * line call on it, and a winner its bounce reads as an error.
 */
export const BALL_BEFORE_WINNER: ReadonlySet<LabelMarkCode> = new Set([
  "ending_suspect_line",
  "winner_to_error_by_bounce",
]);

/**
 * The items whose members are each about a stroke of their own, the serves and
 * the placements: asked in shot order, whichever rule raised them. A serve and
 * volley's serve comes from the approach rule and used to wait for the shots
 * after it (the user, 2026-12-31). Item 4 keeps its own order: its answers are
 * the last ball's.
 */
const ASKED_BY_SHOT: ReadonlySet<ReviewItem["id"]> = new Set([3, 7]);

/**
 * Where a jump to `item` lands: the stroke it is about and the end of the
 * court to open on it.
 *
 * - 1 "Same side twice": the stroke before the first open missing-shot slot,
 *   no end — its Add shot row is under it.
 * - 2: "Did the point end here?" and "Serve after a serve in play" at their
 *   stroke, "Was the last shot real?" at the stroke it asks about (else the
 *   last), a serve replayed
 *   after one in at the first stroke; no end.
 * - 3: "Serve in, landing outside the box" at its serve, on the landing;
 *   "Second serve?" and "Serve by the receiver" at their serve, no end; "Fault, no second serve" at the last
 *   stroke and a second serve called out at the last second serve, on the
 *   landing.
 * - 4: the last ball's call at the stroke `lastCallAnswer` names (else the
 *   last), the bounce, the net call and the disputed winner at the last
 *   stroke, a line call and a winner read as an error at the ball before the
 *   winner — all on the landing; a stale or unreadable ending alone at the
 *   last stroke, no end.
 * - 5 at the last stroke, 6 at the first; no end.
 * - 7 at the stroke to place, on the landing.
 * - 8 at the groundstroke asked about, no end.
 *
 * The first open member, in the item's order, that names a live stroke wins;
 * on 3 and 7 the one earliest in the rally (`ASKED_BY_SHOT`).
 * A stroke with no contact yet opens on the contact whatever the end: a
 * missing contact is filled first, and the court's click cycle then moves on
 * to the landing. No stroke: no target, and the jump selects nothing.
 */
export function reviewItemTarget(
  item: ReviewItem | null,
  point: LabelPoint,
  marks: LabelMarks,
  ghosts: boolean,
): ReviewTarget {
  if (!item) return NO_TARGET;
  const live = liveShotsInOrder(point, ghosts);
  const open = item.members.filter((member) => member.state === "open");
  const ordered = [
    ...open.filter((member) => !ENDING_ONLY.has(member.mark.code)),
    ...open.filter((member) => ENDING_ONLY.has(member.mark.code)),
  ];
  const asked = ordered.flatMap((member) => {
    const [shot, place] = memberTarget(member, point, marks, ghosts, live);
    const at = live.findIndex((s) => s.id === shot);
    return at === -1 ? [] : [{ at, place }];
  });
  // Stable: two on one stroke keep the item's order. "How did the serve end?"
  // is asked of the lone serve whatever else is open beside it.
  const loneServe = open.some((m) => m.mark.code === "first_serve_fault_alone");
  if (ASKED_BY_SHOT.has(item.id) && !loneServe) {
    asked.sort((a, b) => a.at - b.at);
  }
  if (asked.length === 0) return NO_TARGET;
  const { at, place } = asked[0];
  return {
    shotId: live[at].id,
    place: place !== null && contactMissingOn(live[at]) ? "contact" : place,
  };
}

/** One open question about a stroke: its item, and the mark that asks it. */
export interface ShotQuestion {
  item: ReviewItem["id"];
  code: LabelMarkCode;
}

/** What `items` still ask about `shotId`. */
export function questionsAbout(
  items: readonly ReviewItem[],
  shotId: string,
  point: LabelPoint,
  marks: LabelMarks,
  ghosts: boolean,
): ShotQuestion[] {
  const live = liveShotsInOrder(point, ghosts);
  return items.flatMap((item) =>
    item.members
      .filter(
        (member) =>
          member.state === "open" &&
          memberTarget(member, point, marks, ghosts, live)[0] === shotId,
      )
      .map((member) => ({ item: item.id, code: member.mark.code })),
  );
}

/**
 * The end an open flag asks for on a stroke the labeller went to themself, so
 * coming back to it opens the court where the flag's own jump did. Null where
 * none asks for a place on it.
 */
export function flaggedPlace(
  items: readonly ReviewItem[],
  shotId: string,
  point: LabelPoint,
  marks: LabelMarks,
  ghosts: boolean,
): ReviewPlace | null {
  const live = liveShotsInOrder(point, ghosts);
  const shot = live.find((s) => s.id === shotId);
  if (!shot) return null;
  const place = items
    .flatMap((item) => item.members)
    .filter((member) => member.state === "open")
    .map((member) => memberTarget(member, point, marks, ghosts, live))
    .find(([id, end]) => id === shotId && end !== null)?.[1];
  if (!place) return null;
  return contactMissingOn(shot) ? "contact" : place;
}

function memberTarget(
  member: ReviewMember,
  point: LabelPoint,
  marks: LabelMarks,
  ghosts: boolean,
  live: readonly LabelShot[],
): [string | null, ReviewPlace | null] {
  const { mark } = member;
  const first = live[0]?.id ?? null;
  const last = live.at(-1)?.id ?? null;
  switch (mark.code) {
    case "same_player_consecutive":
    case "let_or_fault":
    case "shot_after_point_end":
    case "serve_after_serve_in":
    case "serves_from_both_sides":
    case "second_serve_as_first":
    case "first_serve_after_let":
    case "hit_before_serve":
    case "serve_by_receiver":
    case "groundstroke_at_net":
      return [memberShotId(member, point, marks), null];
    case "reserve_after_in":
      return [first, null];
    case "serve_in_landing_out":
    case "return_in_landing_out":
    case "placement_missing":
      return [mark.params.shotId, "landing"];
    case "first_serve_fault_alone":
      return [last, "landing"];
    case "second_serve_called_out":
      return [
        live.findLast((shot) => shot.stroke === "second_serve")?.id ?? null,
        "landing",
      ];
    case "last_call_overruled": {
      const { count } = pointRowMarkList(point, marks);
      return [lastCallAnswer(point, count, ghosts)?.shotId ?? last, "landing"];
    }
    case "last_ball_against_game":
      return [mark.params.shotId, "landing"];
    case "last_landing_missing":
    case "last_shot_unresolved":
    case "net_by_trajectory":
    case "net_hit_contradicts_height":
    case "winner_disputed":
      return [last, "landing"];
    case "last_shot_untracked":
      return [
        live.find((shot) => shot.eventId === mark.params.eventId)?.id ?? last,
        null,
      ];
    case "ending_suspect_line":
    case "winner_to_error_by_bounce":
      return [live.at(-2)?.id ?? null, "landing"];
    // An ending that reads wrong is still the last ball's to settle: the
    // court opens on its landing, as for the other end-of-point questions.
    case "ending_stale":
    case "ending_contradicts_winner":
    case "result_type_unknown":
      return [last, "landing"];
    case "pick_winner":
    case "winner_guessed":
      return [last, null];
    case "score_side_mismatch":
    case "service_court_repeat":
    case "tiebreak_score_off_six_all":
    case "segment_proposal_differs":
      return [first, null];
    default:
      return [null, null];
  }
}
