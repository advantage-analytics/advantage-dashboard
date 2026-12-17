import {
  formatScoreboardStatus,
  scoreWinner,
  type MatchScore,
} from "@/lib/data/match-utils";
import { PLAYLIST_PARAM } from "@/components/dashboard/matches/match-detail/report-view";
import type { MatchPlaylist } from "@/lib/data/match-playlists-logic";
import type { NoteAuthor, PointNote } from "@/lib/data/point-notes";
import {
  insightAccessForViewer,
  type MatchPlayerOverrides,
} from "@/lib/workspace/players-see-insights";
import type { ProgramRole } from "@/lib/workspace/types";

/**
 * Pure helpers for the public share page (`/m/[token]`). No server imports,
 * so the offline specs can load them directly.
 */

/** What a share link may show of the report's two insight views. */
export interface SharedInsightViews {
  statistics: boolean;
  visualizations: boolean;
}

/**
 * What a live link shows, decided on every view rather than when the link was
 * made, so a later hold, setting or roster change reaches links already sent.
 * `null` for a match held from players: a held match has no link, whoever
 * made it.
 *
 * On a team match the link's own choices stand only for a link made by the
 * team's staff (owner, coach, staff) or an admin (`sharerKeepsLink`). Any
 * other maker, a player or someone no longer on the team, gets no more than a
 * player may open (`insightAccessForViewer`): a view the team or the match
 * keeps from players is off on the link too, whatever the link row says. A
 * link written straight into `match_share_links` meets the same rule, because
 * it is applied here and not only in the Share popover. A personal match has
 * no team to say otherwise.
 */
export function sharedInsightViews(facts: {
  held: boolean;
  matchProgramId: string | null | undefined;
  sharerKeepsLink: boolean;
  playersSeeInsights: boolean | null | undefined;
  overrides?: Partial<MatchPlayerOverrides> | null;
  /** The link row's own choices. */
  link: SharedInsightViews;
}): SharedInsightViews | null {
  if (facts.held) return null;
  if (!facts.matchProgramId || facts.sharerKeepsLink) return facts.link;
  const access = insightAccessForViewer({
    matchProgramId: facts.matchProgramId,
    role: "player",
    playersSeeInsights: facts.playersSeeInsights,
    overrides: facts.overrides,
  });
  return {
    statistics: facts.link.statistics && access.statistics === "open",
    visualizations:
      facts.link.visualizations && access.visualizations === "open",
  };
}

/** The roles whose links keep their own choices on a team match. */
export const LINK_KEEPING_ROLES: readonly ProgramRole[] = [
  "owner",
  "coach",
  "staff",
];

/**
 * The token in a share URL, decoded — or "" when the percent-encoding is
 * malformed (a link cut off mid-escape by a mail client). "" reads as an
 * unknown token everywhere, so the reader lands on "That link isn't valid"
 * rather than an error screen. `decodeURIComponent` throws `URIError` on bad
 * input; nothing on the public route may let that escape.
 */
export function readShareToken(raw: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    return "";
  }
}

/**
 * Who the public page may say won: "player1", "player2", or null when the
 * match does not settle it.
 *
 * Read from the RAW score, never from `Match.score.winner` — the dashboard
 * transform defaults that to player2 when the score cannot say (no score,
 * level sets), which is harmless inside the app and a false "def." on a
 * public link. An unfinished match has no winner either, whatever the sets
 * show.
 */
export function sharedMatchWinner(
  score: MatchScore | null | undefined,
  matchContext: string | undefined,
): "player1" | "player2" | null {
  if (formatScoreboardStatus(matchContext) === "UNFINISHED") return null;
  return scoreWinner(score);
}

/** "A def. B" with the winner first, or "A vs B" when nobody won. */
export function sharedMatchPair(
  player1: string,
  player2: string,
  winner: "player1" | "player2" | null,
): string {
  if (winner === "player1") return `${player1} def. ${player2}`;
  if (winner === "player2") return `${player2} def. ${player1}`;
  return `${player1} vs ${player2}`;
}

