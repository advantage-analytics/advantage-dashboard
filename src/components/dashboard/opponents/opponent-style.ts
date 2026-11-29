import { normalizePlayerHand } from "@/components/dashboard/matches/player-hands";

/**
 * An opponent's hand and backhand as the Opponents page words them.
 *
 * `matches.opponent_hand` / `opponent_backhand` are stored raw and unvalidated
 * ("right", "two-handed", and whatever older writers spelled). Both functions
 * return `null` for anything they do not recognise rather than echoing it —
 * the cell then draws the em dash, which is the honest reading of a value
 * nobody can vouch for.
 */

/** "Right-handed" / "Left-handed", or null when unknown. */
export function opponentHandLabel(
  raw: string | null | undefined,
): "Right-handed" | "Left-handed" | null {
  const hand = normalizePlayerHand(raw);
  if (hand === "right") return "Right-handed";
  if (hand === "left") return "Left-handed";
  return null;
}

/**
 * "One-handed" / "Two-handed", or null when unknown. The spellings are the
 * ones `formatPlayerStyle` (`lib/data/match-utils.ts`) accepts.
 */
export function opponentBackhandLabel(
  raw: string | null | undefined,
): "One-handed" | "Two-handed" | null {
  const value = raw?.trim().toLowerCase().replace(/\s+/g, "-");
  if (value === "one-handed" || value === "1-handed") return "One-handed";
  if (value === "two-handed" || value === "2-handed") return "Two-handed";
  return null;
}

/**
 * Hand and backhand as the team table's one "Plays" cell words them: "Right ·
 * Two-handed". The column header carries the noun, so the hand drops its
 * "-handed"; the backhand keeps it, or "Two" would say nothing. Either half
 * alone is the whole cell ("Left", "One-handed"); null when neither is known,
 * which the cell draws as the em dash.
 */
export function opponentPlaysLabel(
  hand: string | null | undefined,
  backhand: string | null | undefined,
): string | null {
  const parts = [
    opponentHandLabel(hand)?.replace("-handed", ""),
    opponentBackhandLabel(backhand),
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(" · ") : null;
}

/**
 * The team table's Plays shorthand: "R · 2H" — the hand's initial, then the
 * backhand as "1H" / "2H". Either half alone is the whole cell ("L", "1H");
 * null when neither is known. `title` is the same reading in full words
 * ("Right-handed · Two-handed backhand") for the cell's hover.
 */
export function opponentPlaysShort(
  hand: string | null | undefined,
  backhand: string | null | undefined,
): { label: string; title: string } | null {
  const handLabel = opponentHandLabel(hand);
  const backhandLabel = opponentBackhandLabel(backhand);
  const short: string[] = [];
  const full: string[] = [];
  if (handLabel) {
    short.push(handLabel.charAt(0));
    full.push(handLabel);
  }
  if (backhandLabel) {
    short.push(backhandLabel === "One-handed" ? "1H" : "2H");
    full.push(`${backhandLabel} backhand`);
  }
  return short.length > 0
    ? { label: short.join(" · "), title: full.join(" · ") }
    : null;
}
