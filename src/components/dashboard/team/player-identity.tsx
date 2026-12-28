import { CoachManagedMark } from "@/components/ui/coach-managed-mark";
import { EmptyMark } from "@/components/ui/empty-mark";
import { FormStrip } from "@/components/dashboard/shared/form-strip";
import { PlayerSchoolLine } from "@/components/dashboard/team/player-school-line";
import type { FormBar } from "@/lib/data/form-bar";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { getInitials } from "@/lib/data/match-utils";
import { recordLabel } from "@/lib/data/player-profile";
import { crestLetters } from "@/lib/ui/crest-letters";
import { formatShortDate } from "@/lib/ui/date-format";
import { cn } from "@/lib/utils";

/** The school a player plays for, as the header draws it. */
export interface PlayerIdentitySchool {
  /** `programs.school_name`, the full official name, shown on hover. */
  name: string;
  /** `programs.school_abbrev` ("UGA"); null falls back to `name`. */
  abbrev: string | null;
  conference: string | null;
  /** The crest's public URL, or null to draw its letter. */
  crestUrl: string | null;
}

/**
 * Who a player is, at the head of a player profile's rail: profile header D
 * (picked 2026-11-25). One layout for the roster profile and the scouting
 * profile; the two differ only in their data.
 *
 *   - the header: a 44px avatar carrying the program's crest as an 18px badge
 *     at its bottom-right (a 2px ring in the card's surface colour lifts it
 *     off the avatar), beside the name; under the name the school
 *     (`PlayerSchoolLine`). A player whose school the viewer may not read has
 *     neither;
 *   - a labelled list at full width, Record (the record and the form strip),
 *     Lineup ("#2 singles") and Plays, whose values start on the name's left
 *     edge (56px = the avatar's 44 + the 12px gap). Every row is always drawn
 *     and an unknown value is the table's own dash (`EmptyMark`), so the three
 *     facts sit at the same height on every profile.
 *
 * Lineup carries its date only on a scouted player (`scouted`), whose lineup
 * is somebody else's and goes stale week to week. A roster player's lineup is
 * the program's own, current by definition, so it has none.
 *
 * The name WRAPS, never truncates: a person's name on their own record is the
 * one thing this block exists to show, and a tooltip is no fix for a clipped
 * one. `items-start` keeps the avatar level with the first line of a name
 * that runs to two, and `overflow-wrap:anywhere` breaks a single unbroken
 * word rather than letting it run out of a 250px rail.
 *
 * Coach-managed is `CoachManagedMark` (`ui/coach-managed-mark.tsx`) straight
 * after the name, and the viewer's own `You` pill follows it, both beside
 * the name, so the school line holds the school only.
 */
