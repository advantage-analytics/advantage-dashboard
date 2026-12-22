import { BoundedLru } from "@/lib/data/season-points-cache";
import type { PlayerInsight } from "@/lib/data/player-insight";

/**
 * Season insights the model has already written, kept in the server process
 * so the same season is not written again on every new tab or session.
 *
 * The card's own cache is the viewer's `sessionStorage`
 * (`profile-insight-card.tsx`), which ends with the tab: without this, every
 * fresh visit spent a model call and came back worded differently for the
 * same figures. An entry is keyed by the VIEWER, the workspace it was asked
 * in, who it is about, and the season's signature
 * (`seasonInsightSignature`), which changes when a match of theirs is
 * analyzed, re-derived or removed. So a stale claim is never replayed over
 * new figures, and one viewer never reads a claim written from what another
 * could see.
 *
 * Per instance and in memory, like `seasonPointsCache`: a cold instance
 * writes the claim again. Nothing here is the source of truth.
 */
export interface PlayerInsightCacheKey {
  viewerId: string;
  /** The active program's id, or `personal`. */
  workspace: string;
  /** `self`, `team`, or `player:<id>` / `opponent:<id>`. */
  subject: string;
  /** The name the claim is written about; a rename asks again. */
  name: string;
  signature: string;
}

/** The cache key, spelled out. JSON, so no part can run into the next. */
export function playerInsightCacheKey(key: PlayerInsightCacheKey): string {
  return JSON.stringify([
    key.viewerId,
    key.workspace,
    key.subject,
    key.name,
    key.signature,
  ]);
}

/** The adapter's mock stream (no provider configured) carries this marker. */
const MOCK_MARKER = "No LLM provider";

/** A mock answer is never kept, so configuring a provider heals at once. */
export function isKeepableInsight(insight: PlayerInsight): boolean {
  return !insight.claim.includes(MOCK_MARKER);
}

export const playerInsightCache = new BoundedLru<PlayerInsight>({
  maxWeight: 500,
  ttlMs: 24 * 60 * 60 * 1000,
  weigh: () => 1,
});
