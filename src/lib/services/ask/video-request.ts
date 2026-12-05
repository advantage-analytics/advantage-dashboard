import {
  EMPTY_MATCH_FILTERS,
  type MatchFilters,
  type PlayerSide,
} from "@/components/dashboard/matches/match-detail/match-filters/model";
import {
  ASK_VISUAL_FIELD_SEPARATOR,
  ASK_VISUAL_LINE_PREFIX,
  type AskRow,
} from "@/lib/services/ask/answer-render";
import {
  ASK_TABLE_ROWS,
  MAX_ASK_TABLE_ROWS,
  type AskSourceMatch,
} from "@/lib/services/ask/events";
import { videoHref } from "@/lib/services/ask/figure-video";
import {
  type AskPlaysSubject,
  type AskPlaysVoice,
  count,
  sentenceCase,
} from "@/lib/services/ask/plays";

/**
 * A video request: "show me my aces on video", "give me a playlist of his
 * double faults". Video plays one match at a time, so the answer is not a
 * playlist but one table row per match in scope that has video — how many
 * of the thing asked for the match's statistics count — and each row opens
 * that match's Video tab with its own filters set to those points.
 *
 * Only the things the Video tab can filter to are answered here
 * (`ASK_VIDEO_TOPICS`); a request for anything else stays where it was.
 * The count is the match's statistic and the film is the tab's filter: two
 * readings of the same points, which can differ by a point where the
 * statistic and the filter draw a line differently.
 *
 * Pure: the query, the answer text and the links. The orchestrator runs
 * the query and checks the seats (`ask.ts`).
 */

export interface AskVideoTopic {
  key: string;
  /** "aces", "double faults": what the headline and the column call it. */
  noun: string;
  /** The column heading. */
  heading: string;
  /** The count, over `ask.match_stats s`. */
  count: string;
  /** The Video tab's filters for `side`'s points. */
  filters: (side: PlayerSide) => Partial<MatchFilters>;
}

const TOPICS: readonly (AskVideoTopic & { asked: RegExp })[] = [
  {
    key: "double_faults",
    asked: /\bdouble[- ]faults?\b/i,
    noun: "double faults",
    heading: "Double faults",
    count: "s.double_faults",
    filters: (side) => ({ server: side, serveResult: ["double-fault"] }),
  },
  {
    key: "aces",
    asked: /\baces?\b/i,
    noun: "aces",
    heading: "Aces",
    count: "s.aces",
    filters: (side) => ({ server: side, serveResult: ["ace"] }),
  },
  {
    key: "service_winners",
    asked: /\bservice winners?\b/i,
    noun: "service winners",
    heading: "Service winners",
    count: "s.service_winners",
    filters: (side) => ({ server: side, serveResult: ["service-winner"] }),
  },
  {
    key: "forehand_winners",
    asked: /\bforehand winners?\b/i,
    noun: "forehand winners",
    heading: "Forehand winners",
    count: "s.forehand_winners",
    filters: (side) => ({
      resultPlayer: side,
      resultEnding: ["winner"],
      resultShot: ["Forehand"],
    }),
  },
  {
    key: "backhand_winners",
    asked: /\bbackhand winners?\b/i,
    noun: "backhand winners",
    heading: "Backhand winners",
    count: "s.backhand_winners",
    filters: (side) => ({
      resultPlayer: side,
      resultEnding: ["winner"],
      resultShot: ["Backhand"],
    }),
  },
  {
    key: "volley_winners",
    asked: /\bvolley winners?\b/i,
    noun: "volley winners",
    heading: "Volley winners",
    count: "s.volley_winners",
    filters: (side) => ({
      resultPlayer: side,
      resultEnding: ["winner"],
      resultShot: ["Volley"],
    }),
  },
  {
    key: "winners",
    asked: /\bwinners?\b/i,
    noun: "winners",
    heading: "Winners",
    count: "s.winners",
    filters: (side) => ({ resultPlayer: side, resultEnding: ["winner"] }),
  },
  {
    key: "errors",
    asked: /\berrors?\b/i,
    noun: "errors",
    heading: "Errors",
    count: "s.unforced_errors + coalesce(s.forced_errors, 0)",
    filters: (side) => ({ resultPlayer: side, resultEnding: ["error"] }),
  },
  {
    key: "break_points",
    asked: /\bbreak[- ]?points?\b/i,
    noun: "break points",
    heading: "Break points",
    count: "s.break_points_faced + s.break_point_opportunities",
    filters: () => ({ scoreType: ["breakpoint"] }),
  },
  {
    key: "set_points",
    asked: /\bset[- ]?points?\b/i,
    noun: "set points",
    heading: "Set points",
    count: "s.set_points_faced + s.set_point_opportunities",
    filters: () => ({ scoreType: ["setPoint"] }),
  },
  {
    key: "net_points",
    asked: /\bnet points?\b|\b(?:at|to) the net\b/i,
    noun: "net points",
    heading: "Net points",
    count: "s.net_points_appearances",
    filters: (side) => ({ netCameIn: side }),
  },
  {
    key: "second_serves",
    asked: /\b(?:second|2nd)[- ]serves?\b/i,
    noun: "second serves",
    heading: "Second serves",
    count: "s.second_serves",
    filters: (side) => ({ server: side, serveType: ["second"] }),
  },
  {
    key: "first_serves",
    asked: /\b(?:first|1st)[- ]serves?\b/i,
    noun: "first serves",
    heading: "First serves",
    count: "s.first_serves",
    filters: (side) => ({ server: side, serveType: ["first"] }),
  },
];

