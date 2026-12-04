/**
 * How a tennis score is spelled, in one place.
 *
 * Round 44: "Tiebreaks are superscripts everywhere: 6-7³ (digit 0.6em, raised,
 * 0.5px off)". `6-7(3)` is the pre-r11 form and must not come back.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * Five call sites had grown five private `formatScore`s and they had already
 * drifted apart: the schedule joined sets with a space and separated games with
 * an EN DASH ("6–4 6–2"), the home rail joined with a space and a hyphen
 * ("6-4 6-2"), the matches list and the search palette used a hyphen and a
 * comma ("6-4, 6-2"). None of them rendered a tiebreak at all, so a set decided
 * 7-6 read the same as one decided 7-5.
 *
 * ── The spelling this adopts, and why ───────────────────────────────────────
 * Hyphen between the games, comma-space between the sets — "4-6, 6-7³". That is
 * what the round-44 artboards spell, and it is what the busiest surfaces
 * already produced, so adopting the schedule's en-dash form would have changed
 * more than it fixed. The schedule's event rows therefore read "6-4, 6-2" where
 * they used to read "6–4 6–2" — a deliberate change, not a regression.
 *
 * ── Why it lives in `lib/`, not beside `<ScoreLine>` ────────────────────────
 * Three consumers need the *rule* without the markup: `lib/schedule/format.ts`
 * (a lib module, which must not import from a component),
 * `match-summary-row.tsx` (its own boxed per-set scoreboard — it shares which
 * side holds the tiebreak digit, not the layout), and every caller that can
 * only hold a plain string. `<ScoreLine>` in
 * `components/dashboard/score-line.tsx` is this file's markup form and nothing
 * more.
 *
 * Everything here is pure. Nothing in this file fetches, and nothing decides
 * who is looking — see `scoreSetsFrom`'s `swap`.
 */

/**
 * A point score as it is printed: the advantage reads "Ad", whatever case the
 * row holds ("AD-40" → "Ad-40"). Display only — `points.point_score` stays
 * upper-case, and the scoring rules compare against that, so never feed this
 * back into them.
 */
export function pointScoreLabel(score: string): string {
  return score.replace(/\bad\b/gi, "Ad");
}

/** One set, already oriented: `player1` is the side the row is about. */
export interface ScoreLineSet {
  player1: number;
  player2: number;
  /**
   * Tiebreak POINTS, not games.
   *
   * **The storage rule (settled 2026-12-04, T30): each player's own points
   * in their own slot.** A 7-6 won 7-3 in the tiebreak stores `7` for the
   * winner and `3` for the loser. Every real tiebreak in production follows
   * it (31 of 32 sets on 2026-12-04; the odd one, a `1-0` stored `(6,10)`,
   * is a single bad entry). Every writer now stores it this way, through
   * `storableTiebreaks()` below. The schedule form used to store only the
   * loser's points with the winner's slot null; it was hidden behind
   * `SCHEDULE_ENABLED` and no row in production was written that way.
   *
   * Readers read only the LOSER's slot (`tiebreakOf`), which holds the
   * loser's points under either shape, so older rows still print right.
   */
  player1Tiebreak?: number | null;
  player2Tiebreak?: number | null;
}

/** Between the two game counts of one set. */
export const GAME_SEPARATOR = "-";

/** Between sets. */
export const SET_JOINER = ", ";