export function PlayerIdentity({
  name,
  photoUrl = null,
  school = null,
  pill = null,
  coachManaged = false,
  wins = 0,
  losses = 0,
  form = [],
  noRecordLabel = "No record yet",
  lineup = true,
  lineupSpot = null,
  scouted = false,
  lineupAsOf = null,
  plays = null,
  nameAs = "h2",
}: {
  name: string;
  photoUrl?: string | null;
  /** The program they play for; null draws no badge and no school line. */
  school?: PlayerIdentitySchool | null;
  /** The one pill that depends on who is reading: today only `YouPill`, drawn beside the name. */
  pill?: React.ReactNode;
  coachManaged?: boolean;
  wins?: number;
  losses?: number;
  form?: readonly FormBar[];
  /** What an empty Record says to a reader. */
  noRecordLabel?: string;
  /** False where no lineup can exist (a personal opponent): no row at all. */
  lineup?: boolean;
  /** Their singles line, or null. */
  lineupSpot?: number | null;
  /**
   * A scouted player, not one of the program's own. Its one effect here is
   * the Lineup row's date, drawn for a scouted player alone.
   */
  scouted?: boolean;
  /** The moment a scouted lineup was last set; ignored unless `scouted`. */
  lineupAsOf?: string | null;
  /** The Opponents table's wording ("Right · Two-handed"), or null. */
  plays?: string | null;
  /**
   * The name's element: `h2` by default; the profile rail passes `p`, because the page's own heading already names the
   * player and the rail is a summary beside it.
   */
  nameAs?: "h2" | "p";
}) {
  const decided = wins + losses;
  const Heading = nameAs;
  const asOf = scouted && lineupAsOf ? formatShortDate(lineupAsOf) : null;

  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-start gap-3">
        <span className="relative size-11 shrink-0">
          <PersonAvatar
            initials={getInitials(name)}
            photoUrl={photoUrl}
            className="size-11 text-[13px] font-light"
          />
          {school && <CrestBadge school={school} />}
        </span>
        <div className="flex min-w-0 flex-1 flex-col gap-[3px] pt-px">
          <Heading className="text-[16px] leading-[22px] font-normal [text-wrap:balance] [overflow-wrap:anywhere] text-[var(--ink-900)]">
            {name}
            {coachManaged && <CoachManagedMark className="ml-1.5" />}
            {/* `You` is identity, not standing, so it sits beside the name
                (Settings Pages rule, `reference/settings.md`), never on the
                school line. */}
            {pill && (
              <span className="ml-2 inline-flex align-[2px]">{pill}</span>
            )}
          </Heading>
          {school && (
            <span data-school-line="" className="contents">
              <PlayerSchoolLine
                name={school.name}
                abbrev={school.abbrev}
                conference={school.conference}
              />
            </span>
          )}
        </div>
      </div>

      <dl className="grid grid-cols-[56px_minmax(0,1fr)] items-center gap-y-1.5 text-[12px] leading-[18px]">
        <dt className="text-[var(--ink-600)]">Record</dt>
        <dd className="flex h-7 items-center gap-2">
          {decided > 0 && (
            <span className="tabular text-[var(--ink-900)]">
              {recordLabel(wins, losses)}
            </span>
          )}
          {form.length > 0 && <FormStrip bars={form} />}
          {decided === 0 && form.length === 0 && (
            <EmptyMark label={noRecordLabel} />
          )}
        </dd>
        {lineup && (
          <>
            <dt className="text-[var(--ink-600)]">Lineup</dt>
            <dd className="tabular text-[var(--ink-900)]">
              {lineupSpot !== null ? (
                <>
                  {`#${lineupSpot} singles`}
                  {asOf && (
                    <span className="text-[var(--ink-600)]">
                      {" "}
                      · As of {asOf}
                    </span>
                  )}
                </>
              ) : (
                <EmptyMark label="No lineup spot recorded" />
              )}
            </dd>
          </>
        )}
        <dt className="text-[var(--ink-600)]">Plays</dt>
        <dd className="text-[var(--ink-900)]">
          {plays ?? <EmptyMark label="Hand and backhand not recorded" />}
        </dd>
      </dl>
    </div>
  );
}

/**
 * The crest on the avatar: an 18px square at 4px (the circle is a person's),
 * ringed in the rail's surface colour. A program with no crest draws its
 * letter on ink, as `WorkspaceMark` does for a team. Decorative: the school
 * line beside it names the school.
 */
function CrestBadge({ school }: { school: PlayerIdentitySchool }) {
  const frame =
    "absolute -right-1 -bottom-1 size-[18px] rounded-[var(--radius-cell)] ring-2 ring-[var(--surface-card)]";
  if (school.crestUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- a small crest from a public bucket; next/image has no host allow-listed
      <img
        data-crest-badge=""
        decoding="async"
        src={school.crestUrl}
        alt=""
        aria-hidden="true"
        className={cn(frame, "bg-[var(--surface-card)] object-cover")}
      />
    );
  }
  return (
    <span
      data-crest-badge=""
      aria-hidden="true"
      className={cn(
        frame,
        "flex items-center justify-center bg-[var(--ink-900)] text-[9px] leading-none font-medium text-white",
      )}
    >
      {crestLetters(school.abbrev, school.name).slice(0, 1)}
    </span>
  );
}