/** The things a video request can be about, most specific first. */
export const ASK_VIDEO_TOPICS: readonly AskVideoTopic[] = TOPICS;

/** A video request: what, and whose. */
export interface AskVideoRequest {
  topic: AskVideoTopic;
  subject: AskPlaysSubject;
}

/**
 * Words that ask to watch something. "Film" alone is also what scouting
 * calls its matches, so it counts only with a word that asks for it; "watch
 * out for" and "watch for" are warnings, and "highlights" a summary.
 */
const ASKS_TO_WATCH =
  /\b(?:videos?|footage|clips?|playlists?|highlight reels?)\b|\bwatch\b(?!\s+(?:out|for)\b)|\bon (?:film|tape)\b|\bfilm of\b/i;

/**
 * The topic a question asks to watch, or null: it asks for video and names
 * one thing the Video tab can filter to.
 */
export function videoTopicOf(question: string): AskVideoTopic | null {
  if (!ASKS_TO_WATCH.test(question)) return null;
  return TOPICS.find((topic) => topic.asked.test(question)) ?? null;
}

/**
 * The query, over `scope`: a `total` row first — the count over every match
 * in scope that has video (`points`) and how many such matches there are
 * (`matches`) — then one `match` row per match with video, newest first.
 * Video is the Advantage Intelligence analysis's (`source = 'video'`).
 */
export function videoRequestSql(request: AskVideoRequest): string {
  const side = request.subject === "mine" ? "me" : "opponent";
  return `with per as (
  select m.match_id, m.played_on, (${request.topic.count}) as points
  from ask.matches m
  join ask.match_stats s on s.match_id = m.match_id and s.side = '${side}'
  where m.match_id in (select match_id from scope) and m.source = 'video'
),
ranked as (
  select match_id, played_on, points,
    row_number() over (order by played_on desc nulls last, match_id) as place
  from per
  where points > 0
)
select 'total' as section, null::uuid as match_id, null::date as played_on,
  (select coalesce(sum(points), 0) from per) as points,
  (select count(*) from per) as matches, 0 as place
union all
select 'match', match_id, played_on, points, null, place
from ranked
where place <= ${MAX_ASK_TABLE_ROWS}
order by place`;
}

