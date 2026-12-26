import { pointsWord } from "@/lib/data/match-playlists-logic";
import { withPlaylistShare } from "@/lib/data/match-share-format";
import { shortName } from "@/lib/data/match-utils";
import type {
  MatchNews,
  NewsActor,
  NoteNews,
  PlaylistNews,
} from "@/lib/data/match-news";

/**
 * The tray's rows for what people did on a match: a playlist shared with the
 * reader, notes on its points. Pure, so a spec can pin every string.
 *
 * One row per playlist; one per person per match for notes, quoting the
 * newest. A row is unread until what it names is opened, and a read one leaves
 * a week after it happened. Players read "vs Ellis"; staff, who have many
 * players' matches here, read both names.
 */

/** A read row stays this long after the thing itself. */
export const READ_NEWS_DAYS = 7;
/** Enough for a busy week; the match itself is the full answer. */
const MAX_ROWS = 12;

export interface NewsRow {
  key: string;
  kind: "playlist" | "notes";
  href: string;
  actor: NewsActor;
  actorName: string;
  /** What follows the name. */
  verb: string;
  /** Set in medium after the verb: the playlist's name. */
  object: string | null;
  /** The second line, cut short when it does not fit. */
  detail: string;
  /** After it, never cut: which match. */
  match: string;
  at: string;
  read: boolean;
  /** Playlists or notes in this row still unread. */
  unread: number;
}

function lastName(name: string | null): string {
  const parts = (name ?? "").trim().split(/\s+/);
  return parts[parts.length - 1] || "Unknown";
}

export function newsMatchLabel(
  item: Pick<PlaylistNews, "player1Name" | "player2Name" | "seatTwo">,
  staff: boolean,
): string {
  if (staff)
    return `${lastName(item.player1Name)} vs ${lastName(item.player2Name)}`;
  const opponent = item.seatTwo ? item.player1Name : item.player2Name;
  return `vs ${shortName(opponent ?? "Unknown", 16)}`;
}

function notesVerb(notes: readonly NoteNews[]): string {
  if (notes.length > 1) return `left ${notes.length} notes`;
  return notes[0].replied ? "replied to your note" : "left a note";
}

const NAMELESS = "Someone on your team";

export function newsRows(
  news: MatchNews,
  { staff, now }: { staff: boolean; now: Date },
): NewsRow[] {
  const keepReadSince = now.getTime() - READ_NEWS_DAYS * 86_400_000;
  const stays = (item: { read: boolean; at: string }) =>
    !item.read || Date.parse(item.at) >= keepReadSince;

  const rows: NewsRow[] = news.playlists
    .filter((p) => p.forMe && stays(p))
    .map((p) => ({
      key: `playlist-${p.id}`,
      kind: "playlist",
      href: withPlaylistShare(`/dashboard/matches/${p.matchId}`, p.id),
      actor: p.actor,
      actorName: p.actor.name ?? NAMELESS,
      verb: "shared",
      object: p.name,
      detail: pointsWord(p.pointCount),
      match: newsMatchLabel(p, staff),
      at: p.at,
      read: p.read,
      unread: p.read ? 0 : 1,
    }));

  const groups = new Map<string, NoteNews[]>();
  for (const note of news.notes) {
    if (!note.forMe || !stays(note)) continue;
    const key = `${note.matchId}-${note.actor.id ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), note]);
  }
  for (const [key, all] of groups) {
    const unread = all.filter((note) => !note.read);
    const shown = (unread.length > 0 ? unread : all).toSorted(
      (a, b) => Date.parse(b.at) - Date.parse(a.at),
    );
    const latest = shown[0];
    const matchPath = `/dashboard/matches/${latest.matchId}`;
    rows.push({
      key: `notes-${key}`,
      kind: "notes",
      href: latest.playlistId
        ? withPlaylistShare(matchPath, latest.playlistId)
        : `${matchPath}?tab=film&point=${latest.pointId}`,
      actor: latest.actor,
      actorName: latest.actor.name ?? NAMELESS,
      verb: notesVerb(shown),
      object: null,
      detail: `“${latest.body.replace(/\s+/g, " ").trim()}”`,
      // A reply can be on a teammate's match, so it names both players.
      match: newsMatchLabel(latest, staff || latest.replied),
      at: latest.at,
      read: unread.length === 0,
      unread: unread.length,
    });
  }
  return rows
    .sort(
      (a, b) =>
        Number(a.read) - Number(b.read) || Date.parse(b.at) - Date.parse(a.at),
    )
    .slice(0, MAX_ROWS);
}
