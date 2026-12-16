import Link from "next/link";
import { ChevronRight } from "lucide-react";
import {
  MatchReportRail,
  MatchReportRailFooter,
  MatchReportSpacer,
} from "@/components/dashboard/matches/match-detail/match-report";
import { ProfileViewSwitcher } from "@/components/dashboard/team/player-profile/profile-frame";
import {
  PlayerIdentity,
  type PlayerIdentitySchool,
} from "@/components/dashboard/team/player-identity";
import { opponentPlaysLabel } from "@/components/dashboard/opponents/opponent-style";
import { PlayerSchoolLine } from "@/components/dashboard/team/player-school-line";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { getInitials } from "@/lib/data/match-utils";
import { YouPill } from "@/components/ui/you-pill";
import type { PlayerProfile } from "@/lib/data/player-profile-server";
import type { OpponentProfile } from "@/lib/data/opponent-profile-server";
import type { ScoutedPlayer } from "@/lib/data/scouted-player-server";
import { ROSTER_PLAYER_PARAM } from "@/lib/data/roster-player-cut";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

/**
 * The player profile's rail (design Q): the match report's 300px rail with
 * the scoreboard's slot taken by who the page is about, the report's switcher
 * cut to two views, two rows out to the lists, and New match where the
 * report has Share.
 *
 * Server-rendered; only the switcher is a client component, since it alone
 * moves `?tab=`. Every fact is the player's, so the rail reads the same to the
 * player and their coach — the `You` pill is the one thing that depends on
 * who is reading.
 */
export function ProfileRail({
  profile,
  school,
  isSelf,
  photoUrl,
  matchesCount,
  opponentsCount,
  newMatchHref,
}: {
  profile: PlayerProfile;
  /** The program they play for: the header's crest badge and school line. */
  school: PlayerIdentitySchool | null;
  isSelf: boolean;
  /** This player's photo, or null to draw initials. */
  photoUrl: string | null;
  /**
   * Every match of theirs the program recorded, practice sessions left out —
   * the same number as the title's facts line (`PlayerSeason.matchesPlayed`),
   * so the page shows one count. The Matches list it links to hides a match
   * with no score (`transformDbMatch`), so its rows can read a little fewer;
   * it also lists their practice sessions (`profile.practiceCount`), which
   * this number never counts.
   */
  matchesCount: number;
  /** Distinct opponents across those matches. */
  opponentsCount: number;
  /** The wizard for this athlete, or null when the viewer cannot upload. */
  newMatchHref: string | null;
}) {
  return (
    <MatchReportRail label="Player summary">
      <ProfilePlayerBlock
        profile={profile}
        school={school}
        isSelf={isSelf}
        photoUrl={photoUrl}
      />
      <ProfileViewSwitcher />

      {/* Rows in the switcher's 40px geometry, under a hairline inset like
          the scoreboard's: the tabs above stay on the page, these leave it,
          and the chevron is what says so. Each lands on the rows its number
          counts (Matches hides an unscored match). Matches takes
          `?rosterPlayer=` (`roster-player-cut.ts`): this player in EITHER
          seat, by roster id — the list's `?player=` facet reads seat one by
          name and would miss a match a teammate recorded first. Both take
          `profile.playerId`, never the URL's id — a claimed player's old
          links carry their login. A count of 0 is plain text: a link to an
          empty list is a door to nothing. Matches stays a link while there
          is practice to list, even at "0 matches": practice is never
          counted, and the list is where it is shown. */}
      <div className="mx-6 mt-2.5 h-px bg-[var(--border-hairline)]" />
      <nav
        aria-label="More about this player"
        className="flex flex-col gap-0.5 px-3 pt-2.5"
      >
        <RailRow
          label="Matches"
          count={matchesCount}
          linked={matchesCount + profile.practiceCount > 0}
          href={`/dashboard/matches?${ROSTER_PLAYER_PARAM}=${encodeURIComponent(profile.playerId)}`}
        />
        <RailRow
          label="Opponents"
          count={opponentsCount}
          href={`/dashboard/opponents?facedBy=${profile.playerId}`}
        />
      </nav>

      <MatchReportSpacer />
      {newMatchHref && (
        <MatchReportRailFooter>
          <Link
            href={newMatchHref}
            className={cn(advButton("primary", "md"), "w-full")}
          >
            New match
          </Link>
        </MatchReportRailFooter>
      )}
    </MatchReportRail>
  );
}

/** `viewRowClass`'s inactive row, as a way out of the page. */
const RAIL_ROW =
  "flex h-10 items-center gap-2 rounded-[var(--radius-element)] px-3 text-[13px]";