/**
 * The dashboard's match transforms used to fill a missing tournament with the
 * placeholder "Unknown Event"; they now carry null, and the app prints a muted
 * "No event". The literal can still arrive — a row stored with it, or a caller
 * that predates the change — and on a public link, a preview card or an email
 * subject it would read as a fact about the match. Public surfaces ask this
 * instead: the real name, or null.
 */
export const UNKNOWN_EVENT_PLACEHOLDER = "Unknown Event";

export function realTournamentName(
  name: string | null | undefined,
): string | null {
  const trimmed = name?.trim();
  if (!trimmed || trimmed === UNKNOWN_EVENT_PLACEHOLDER) return null;
  return trimmed;
}

/**
 * May a public link show the match's video right now? Asked every time the
 * link is read, about the person who ADDED the video
 * (`match_share_links.video_shared_by`) — the database asked the same
 * question of them when they ticked the box, and this is its twin
 * (`can_share_match_video`), so the answer changing is what takes the video
 * back off the page: a program that turns "players can share video" off, a
 * coach who leaves the staff, a player no longer on the match, an account
 * that is gone.
 *
 *   - nobody on record → never;
 *   - they may no longer share the match at all (`can_share_match`: its
 *     uploader, a seated player, or the program's staff) → no;
 *   - a personal match → yes;
 *   - a team match → they are on the program's staff today, or the program
 *     lets its players share video.
 */
export function sharedVideoAllowed(link: {
  /** Who added the video; null when their account is gone. */
  sharerId: string | null;
  programId: string | null;
  /** The sharer's role on the match's program today; null when not a member. */
  sharerRole: string | null;
  /** The sharer uploaded the match or holds one of its two seats. */
  sharerOnMatch: boolean;
  playersCanShareVideo: boolean;
  /**
   * The sharer is a platform admin (`users.is_admin`, which no account can set
   * on itself). An admin uploads a match FOR a program without joining it, so
   * the program's staff and player rules say nothing about them. Only on a
   * match they uploaded or sit in: the flag is not a pass to any match.
   */
  sharerIsAdmin: boolean;
  /**
   * Scouting film (`matches.scouting`). A program's film is its staff's alone,
   * so having uploaded it vouches for nothing once the sharer is off the staff
   * (`can_read_match`, which `can_share_match` asks in the database).
   */
  scouting: boolean;
}): boolean {
  if (!link.sharerId) return false;
  const isStaff =
    link.programId !== null &&
    (link.sharerRole === "owner" ||
      link.sharerRole === "coach" ||
      link.sharerRole === "staff");
  if (!link.sharerOnMatch && !isStaff) return false;
  if (!link.programId) return true;
  if (link.scouting) return isStaff;
  return isStaff || link.playersCanShareVideo || link.sharerIsAdmin;
}

/**
 * What a public link shows, in words — the rail footer on `/m/[token]` and
 * the Share popover's closing note print the same phrase, after a date, in
 * about 220px, so it names the one fact the rail's own switcher does not
 * make obvious rather than listing every view ("Statistics and
 * visualizations" wrapped the footer onto a second line): whether the video
 * is there.
 */
export function shareScopeLabel(scope: {
  visualizations: boolean;
  video: boolean;
}): string {
  if (scope.video) return "With video";
  return scope.visualizations ? "No video" : "Statistics only";
}

/* ── The Video tab's cut, on a link ──────────────────────────────────────── */

/**
 * What the Share popover may put on a public link beside the token: the
 * Video tab's applied cut, as the address bar carries it — `?f=` (the
 * shared filters, `match-filters/model.ts`) and/or `?pn=` (a point set,
 * `lib/match-video/point-set.ts`). An answer's "Watch" link lands with
 * both, so a coach or a parent can be sent exactly those points
 * (roadmap 6.3).
 */
export interface FilmSharePreset {
  /** The serialized shared filters, or null. */
  filters: string | null;
  /** The serialized point set, or null. */
  points: string | null;
}