/**
 * The digit that goes in superscript: the tiebreak points of whoever LOST the
 * set. `7-6³` and `6-7³` are the same tiebreak seen from the two sides, and in
 * both the 3 belongs to the loser — that is what the notation means.
 *
 * **This is the whole "which side holds the digit" rule.** A surface that draws
 * its own scoreboard still calls this rather than restating it: a per-row
 * scoreboard that prints only one side's games (`match-summary-row.tsx`) raises
 * the digit on the row that WON the set, because that is the row showing the 7.
 *
 * No fallback to the other side's value. A value on the set WINNER's side is
 * not the number this notation prints — under either reading of the storage
 * (see `ScoreLineSet`) the digit belongs to the loser — and reaching for it
 * would be a wrong score that looks like a right one.
 *
 * ── Only a one-game margin can have been a tiebreak ─────────────────────────
 * The guard below is on the set's SHAPE, `Math.abs(player1 - player2) === 1`,
 * and never on the stored value. A tiebreak IS the set's last game, so a set
 * it decided is always won by exactly one game; win a set without one and you
 * must win by two, which is why `6-0` through `6-4` and `7-5` are margin ≥ 2.
 * In a FINISHED set, margin 1 therefore implies a tiebreak, and it keeps
 * implying one for a super-tiebreak stored as `1-0` and for a pro-set played
 * out to `9-8`. The qualifier is load-bearing: a set abandoned at `5-4` is
 * margin 1 and had no tiebreak, so this guard is a rule about completed sets
 * and leans on nothing else refusing to store a part-played one.
 *
 * This was settled from production rather than from the schema, because the
 * schema permits shapes the data does not contain. Of the 47 sets carrying a
 * non-null tiebreak, 41 are zero-fill — `0`/`0` written onto shapes no
 * tiebreak can decide (`6-3`, `6-4`, `6-2`, `7-5`, `1-6`, …) — and 40 of them
 * printed a spurious superscript before this guard, since `0 ?? null` is `0`
 * and every consumer gates on `!== null`. (The 41st, a `3-3`, escaped only
 * because equal games already returned null here.) Three more are ordinary
 * `7-6`/`6-7` sets whose stored values the census did not capture. That
 * leaves three real tiebreaks, and they are the whole evidence for the shapes
 * above: `1-0` won 10-5, `0-1` won 11-9, and `8-9` won 7-3 — 41 + 3 + 3 = 47,
 * so nothing here is a sample.
 *
 * Two narrower guards have been tried in this repo and both were wrong, in
 * opposite directions. `mine === 7 && theirs === 6` (once in
 * `match-summary-row.tsx`) is a shape guard drawn too tight: it hides exactly
 * the super-tiebreaks the data stores as `1-0` / `0-1`. `tiebreak > 0` (once
 * in `matches-list-types.ts`) is a guard on VALUE, and hides a legitimate
 * `7-6` won 7-0 in points. Shape, and the whole of it.
 */
export function tiebreakOf(set: ScoreLineSet): number | null {
  if (Math.abs(set.player1 - set.player2) !== 1) return null;
  if (set.player1 > set.player2) return set.player2Tiebreak ?? null;
  if (set.player2 > set.player1) return set.player1Tiebreak ?? null;
  // Unreachable past the shape guard — equal games are margin 0. Kept because
  // `strict` needs a return here, and rewriting the two lines above into a
  // ternary to remove it would churn the file's most consequential three lines
  // for one dead one.
  return null;
}

/**
 * Could this finished set have been decided by a tiebreak?
 *
 * Stricter than `tiebreakOf`'s margin-1 guard, for WRITERS: a tiebreak is
 * played at 6-6 (set won 7-6), as a match tiebreak recorded `1-0`, or at the
 * end of a pro set (`9-8`). A margin-1 set below 7 games (`5-4`, `6-5`) is a
 * set that stopped early and had no tiebreak, so a writer must not store one.
 */
export function setAllowsTiebreak(player1: number, player2: number): boolean {
  if (Math.abs(player1 - player2) !== 1) return false;
  const winner = Math.max(player1, player2);
  return winner === 1 || winner >= 7;
}

/**
 * The tiebreak arrays a writer stores, set by set (T30).
 *
 * - A set that cannot have had a tiebreak (`setAllowsTiebreak`) stores null
 *   in both slots. That ends the zero-fill: SwingVision exports `0`/`0` for
 *   every set without a tiebreak, and those zeros reached `matches.score`.
 * - `0`/`0` stores null too: no played tiebreak ends nil-all.
 * - Otherwise both values are kept as given: each player's own points.
 */
export function storableTiebreaks(
  player1: readonly number[],
  player2: readonly number[],
  player1Tiebreaks: readonly (number | null | undefined)[],
  player2Tiebreaks: readonly (number | null | undefined)[],
): { player1: (number | null)[]; player2: (number | null)[] } {
  const out = {
    player1: [] as (number | null)[],
    player2: [] as (number | null)[],
  };
  for (let i = 0; i < player1.length; i++) {
    const t1 = player1Tiebreaks[i] ?? null;
    const t2 = player2Tiebreaks[i] ?? null;
    const keep =
      setAllowsTiebreak(player1[i], player2[i] ?? 0) && !(t1 === 0 && t2 === 0);
    out.player1.push(keep ? t1 : null);
    out.player2.push(keep ? t2 : null);
  }
  return out;
}