function RailRow({
  label,
  href,
  count,
  linked = count > 0,
}: {
  label: string;
  /**
   * Where the row's rows are listed. Omitted when no list can be cut to them
   * yet: the row is then a plain fact, with its real count.
   */
  href?: string;
  /** What the row counts; 0 draws it as plain text, not a link. */
  count: number;
  /** Whether the destination has rows; defaults to "the count is not 0". */
  linked?: boolean;
}) {
  if (!linked || !href) {
    return (
      <span className={cn(RAIL_ROW, "text-[var(--nav-fg)]")}>
        <span className="min-w-0 flex-1 truncate">{label}</span>
        <span className="tabular text-[12px]">{href ? 0 : count}</span>
      </span>
    );
  }
  return (
    <Link
      href={href}
      className={cn(
        RAIL_ROW,
        "text-[var(--nav-fg)] transition-colors duration-[var(--duration-hover)] ease-[var(--ease-primary)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
      )}
    >
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <span className="tabular text-[12px] text-[var(--nav-fg)]">{count}</span>
      <ChevronRight
        className="size-3 text-[var(--ink-300)]"
        strokeWidth={1.5}
        aria-hidden="true"
      />
    </Link>
  );
}

/**
 * The header's slot: the scoreboard's, in its geometry (no card, a hairline
 * that stops 12px short of each rail edge).
 */
function PlayerBlock({ children }: { children: React.ReactNode }) {
  return (
    <div className="px-3">
      <div
        className="border-b border-[var(--border-hairline)]"
        style={{ padding: "18px 13px 20px" }}
      >
        {children}
      </div>
    </div>
  );
}

/**
 * Who the page is about. The block itself is `PlayerIdentity`, profile header
 * D, which the opponent profile below draws too: the avatar with the
 * program's crest as a badge, the name (wrapping, never truncated) with the
 * Coach-managed glyph on a teammate's unclaimed profile and `You` on the
 * viewer's own page, the school, then Record, Lineup and Plays. Lineup is the
 * roster's own `lineup_spot`, so here it has no date.
 *
 * Facts are plain words, never outline pills: a pill is a state the account
 * is in, and these are facts about the player.
 */
export function ProfilePlayerBlock({
  profile,
  school,
  isSelf,
  photoUrl,
}: {
  profile: PlayerProfile;
  school: PlayerIdentitySchool | null;
  isSelf: boolean;
  photoUrl: string | null;
}) {
  return (
    <PlayerBlock>
      <PlayerIdentity
        name={profile.name}
        nameAs="p"
        photoUrl={photoUrl}
        school={school}
        pill={isSelf ? <YouPill /> : null}
        coachManaged={profile.managedBy === "coach" && !isSelf}
        wins={profile.wins}
        losses={profile.losses}
        form={profile.form}
        lineupSpot={profile.lineupSpot}
        plays={opponentPlaysLabel(profile.hand, profile.backhand)}
      />
    </PlayerBlock>
  );
}

/**
 * The personal Statistics page's rail (`/dashboard/statistics`): the roster
 * profile's, about the viewer in their own personal workspace (board
 * FullPersonal). The parts are the same — the block, `ProfileViewSwitcher`,
 * the two rows out to the lists, New match at the foot — and what changes is
 * what a personal workspace has:
 *
 *   - the block is the viewer's avatar and name, and their school under it
 *     only when one is passed. No crest (no program), no Record / Lineup /
 *     Plays list (a lineup is a roster's, and the season below is the
 *     record), no Coach-managed glyph (nobody manages a personal account but
 *     its owner), no `You` pill and no "Personal" subtitle: the whole
 *     workspace is theirs, so a mark saying so marks nothing;
 *   - Matches and Opponents open the workspace's own lists unfiltered — a
 *     personal list holds only the viewer's matches already — and a count of
 *     0 is plain text, as on the roster profile;
 *   - New match always opens the wizard: the viewer may always upload into
 *     their own workspace.
 */