/**
 * The preset the current page holds, read off its query string: only on
 * the Video tab (`tab=film`), and only while a cut is applied. Null for
 * every other page and for an unfiltered film — there is nothing to carry.
 */
export function filmSharePresetOf(
  search: string | URLSearchParams,
): FilmSharePreset | null {
  const query = new URLSearchParams(search.toString());
  if (query.get("tab") !== "film") return null;
  const filters = query.get("f")?.trim() || null;
  const points = query.get("pn")?.trim() || null;
  return filters || points ? { filters, points } : null;
}

/**
 * The public URL with the preset on it: `?tab=film` (the share page's own
 * view parameter, `report-view.ts`), then `f` and `pn` as the Video tab
 * reads them. Whatever query the URL already carried is kept.
 */
export function withFilmSharePreset(
  url: string,
  preset: FilmSharePreset,
): string {
  const [base, hash = ""] = url.split("#", 2);
  const [path, search = ""] = base.split("?", 2);
  const query = new URLSearchParams(search);
  query.set("tab", "film");
  if (preset.filters) query.set("f", preset.filters);
  else query.delete("f");
  if (preset.points) query.set("pn", preset.points);
  else query.delete("pn");
  return `${path}?${query.toString()}${hash ? `#${hash}` : ""}`;
}

/* ── The open playlist, on a link ────────────────────────────────────────── */

/**
 * The public URL opened on one playlist: `?tab=film` and `?pl=<id>`, the
 * same parameter the report's own address bar carries (`PLAYLIST_PARAM`,
 * `report-view.ts`). Added to the copied URL the way the film preset is,
 * and stored nowhere: no column, row or action records it, so the link
 * itself is unchanged and the choice lives only in the URL handed out.
 * Whatever query the URL already carried (a film preset's `pn`) is kept.
 */
export function withPlaylistShare(url: string, playlistId: string): string {
  const [base, hash = ""] = url.split("#", 2);
  const [path, search = ""] = base.split("?", 2);
  const query = new URLSearchParams(search);
  query.set("tab", "film");
  query.set(PLAYLIST_PARAM, playlistId);
  return `${path}?${query.toString()}${hash ? `#${hash}` : ""}`;
}

/* ── Playlists and staff notes, on a link ────────────────────────────────── */

/**
 * The public page is read signed out, through the service role, so nothing
 * in the database filters these rows for it: the functions below ARE the
 * access rule for playlists and point notes on a link
 * (`getSharedMatchData`). They return new objects holding only what the
 * page draws: no user id of any kind leaves them.
 */

/** A playlist as a link reader gets it: its name, its note and its points. */
export interface SharedPlaylist {
  id: string;
  name: string;
  note: string | null;
  /** No order of its own: the Video view lists them in match order. */
  pointIds: string[];
}

/** Who wrote a staff note, as the public card prints them. */
export interface SharedNoteAuthor {
  /** Their display name; null when their profile has none (never an email). */
  name: string | null;
  initials: string;
  avatarUrl: string | null;
}

/** One staff-written point note on a link. Carries no author id. */
export interface SharedNote {
  id: string;
  pointId: string;
  body: string;
  createdAt: string;
  author: SharedNoteAuthor;
}

/** The `program_members` roles that write as staff. */
export const SHARED_NOTE_STAFF_ROLES = ["owner", "coach", "staff"] as const;

/**
 * The playlists a link shows: the ones whose eye is on
 * (`visible_to_players`), and none at all on scouting film, which has no
 * player audience (the same two conditions as the table's own read policy
 * for a player). A point id that is not one of the match's points is
 * dropped.
 */
export function sharedPlaylists(
  rows: readonly {
    id: string;
    name: string;
    note: string | null;
    visible_to_players: boolean;
    match_playlist_items?: readonly { point_id: string }[] | null;
  }[],
  match: { scouting: boolean; pointIds: ReadonlySet<string> },
): SharedPlaylist[] {
  if (match.scouting) return [];
  return rows
    .filter((row) => row.visible_to_players === true)
    .map((row) => ({
      id: row.id,
      name: row.name,
      note: row.note,
      pointIds: (row.match_playlist_items ?? [])
        .map((item) => item.point_id)
        .filter((pointId) => match.pointIds.has(pointId)),
    }));
}

