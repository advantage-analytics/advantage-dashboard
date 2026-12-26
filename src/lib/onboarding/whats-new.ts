import type { Workspace } from "@/lib/workspace/types";
import { isProgramStaff } from "@/lib/workspace/types";

/**
 * What's new and the short tours behind it. Pure, like `tours.ts`: no `react`
 * or `next/*` imports, so every rule is pinned offline
 * (`tests/whats-new.spec.ts`).
 *
 * The panel opens from the account menu and never by itself. Each entry's
 * "Show me" opens one of the viewer's own matches with `?show=<feature>`, and
 * `FeatureTours` on the match page walks the steps below.
 */

/** The day the entries go out. Set it to the release day when they ship. */
export const WHATS_NEW_AT = "2027-01-01T00:00:00Z";

/** How long the menu row says New. */
const NEW_FOR_MS = 30 * 24 * 60 * 60 * 1000;

/** The query param a "Show me" link carries. */
export const SHOW_PARAM = "show";

export const FEATURES = ["check-match", "playlists", "player-views"] as const;
export type Feature = (typeof FEATURES)[number];

export function isFeature(value: unknown): value is Feature {
  return FEATURES.includes(value as Feature);
}

export interface WhatsNewEntry {
  feature: Feature;
  title: string;
  body: string;
}

const PLAYER_ENTRIES: readonly WhatsNewEntry[] = [
  {
    feature: "check-match",
    title: "Check match",
    body: "Fix points the analysis got wrong.",
  },
  {
    feature: "playlists",
    title: "Playlists",
    body: "Group points and play them back to back.",
  },
];

const STAFF_ENTRIES: readonly WhatsNewEntry[] = [
  {
    feature: "playlists",
    title: "Playlists",
    body: "Group points to show your players.",
  },
  {
    feature: "player-views",
    title: "What players see",
    body: "Show or hide Statistics, Visualizations and each playlist.",
  },
];

/**
 * Owners, coaches and staff read the team's entries; everyone else a player's.
 * A team's player opens playlists but makes none there, so that entry waits in
 * their own workspace.
 */
export function whatsNewFor(
  workspace: Pick<Workspace, "kind" | "role">,
): readonly WhatsNewEntry[] {
  if (isProgramStaff(workspace)) return STAFF_ENTRIES;
  return workspace.kind === "personal"
    ? PLAYER_ENTRIES
    : PLAYER_ENTRIES.filter((entry) => entry.feature !== "playlists");
}

/**
 * Whether the menu row says New: for 30 days, until the panel is opened, and
 * never to an account made after the entries went out, to whom nothing here
 * is new.
 */
export function whatsNewIsNew({
  seenAt,
  joinedAt,
  now,
}: {
  seenAt: string | null;
  joinedAt: string | null;
  now: number;
}): boolean {
  const out = Date.parse(WHATS_NEW_AT);
  if (now >= out + NEW_FOR_MS) return false;
  if (joinedAt !== null && Date.parse(joinedAt) >= out) return false;
  return seenAt === null;
}

/* ── The tours ─────────────────────────────────────────────────────────── */

export interface FeatureStep {
  /** CSS selectors, best first: the step points at the first one on the page. */
  targets: readonly string[];
  /** Pressed until a target is on the page, to bring one there. */
  reach?: string;
  title: string;
  body: string;
  side: "right" | "bottom" | "left";
  align?: "start" | "end";
}

export const PLAYLIST_ROWS_TARGET = "[data-playlist-rows]";
export const ADD_CUT_TARGET = "[data-add-cut-to-playlist]";
export const CHECKING_TARGET = '[data-clean-bar="cleaning"]';

export const FEATURE_TOURS: Record<Feature, readonly FeatureStep[]> = {
  "check-match": [
    {
      targets: ["[data-point-hint]"],
      // The room opens on the first point, which may have no question: the
      // bar's count goes to the first one that does.
      reach: "[data-clean-next]",
      title: "Answer the questions",
      body: "Yellow marks what the analysis wasn’t sure about. Watch the shot, then press Yes or No.",
      side: "left",
    },
    {
      targets: [CHECKING_TARGET],
      title: "Stop whenever you like",
      body: "Saving updates your stats. The points left will still be here when you come back.",
      side: "left",
      align: "end",
    },
    {
      targets: ["[data-clean-open-point] [data-shot-id]"],
      title: "Fix anything else",
      body: "Click any part of a shot to change it. The ··· on a point has the rest.",
      side: "left",
    },
  ],
  playlists: [
    {
      targets: ["[data-add-to-playlist-button]"],
      // A video not started has no point open, so nothing to add: the list's
      // first row opens one, from the cover as from an empty card.
      reach: '[data-point-id][role="button"]',
      title: "Add a point",
      body: "Open any point and put it in a playlist. New playlist is in the same menu.",
      side: "bottom",
    },
    {
      targets: ['[data-tour="point-filters"]'],
      title: "Or add many at once",
      body: "Filter the list, then use Add to playlist to keep every point it shows.",
      side: "left",
    },
    {
      targets: [PLAYLIST_ROWS_TARGET],
      title: "Find them here",
      body: "Your playlists sit under Video. Open one to see and play only those points.",
      side: "right",
    },
  ],
  "player-views": [
    {
      targets: ['[data-tour="player-views"]'],
      title: "Choose what players see",
      body: "Click an eye to hide it from players on this match. For every match, use Settings › Teams.",
      side: "right",
    },
    {
      targets: [PLAYLIST_ROWS_TARGET],
      title: "Playlists start hidden",
      body: "Turn on a playlist’s eye when you want your players to see it.",
      side: "right",
    },
  ],
};

/**
 * The one card shown the first time a filter is on in the Video tab. A player
 * in their own workspace has nobody to show a playlist to, so the last
 * sentence is for staff.
 */
export function playlistHintCopy(team: boolean): {
  title: string;
  body: string;
} {
  const body = "Save them once and play them back to back.";
  return {
    title: "Keep these points as a playlist",
    body: team ? `${body} Players see it only when you turn it on.` : body,
  };
}

/** Where a "Show me" goes: that match's Video tab, with the tour asked for. */
export function showMeHref(matchId: string, feature: Feature): string {
  return `/dashboard/matches/${matchId}?tab=film&${SHOW_PARAM}=${feature}`;
}
