import { pointsWord } from "@/lib/data/match-playlists-logic";
import { withPlaylistShare } from "@/lib/data/match-share-format";
import { emailOrigin } from "@/lib/site-url";
import { formatMatchDayLong } from "@/lib/data/match-day";
import {
  preferenceNote,
  renderEmail,
  renderText,
  type EmailContent,
} from "../shell";
import type { EmailMessage } from "../send";

export interface PlaylistSharedInput {
  to: string;
  matchId: string;
  /** The newest of them: what the button opens. */
  playlistId: string;
  /** Every playlist shared on this match since the last look, newest first. */
  playlistNames: readonly string[];
  /** Points in the newest one. */
  pointCount: number;
  /** Null when the account has no name, or is gone. */
  sharerName: string | null;
  opponentName: string;
  /** `matches.date`: a calendar day, not a moment. */
  matchDate: string | null;
}

/**
 * "Dana Reid shared a playlist with you" — to the player in the match, ten
 * minutes after a coach turned the playlist's eye on, so a tap by mistake
 * sends nothing and several shared together make one email.
 *
 * One per match per player, ever: later ones show in Activity.
 */
export function playlistSharedEmail(input: PlaylistSharedInput): EmailMessage {
  const {
    to,
    matchId,
    playlistId,
    playlistNames,
    pointCount,
    sharerName,
    opponentName,
    matchDate,
  } = input;
  const who = sharerName ?? "Your coach";
  const many = playlistNames.length > 1;
  const count = pointsWord(pointCount);
  const day = matchDate ? ` on ${formatMatchDayLong(matchDate)}` : "";
  const match = `your match against ${opponentName}`;
  const names = new Intl.ListFormat("en-US").format([...playlistNames]);
  const heading = many
    ? `${who} shared ${playlistNames.length} playlists with you`
    : `${who} shared a playlist with you`;

  const content: EmailContent = {
    preheader: many
      ? `${names}: from ${match}.`
      : `${playlistNames[0]}: ${count} from ${match}.`,
    eyebrow: "Playlist",
    heading,
    body: many
      ? [
          `${names} are from ${match}${day}. Open one to play its points one after another.`,
        ]
      : [
          `${playlistNames[0]} has ${count} from ${match}${day}. Open it to play them one after another.`,
        ],
    cta: {
      label: many ? "Watch the playlists" : "Watch the playlist",
      url: withPlaylistShare(
        `${emailOrigin()}/dashboard/matches/${matchId}`,
        playlistId,
      ),
    },
    note: preferenceNote("Email me when a coach shares a playlist"),
  };

  return {
    to,
    subject: heading,
    html: renderEmail(content),
    text: renderText(content),
    tags: { type: "playlist_shared" },
  };
}