/**
 * Whose notes a link may show. On a team match (`program_id` set): the
 * members of THAT program whose role is owner, coach or staff. On a personal
 * match: the user who created it. A player, a member of another program and
 * anyone who has left the staff are not in the set, so their notes (a
 * player's reply included) never reach a link.
 */
export function sharedNoteStaffIds(
  match: { programId: string | null; createdBy: string | null },
  members: readonly { user_id: string; role: string | null }[],
): Set<string> {
  if (!match.programId) {
    return new Set(match.createdBy ? [match.createdBy] : []);
  }
  const staffRoles: readonly string[] = SHARED_NOTE_STAFF_ROLES;
  return new Set(
    members
      .filter(
        (member) => member.role !== null && staffRoles.includes(member.role),
      )
      .map((member) => member.user_id),
  );
}

/**
 * The notes a link shows: the ones written by someone in `staff` (a map from
 * `sharedNoteStaffIds`' ids to how each is printed) on one of the match's
 * points, in the order given. Everything else is dropped, and the author's
 * id is used only to look them up.
 */
export function sharedStaffNotes(
  rows: readonly {
    id: string;
    point_id: string;
    author_id: string;
    body: string;
    created_at: string;
  }[],
  staff: ReadonlyMap<string, SharedNoteAuthor>,
  pointIds: ReadonlySet<string>,
): SharedNote[] {
  const notes: SharedNote[] = [];
  for (const row of rows) {
    const author = staff.get(row.author_id);
    if (!author || !pointIds.has(row.point_id)) continue;
    notes.push({
      id: row.id,
      pointId: row.point_id,
      body: row.body,
      createdAt: row.created_at,
      author: { ...author },
    });
  }
  return notes;
}

/* ── …and on the page ────────────────────────────────────────────────────── */

/**
 * A link's playlists in the shape the report reads (`MatchPlaylist`), for
 * the read-only playlists provider on `/m/[token]`. Every one is shown to
 * players (the link carries no other kind), and none names its creator: the
 * link carries no user id, so the playlist note's byline reads "Playlist
 * note" alone.
 */
export function sharedPlaylistsForReport(
  matchId: string,
  playlists: readonly SharedPlaylist[],
): MatchPlaylist[] {
  return playlists.map((playlist) => ({
    id: playlist.id,
    matchId,
    name: playlist.name,
    note: playlist.note,
    visibleToPlayers: true,
    createdBy: null,
    createdAt: "",
    updatedAt: "",
    pointIds: [...playlist.pointIds],
  }));
}

/** A link's staff notes, grouped for the This point card. */
export interface SharedNotesByPoint {
  /** Each point's notes, oldest first (the order the link gave them). */
  byPoint: Map<string, PointNote[]>;
  /**
   * How each note's writer is printed, keyed by the note's own id — the link
   * carries no author id, so each note is its own author key and no two
   * notes are ever tied to one person by an id.
   */
  authors: Map<string, NoteAuthor>;
}

/**
 * Groups a link's staff notes by point, as `PointNote`s the card's thread
 * draws. A writer whose profile has no name prints as "Staff" — every note on
 * a link is a staff note — never as the dashboard's "Teammate".
 */
export function sharedNotesByPoint(
  notes: readonly SharedNote[],
): SharedNotesByPoint {
  const byPoint = new Map<string, PointNote[]>();
  const authors = new Map<string, NoteAuthor>();
  for (const note of notes) {
    const list = byPoint.get(note.pointId) ?? [];
    list.push({
      id: note.id,
      pointId: note.pointId,
      authorId: note.id,
      body: note.body,
      createdAt: note.createdAt,
      editedAt: null,
    });
    byPoint.set(note.pointId, list);
    authors.set(note.id, {
      name: note.author.name ?? "Staff",
      initials: note.author.initials,
      avatarUrl: note.author.avatarUrl,
    });
  }
  return { byPoint, authors };
}
