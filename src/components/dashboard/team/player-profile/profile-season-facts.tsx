import { RememberMatchScope } from "@/components/dashboard/loading/profile-shape-memory";
import { VerifiedMark } from "@/components/dashboard/matches/verified-mark";
import {
  MatchScopeShowAll,
  ProfileMatchScope,
} from "@/components/dashboard/team/player-profile/profile-match-scope";
import type { SeasonFilters } from "@/components/dashboard/matches/match-detail/shots/viz-url";
import {
  matchScopeSummary,
  scopeSeasonMatches,
  seasonMatchOptions,
  type SeasonScopeMatch,
} from "@/lib/data/player-season-viz";
import type {
  PlayerSeason,
  PlayerSeasonCourts,
} from "@/lib/data/player-season-server";

/**
 * The two title-row parts that need the season, for either profile — the
 * roster player's and the opponent's — once its page has awaited the loader
 * the request's body reads. Null is a read that failed: the body reports it,
 * with its retry, and these drop out rather than print a count nobody
 * measured.
 */
type Season = PlayerSeason | PlayerSeasonCourts | null;

/** The facts line's "N matches": the program's record, practice aside. */
export function MatchesPlayed({ count }: { count: number }) {
  return (
    <span>
      {count} {count === 1 ? "match" : "matches"}
    </span>
  );
}

/**
 * The facts line's "· N analyzed". Under a match scope that narrows the season
 * (`matchScopeSummary`) the line is the scope instead: "Showing 4 of 24
 * analyzed matches · Won · Left-handed", then "Show all", which clears it. A
 * scope that keeps the whole season by saying nothing draws the unscoped line.
 */
export function SeasonFacts({
  season,
  matchScope,
  matchesPlayed,
}: {
  season: Season;
  /** The page's match scope; undefined is the whole season. */
  matchScope: SeasonFilters | undefined;
  /** "N matches", drawn here when a scope kept it inside the boundary. */
  matchesPlayed: number;
}) {
  const lead =
    matchScope !== undefined ? <MatchesPlayed count={matchesPlayed} /> : null;
  if (!season) return lead;
  const scoped = matchScopeSummary(season.perMatch, matchScope);
  if (scoped) {
    return (
      <span
        data-match-scope-facts=""
        className="inline-flex items-center gap-1"
      >
        <span>
          Showing {scoped.shown} of {scoped.analyzed} analyzed{" "}
          {scoped.analyzed === 1 ? "match" : "matches"}
        </span>
        {scoped.words.map((word) => (
          <span key={word}>· {word}</span>
        ))}
        <MatchScopeShowAll />
      </span>
    );
  }
  return (
    <>
      {lead}
      <span>· {season.analyzed} analyzed</span>
      {/* How much of the season behind these figures a person checked.
          None is left out rather than printed as "0 verified". */}
      {season.verified > 0 ? (
        <span className="inline-flex items-center gap-1">
          · <VerifiedMark />
          {season.verified} verified
        </span>
      ) : null}
    </>
  );
}

/**
 * The title row's "N of M matches" picker (`ProfileMatchScope`): its rows are
 * the season's analyzed matches (`seasonMatchOptions`, each counting 1 — the
 * picker counts matches, not marks), built on the server so no point leaves
 * it. A season with no analyzed match has nothing to pick, and draws no picker
 * rather than a "0 of 0" control that opens an empty list.
 */
export function SeasonMatchScope({
  season,
  matchScope,
}: {
  season: Season;
  /** The page's match scope; undefined is the whole season. */
  matchScope: SeasonFilters | undefined;
}) {
  if (!season) return null;
  if (season.perMatch.length === 0) return <RememberMatchScope shown={false} />;
  return (
    <>
      <RememberMatchScope shown />
      <ProfileMatchScope
        matches={seasonMatchOptions(season.perMatch, () => 1)}
        // The bodies' own count (`scopeSeasonMatches`), so "N of M" and the
        // facts line's "Showing N of M" never disagree.
        shown={
          scopeSeasonMatches<SeasonScopeMatch>(season.perMatch, matchScope)
            .length
        }
      />
    </>
  );
}