/** The request `sql` is the query of, or null. */
export function videoRequestOfSql(sql: string | null): AskVideoRequest | null {
  if (!sql) return null;
  for (const topic of TOPICS) {
    for (const subject of ["mine", "opponent"] as const) {
      if (sql === videoRequestSql({ topic, subject })) {
        return { topic, subject };
      }
    }
  }
  return null;
}

/** What "no data" says when no match in scope has video. */
export const ASK_NO_VIDEO_MESSAGE =
  "None of these matches has video to play. Video comes from Advantage Intelligence analysis; a SwingVision file or a match entered by hand has none.";

const S = ASK_VISUAL_FIELD_SEPARATOR;

/**
 * The answer from `videoRequestSql()`'s rows, or null when no match in
 * scope has video. `labels` names each match ("vs Beau Perez"); a label's
 * digits are dropped, as the pattern answer drops them, since every number
 * in an answer is a cell.
 */
export function buildVideoAnswer(
  rows: readonly AskRow[],
  request: AskVideoRequest,
  voice: AskPlaysVoice,
  labels: ReadonlyMap<string, string>,
): string | null {
  const indexed = rows.map((row, index) => ({ row, ref: `r${index + 1}` }));
  const total = indexed.find((entry) => entry.row.section === "total");
  const matches = indexed.filter((entry) => entry.row.section === "match");
  if (!total || count(total.row.matches) === 0) return null;
  const cell = (ref: string, column: string) => `{{${ref}.${column}}}`;
  const { noun, heading } = request.topic;
  const withVideo =
    count(total.row.matches) === 1
      ? "the one match here that has video"
      : `the ${cell(total.ref, "matches")} matches here that have video`;
  const whose = sentenceCase(voice.possessive);
  if (matches.length === 0) {
    return `${whose} ${noun}: none in ${withVideo}.`;
  }
  const table = [
    `${ASK_VISUAL_LINE_PREFIX} table ${S} ${whose} ${noun} by match. Each match opens its video on those points.`,
    `COLUMNS: ${heading}`,
    ...matches.slice(0, ASK_TABLE_ROWS).map((entry) => {
      const label =
        (labels.get(String(entry.row.match_id)) ?? "Match")
          .replace(/\d/g, "")
          .trim() || "Match";
      return `ROW: ${cell(entry.ref, "played_on")} · ${label} ${S} ${cell(entry.ref, "points")}`;
    }),
  ];
  return [
    `${whose} ${noun}: ${cell(total.ref, "points")} in ${withVideo}.`,
    ...table,
    "",
    `Video plays one match at a time, so there is one link per match rather than a single playlist. The count is the match's statistic; the video opens on the Video tab's own filter for it.${matches.length > ASK_TABLE_ROWS ? " Only the most recent matches are listed." : ""}`,
  ].join("\n");
}

/**
 * Each match with the link that opens its Video tab on the request's
 * points, and the count. A match with none, or one the page seats
 * differently than Ask (`linkable`), gets no link.
 */
export function withVideoLinks(
  matches: readonly AskSourceMatch[],
  rows: readonly AskRow[],
  request: AskVideoRequest,
  linkable: ReadonlySet<string>,
): AskSourceMatch[] {
  const points = new Map(
    rows.flatMap((row) =>
      row.section === "match" &&
      typeof row.match_id === "string" &&
      typeof row.points === "number"
        ? [[row.match_id, row.points] as const]
        : [],
    ),
  );
  const side: PlayerSide = request.subject === "mine" ? "you" : "opponent";
  const filters: MatchFilters = {
    ...EMPTY_MATCH_FILTERS,
    ...request.topic.filters(side),
  };
  return matches.map((match) => {
    const found = points.get(match.matchId) ?? 0;
    if (found === 0 || !linkable.has(match.matchId)) return match;
    return {
      ...match,
      watch: { href: videoHref(match.matchId, filters), points: found },
    };
  });
}