export function PersonalProfileRail({
  name,
  photoUrl,
  school,
  matchesCount,
  opponentsCount,
}: {
  /** The viewer's display name (`Viewer.name`). */
  name: string;
  /** Their profile photo, or null to draw initials. */
  photoUrl: string | null;
  /** Their school, or null to draw no school line. */
  school: string | null;
  /** Their personal matches, practice and scouting left out (`PersonalSeasonSummary`). */
  matchesCount: number;
  /** Distinct opponents across those matches. */
  opponentsCount: number;
}) {
  return (
    <MatchReportRail label="Player summary">
      <PersonalPlayerBlock name={name} photoUrl={photoUrl} school={school} />
      <ProfileViewSwitcher />

      <div className="mx-6 mt-2.5 h-px bg-[var(--border-hairline)]" />
      <nav
        aria-label="More about you"
        className="flex flex-col gap-0.5 px-3 pt-2.5"
      >
        <RailRow
          label="Matches"
          count={matchesCount}
          href="/dashboard/matches"
        />
        <RailRow
          label="Opponents"
          count={opponentsCount}
          href="/dashboard/opponents"
        />
      </nav>

      <MatchReportSpacer />
      <MatchReportRailFooter>
        <Link
          href="/dashboard/matches/new"
          className={cn(advButton("primary", "md"), "w-full")}
        >
          New match
        </Link>
      </MatchReportRailFooter>
    </MatchReportRail>
  );
}

/**
 * The personal rail's block: `PlayerIdentity`'s header row (header D) alone —
 * the 44px avatar beside the name, which wraps and is never truncated — with
 * no crest badge and no facts list under it.
 */
function PersonalPlayerBlock({
  name,
  photoUrl,
  school,
}: {
  name: string;
  photoUrl: string | null;
  school: string | null;
}) {
  return (
    <PlayerBlock>
      <div className="flex items-start gap-3">
        <PersonAvatar
          initials={getInitials(name)}
          photoUrl={photoUrl}
          className="size-11 shrink-0 text-[13px] font-light"
        />
        <div className="flex min-w-0 flex-1 flex-col gap-[3px] pt-px">
          <p className="text-[16px] leading-[22px] font-normal [text-wrap:balance] [overflow-wrap:anywhere] text-[var(--ink-900)]">
            {name}
          </p>
          {school && (
            <PlayerSchoolLine name={school} abbrev={null} conference={null} />
          )}
        </div>
      </div>
    </PlayerBlock>
  );
}

/**
 * The opponent profile's rail (`/dashboard/opponents/[playerId]`): the roster
 * profile's, about a player who is somebody else's. What differs is the data,
 * never the parts:
 *
 *   - the header is the roster profile's own (`PlayerIdentity`, header D):
 *     Record is THEIRS, from the matches against the team (the Opponents table
 *     prints the same matches from the team's side), and Lineup is the team's
 *     recorded `lineup_spot` with the date it was last true;
 *   - Matches opens the Matches list cut to exactly the matches it counts.
 *     Opponents is a plain count: no list holds the people an opponent played;
 *   - the foot is "Upload scouting film", absent when the viewer cannot
 *     upload it (`uploadHref` null), as New match is.
 */
export function OpponentProfileRail({
  profile,
  matchesHref,
  uploadHref,
}: {
  profile: Pick<
    OpponentProfile,
    | "name"
    | "school"
    | "hand"
    | "backhand"
    | "wins"
    | "losses"
    | "form"
    | "opponentsCount"
  > & {
    sides: readonly unknown[];
    scouted: Pick<ScoutedPlayer, "lineupSpot" | "lineupAsOf"> | null;
  };
  /** The Matches list cut to this opponent. */
  matchesHref: string;
  /** The wizard for scouting film, or null when the viewer cannot upload it. */
  uploadHref: string | null;
}) {
  return (
    <MatchReportRail label="Player summary">
      <PlayerBlock>
        <PlayerIdentity
          name={profile.name}
          nameAs="p"
          school={profile.school}
          wins={profile.wins}
          losses={profile.losses}
          form={profile.form}
          noRecordLabel="No record against your team"
          lineupSpot={profile.scouted?.lineupSpot ?? null}
          scouted
          lineupAsOf={profile.scouted?.lineupAsOf ?? null}
          plays={opponentPlaysLabel(profile.hand, profile.backhand)}
        />
      </PlayerBlock>
      <ProfileViewSwitcher />

      <div className="mx-6 mt-2.5 h-px bg-[var(--border-hairline)]" />
      <nav
        aria-label="More about this player"
        className="flex flex-col gap-0.5 px-3 pt-2.5"
      >
        <RailRow
          label="Matches"
          count={profile.sides.length}
          href={matchesHref}
        />
        <RailRow label="Opponents" count={profile.opponentsCount} />
      </nav>

      <MatchReportSpacer />
      {uploadHref && (
        <MatchReportRailFooter>
          <Link
            href={uploadHref}
            className={cn(advButton("primary", "md"), "w-full")}
          >
            Upload scouting film
          </Link>
        </MatchReportRailFooter>
      )}
    </MatchReportRail>
  );
}