/**
 * Who won the tiebreak in a set, if one decided it: the set's winner. Reads
 * the set's shape and whether either slot holds a tiebreak, never which slot
 * is bigger, so it agrees with `tiebreakOf` under either storage shape.
 */
export function tiebreakWinner(
  set: ScoreLineSet,
): "player1" | "player2" | null {
  if (tiebreakOf(set) === null) return null;
  return set.player1 > set.player2 ? "player1" : "player2";
}

/**
 * The same score as plain text, games only.
 *
 * For the places that can only hold a string — an `aria-label`, a prompt, a
 * `title`. A superscript cannot survive the trip, so this deliberately drops
 * the tiebreak rather than inventing a second notation for it; prefer
 * `<ScoreLine>` wherever markup is allowed.
 */
export function formatScoreText(sets: ScoreLineSet[]): string {
  return sets
    .map((set) => `${set.player1}${GAME_SEPARATOR}${set.player2}`)
    .join(SET_JOINER);
}

/**
 * Trim trailing "0-0" sets a row never played.
 *
 * `matches.score` genuinely stores trailing zero sets in production — a
 * completed two-setter with a phantom third `0-0`, and at least one row that
 * is `0-0` in every set. This trims those from the END only: a trailing set
 * where BOTH sides are `0` is dropped, and trimming stops at the first set
 * that isn't. Interior and leading `0-0` sets are left alone on purpose — a
 * genuine `0-6` is not both-zero, and a completed set cannot legitimately sit
 * at `0-0` in the middle of a match, so narrowing the rule to trailing-only
 * is the safe read of the data rather than a guess.
 *
 * **Display-only.** This is deliberately a separate function from
 * `scoreSetsFrom` — the adapter every reader shares — rather than folded into
 * it, because the trim must never reach a write path or change what any other
 * reader of the adapter sees. Call this only where the result is about to be
 * rendered, never before a score is persisted or compared.
 */
export function playedSets(sets: ScoreLineSet[]): ScoreLineSet[] {
  let end = sets.length;
  while (
    end > 0 &&
    sets[end - 1].player1 === 0 &&
    sets[end - 1].player2 === 0
  ) {
    end -= 1;
  }
  return sets.slice(0, end);
}

/** The raw `matches.score` JSONB column, as every loader hands it over. */
export interface RawMatchScore {
  player1: number[];
  player2: number[];
  player1_tiebreaks?: (number | null)[];
  player2_tiebreaks?: (number | null)[];
}

/**
 * Raw `matches.score` JSON → the sets `<ScoreLine>` takes.
 *
 * `swap` is for a row shown to whoever is stored as player2: it flips the game
 * counts AND the tiebreak arrays together, because flipping one without the
 * other silently moves a tiebreak onto the wrong side of the set.
 */
export function scoreSetsFrom(
  score: RawMatchScore | null | undefined,
  { swap = false }: { swap?: boolean } = {},
): ScoreLineSet[] {
  if (!score?.player1?.length || !score?.player2?.length) return [];

  const ours = swap ? score.player2 : score.player1;
  const theirs = swap ? score.player1 : score.player2;
  const ourBreaks = swap ? score.player2_tiebreaks : score.player1_tiebreaks;
  const theirBreaks = swap ? score.player1_tiebreaks : score.player2_tiebreaks;

  return ours.map((games, index) => ({
    player1: games,
    player2: theirs[index] ?? 0,
    player1Tiebreak: ourBreaks?.[index] ?? null,
    player2Tiebreak: theirBreaks?.[index] ?? null,
  }));
}

/** Whether the first side won more of the played sets; null when level. */
export function setsResult(sets: readonly ScoreLineSet[]): boolean | null {
  const first = sets.filter((s) => s.player1 > s.player2).length;
  const second = sets.filter((s) => s.player2 > s.player1).length;
  return first === second ? null : first > second;
}
