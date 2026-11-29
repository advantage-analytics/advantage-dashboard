/**
 * The Ask MCP server: twelve tools over the signed-in user's own match data,
 * for a Claude of their own (claude.ai, Claude Desktop, Claude Code) to
 * call (docs/ask-mcp-connector.md; docs/ask-improvement-roadmap.md, slice 3).
 *
 *   list_workspaces   the caller's personal workspace and every program
 *                     they belong to, with their role — where a program_id
 *                     comes from
 *   list_matches      the matches in scope, from `ask.matches` — the rows a
 *                     query can see, which are the rows the Ask page's tag
 *                     menu lists
 *   get_match         one match's report: its `ask.matches` row, both sides
 *                     of `ask.match_stats`, the AI summary and key moments
 *                     the views do not carry, and its links
 *   opponent_scouting the Opponents page's record per opponent — wins,
 *                     losses, form, the four measures with trend, recent
 *                     meetings — from the same loader the page uses, and
 *                     apart from it a program's scouting film, which never
 *                     counts toward that record
 *   describe_views    the six `ask` views and the rules a query is held to
 *   run_query         one read-only SELECT over the views, checked by the
 *                     SQL guard and run as the caller through the two
 *                     server-only query functions
 *   ask               a whole question through `askQuestion()`, with the
 *                     same reservation and run record as `POST /api/ask`;
 *                     it reads the page's answer cache but never writes it
 *                     (below)
 *   search_programs   the program directory, by the school dropdown's matching
 *   update_match      the Edit dialog's metadata fields on a match the
 *                     caller created — never the score, the format or the
 *                     player — through `normalizeMatchPatch()` and
 *                     `ask_patch_match`; a school links to the directory
 *   prepare_video_upload
 *                     a wizard draft from a few typed facts and the
 *                     `?draft=` link that resumes it; the wizard asks for
 *                     the file and the three attribution answers itself
 *
 * Three tools write: `ask` saves the exchange to the caller's Ask history and
 * spends a question, as the page does, and the last two write match rows.
 * Each of those two is one `ask_*` function the write guard lists (migration
 * 20261021143857), called as the user, so RLS and `auth.uid()` decide;
 * nothing here creates a match, a job, or touches a score.
 *
 * The security boundary is the one `/api/ask` already has, reused whole:
 * every SQL string — the model's, the caller's, this file's own
 * `list_matches` query — goes through `checkAskSql()` and then
 * `ask_run_query` / `ask_run_team_query` on the database the route built
 * with `createAskDatabase()`, which pins the viewer to the verified user id
 * and sends exactly those functions to the service role. The views and the
 * `ask_reader` role limit what a query may read; nothing a tool argument
 * says can name another viewer. Everything else — the question
 * reservation, the save, the run record, the cache, the membership read,
 * the report columns, the opponents reads — runs as the user, on their
 * bearer client (`user-reads.ts`), under RLS.
 *
 * Refusals are tool results, never thrown at the SDK: `guarded()` turns a
 * `Refusal` into `{ isError: true }` whose text starts with a stable slug —
 * `sql_refused: …` — so a client can branch on it. (A thrown `McpError`
 * would not do: the SDK rewrites its message to `MCP error <code>: …` and
 * drops its data.) Outside a tool (an unknown tool, bad arguments) the SDK
 * answers a JSON-RPC error itself.
 *
 * Takes its collaborators as arguments and imports no client factory, so an
 * offline spec can drive it over an in-memory transport.
 */

import { randomUUID } from "node:crypto";

import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import { isUuid } from "@/lib/admin/validation";
import type { AskMatchOption, AskTagOptions } from "@/lib/data/ask-tags";
import { askLimitSentence } from "@/lib/services/ask/allowance";
import {
  ASK_ALL_MATCHES_SCOPE,
  conversationTurnsFromMessages,
  databaseHint,
  previousPlanFromMessages,
  reserveAskQuestion,
  type AskDatabase,
  type AskModel,
  type AskQuestionInput,
} from "@/lib/services/ask/ask";
import {
  askCacheKey,
  readAskCache,
  readAskDataVersion,
  replayCachedAnswer,
} from "@/lib/services/ask/cache";
import {
  MAX_ASK_QUESTION_LENGTH,
  type AskEvent,
  type AskFigureEvent,
  type AskSourceMatch,
  type AskVisual,
} from "@/lib/services/ask/events";
import {
  askRunProperties,
  askRunRow,
  recordAskRun,
  type AskRunRecord,
} from "@/lib/services/ask/runs";
import { ASK_RECORD_FILTER } from "@/lib/services/ask/prompts";
import { PERSONAL_ASK_SCOPE, type AskScope } from "@/lib/services/ask/scope";
import { checkAskSql } from "@/lib/services/ask/sql-guard";
import { MAX_ASK_TAGS, resolveAskTags } from "@/lib/services/ask/tags";
import { assertAskAllowed, type McpCaller } from "@/lib/services/mcp/auth";
import {
  describeAskViews,
  MCP_QUERY_ROW_CAP,
} from "@/lib/services/mcp/describe";
import {
  MCP_DAILY_CALL_CAP,
  type RateLimiter,
} from "@/lib/services/mcp/rate-limit";
import {
  insightSummaryFor,
  type InsightSummaryFields,
} from "@/lib/data/insight-voice";
import { matchPageUrl, matchShareUrl } from "@/lib/data/match-share-url";
import {
  POINT_LAST_SHOTS,
  POINT_MISSES,
  POINT_RETURN_STROKES,
  POINT_SERVE_RESULTS,
  POINT_SERVE_ZONES,
  POINT_SITUATIONS,
  videoLink,
  VISUALIZATION_CHARTS,
  VISUALIZATION_CUT_NAMES,
  VISUALIZATION_ERRORS,
  VISUALIZATION_PRESSURE,
  visualizationLink,
} from "@/lib/services/mcp/links";
import { MAX_POINT_SET } from "@/lib/match-video/point-set";
import { isScoutingMatch } from "@/lib/matches/match-type";
import { roundKindFor } from "@/lib/matches/round-options";
import { siteUrl } from "@/lib/site-url";
import {
  BACKHANDS,
  HANDS,
  normalizeMatchPatch,
  OPPONENT_SCHOOL_MAX,
} from "@/lib/matches/patch-match";
import {
  draftRowSummary,
  matchDraftFromPrefill,
  parseScoreHint,
  PREFILL_PROVIDERS,
  type PrefillProvider,
} from "@/lib/wizard/draft-from-prefill";
import type {
  PersonalOpponent,
  PersonalOpponentRecentMatch,
} from "@/lib/data/personal-opponents";
import {
  teamOpponentTotals,
  type TeamOpponent,
  type TeamOpponentTotals,
} from "@/lib/data/team-opponents";
import type { GenderedSquad } from "@/lib/data/squad";
import type {
  McpDirectoryProgram,
  McpUserReads,
} from "@/lib/services/mcp/user-reads";
import type { LLMTool } from "@/lib/llm/adapter";
import type { AskAgentToolbox } from "@/lib/services/ask/agent";

/** What the server is handed per request; see the module comment for who owns what. */
export interface AskMcpContext {
  caller: McpCaller;
  /** `createAskDatabase()`'s result: the viewer pinned to the verified user. */
  db: AskDatabase;
  /** The two user-side table reads, as the user. */
  reads: McpUserReads;
  model: AskModel;
  stageModels: { plan: string | null; answer: string | null };
  limiter: RateLimiter;
  /** Count one call for today and answer the day's count; null when it could not be counted, which refuses the call. */
  countCall: () => Promise<number | null>;
  dailyCap?: number;
  /** A product event: `mcp_tool_call` per call, `ask_run` per question. Never the SQL or the question's text. */
  capture?: (
    event: string,
    properties: Record<string, string | number | boolean | null>,
  ) => void;
  /** Which app is calling, for the product events only (`mcpClientFromUserAgent`). */
  client?: { client: string; agent: string | null };
  now?: () => Date;
}

/** The retry `rate_limited` names when the daily counter could not be read. */
export const COUNT_UNAVAILABLE_RETRY_SECONDS = 30;

export const MCP_SERVER_NAME = "advantage-ask";
export const MCP_SERVER_VERSION = "1.0.0";

/** The most characters one SQL string may carry: a bound on parser work, well above any real query. */
const MAX_SQL_LENGTH = 20_000;
/** How many of the scope's matches a query result lists back. */
const MAX_LISTED_SOURCES = 100;

const INSTRUCTIONS = `Advantage Ask: the signed-in player's own tennis match data (or one program's, with program_id). When a team or program is mentioned, call list_workspaces first: it is where a program_id comes from. Call list_matches to see what is in scope, get_match before summarising one match (its statistics, the AI summary and key moments, and links to open or share it), opponent_scouting for a record against an opponent, describe_views once to learn the six ask views and the query rules, run_query for a read-only SELECT over the views, open_visualization for a link to one court chart of a match (or of a team player's season) with filters applied, find_points for a link that plays chosen points of a match in its Video tab (by situation, serve, how the point ended, or how long the rally was), and ask to have Advantage answer a whole question (it saves the exchange to the player's Ask history and spends one of their monthly questions, or one of their team's when the team shares a monthly pool). Two more tools write: update_match fixes a match's details (never its score), and prepare_video_upload saves a draft and returns the link where the player picks the video and finishes — confirm what the player wants before calling either. Before setting an opponent's school, call search_programs and pass the program's id to update_match as opponent_program_id; send opponent_school text only for a school the directory does not hold. Practice and scouting never count: a match whose match_type is practice (any case or padding) and a scouting match (scouting: true, a program staff's film of two players from other teams) are left out of every record, win–loss count, head-to-head and season statistic. Practice comes back only when the player asks about practice; scouting film is read on its own (opponent_scouting's scouting block, get_match, ask.scouting_stats), never inside a record. opponent_scouting's record already leaves both out, and a record you count from list_matches or run_query must too. Every number you report must come from a tool result; the views hold nobody else's data, except the matches of teams the player belongs to and those teams' scouting film.`;

const PROGRAM_NOT_FOUND =
  "That program isn't in the directory. Find its id with search_programs.";

/** A refusal a tool throws; `guarded()` answers it as the tool result `refusalResult()` shapes. */
class Refusal extends Error {
  readonly slug: string;
  readonly sentence: string;
  constructor(slug: string, sentence: string) {
    super(`${slug}: ${sentence}`);
    this.slug = slug;
    this.sentence = sentence;
  }
}

function refusal(slug: string, sentence: string): Refusal {
  return new Refusal(slug, sentence);
}

/** A refusal as the tool result a client reads: `slug: sentence`. */
function refusalResult(slug: string, sentence: string): CallToolResult {
  return {
    isError: true,
    content: [{ type: "text", text: `${slug}: ${sentence}` }],
  };
}

/** The column list `list_matches` reads; `player_name` only where it names a roster player. */
function listMatchesSql(team: boolean): string {
  const columns = [
    "m.match_id",
    "m.played_on",
    "m.opponent_name",
    "m.opponent_school",
    "m.opponent_program_id",
    "m.opponent_conference",
    "m.score_text",
    "m.i_won",
    "m.source",
    "m.tournament",
    "m.match_type",
    "m.has_stats",
    "m.scouting",
    ...(team ? ["m.player_name"] : []),
  ];
  return `select ${columns.join(", ")} from ask.matches m join scope on scope.match_id = m.match_id order by m.played_on desc nulls last, m.match_id`;
}

/** `ask.matches`'s columns as the schema block lists them — what `get_match` reads for the match row. */
const MATCH_ROW_COLUMNS = [
  "match_id",
  "played_on",
  "opponent_name",
  "opponent_hand",
  "opponent_backhand",
  "opponent_school",
  "opponent_program_id",
  "opponent_conference",
  "tournament",
  "round",
  "court_type",
  "match_type",
  "i_won",
  "score_text",
  "source",
  "duration_seconds",
  "has_stats",
  "scouting",
] as const;

/** `scope_sql` for one match: the view decides whether the caller may see it. */
function oneMatchScope(matchId: string): string {
  // `matchId` is a uuid by the time it gets here (`UUID()`), so
  // the literal cannot carry anything but a uuid.
  return `select match_id from ask.matches where match_id = '${matchId}'`;
}

function matchRowSql(team: boolean): string {
  const columns = [
    ...MATCH_ROW_COLUMNS.map((column) => `m.${column}`),
    ...(team ? ["m.player_name"] : []),
  ];
  return `select ${columns.join(", ")} from ask.matches m join scope on scope.match_id = m.match_id`;
}

/** Both sides of the match's stats row, `me` first; `side` named so the guard's rule holds. */
const MATCH_STATS_SQL =
  "select s.* from ask.match_stats s join scope on scope.match_id = s.match_id order by s.side";

/**
 * A scouting match's two stat rows: `ask.match_stats` holds none, since
 * neither seat is "me". `player_name` named so the guard's rule holds.
 */
const SCOUTING_STATS_SQL =
  "select s.* from ask.scouting_stats s join scope on scope.match_id = s.match_id order by s.player_name";

/** Every scouting match in scope: what `opponent_scouting`'s `scouting` block lists. */
const SCOUTING_MATCHES_SCOPE =
  "select match_id from ask.matches where scouting";
const SCOUTING_MATCHES_SQL =
  "select m.match_id, m.played_on, m.player_name, m.opponent_name, m.opponent_school, m.score_text, m.tournament, m.has_stats from ask.matches m join scope on scope.match_id = m.match_id order by m.played_on desc nulls last, m.match_id";

type Row = Record<string, unknown>;

function asRecord(value: unknown): Row | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Row)
    : null;
}

function stringOrNull(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function booleanOrNull(value: unknown): boolean | null {
  return typeof value === "boolean" ? value : null;
}

/** One `ask.matches` row as the sources list states it (`ask.ts`'s own reading). */
function sourceMatch(value: unknown, team: boolean): AskSourceMatch | null {
  const row = asRecord(value);
  if (!row || typeof row.match_id !== "string") return null;
  return {
    matchId: row.match_id,
    opponentName: stringOrNull(row.opponent_name),
    playedOn: stringOrNull(row.played_on),
    iWon: booleanOrNull(row.i_won),
    scoreText: stringOrNull(row.score_text),
    playerName: team ? stringOrNull(row.player_name) : null,
  };
}

/** A `list_matches` row as the tool states it. */
function listedMatch(row: Row, team: boolean): Row {
  return {
    match_id: row.match_id,
    played_on: row.played_on ?? null,
    opponent: row.opponent_name ?? null,
    opponent_school: row.opponent_school ?? null,
    opponent_program_id: row.opponent_program_id ?? null,
    opponent_conference: row.opponent_conference ?? null,
    score: row.score_text ?? null,
    i_won: row.i_won ?? null,
    source: row.source ?? null,
    tournament: row.tournament ?? null,
    match_type: row.match_type ?? null,
    has_stats: row.has_stats ?? null,
    scouting: isScoutingMatch(row),
    ...(team ? { player: row.player_name ?? null } : {}),
  };
}

/**
 * One scouting match as `opponent_scouting` lists it: both scouted players by
 * name, seat one first (`ask.matches` names it `player_name` on a scouting
 * row), and no result, since neither of them is the program's.
 */
function scoutingFilm(row: Row): Row {
  return {
    match_id: row.match_id,
    played_on: row.played_on ?? null,
    players: [row.player_name ?? null, row.opponent_name ?? null],
    second_player_school: row.opponent_school ?? null,
    score: row.score_text ?? null,
    tournament: row.tournament ?? null,
    has_stats: row.has_stats ?? null,
  };
}

/** The same rows as the Ask page's tag menu, for `resolveAskTags()`: match tags only through the connector. */
function tagOptionsFromRows(
  rows: readonly Row[],
  team: boolean,
): AskTagOptions {
  const matches = rows.flatMap((row): AskMatchOption[] => {
    const source = sourceMatch(row, team);
    return source
      ? [{ ...source, tournamentName: stringOrNull(row.tournament) }]
      : [];
  });
  return { matches, opponents: [], players: [] };
}

/** One recent meeting as the tool states it. */
function recentMeeting(match: PersonalOpponentRecentMatch): Row {
  return {
    match_id: match.id,
    played_on: match.date,
    won: match.won,
    sets: match.sets.map((set) => ({ me: set.player1, opponent: set.player2 })),
    event: match.event,
    in_season: match.inSeason,
    values: match.values,
  };
}

/** The Opponents page's row for one opponent, as the tool states it. */
function scoutedOpponent(opponent: PersonalOpponent | TeamOpponent): Row {
  const team = "facedBy" in opponent;
  return {
    name: opponent.name,
    hand: opponent.hand,
    backhand: opponent.backhand,
    played: opponent.played,
    analyzed: opponent.analyzed,
    wins: opponent.wins,
    losses: opponent.losses,
    played_this_season: opponent.playedThisSeason,
    form: opponent.form,
    last_match: {
      match_id: opponent.lastMatch.id,
      played_on: opponent.lastMatch.date,
      won: opponent.lastMatch.won,
      sets: opponent.lastMatch.sets.map((set) => ({
        me: set.player1,
        opponent: set.player2,
      })),
    },
    recent: opponent.recent.map((match) => ({
      ...recentMeeting(match),
      ...("rosterPlayerId" in match ? { player_id: match.rosterPlayerId } : {}),
    })),
    measures: opponent.measures.map((measure) => ({
      key: measure.key,
      label: measure.label,
      value: measure.value,
      trend: measure.trend,
    })),
    ...(team
      ? {
          program: opponent.program
            ? {
                id: opponent.program.id,
                school: opponent.program.schoolName,
                conference: opponent.program.conference,
                division: opponent.program.division,
              }
            : null,
          school: opponent.school,
          match_ids: opponent.matchIds,
          faced_by: opponent.facedBy.map((player) => ({
            player_id: player.playerId,
            name: player.name,
            wins: player.wins,
            losses: player.losses,
          })),
        }
      : {}),
  };
}

/** `insights.player1` / `.player2` turned to the caller: `me` and `opponent`. */
function orientInsights(
  insights: unknown,
  seat: "player1" | "player2",
): { me: unknown; opponent: unknown } | null {
  const record = asRecord(insights);
  if (!record) return null;
  const other = seat === "player1" ? "player2" : "player1";
  return {
    me: withoutObserverText(record[seat]),
    opponent: withoutObserverText(record[other]),
  };
}

/**
 * A scouting match's insights: one entry per scouted player, seat one first,
 * each under that player's name. There is no `me` and no `opponent` here —
 * nobody reading film is either player — so the summary is the observer
 * wording, filled with the two names by `insight-voice.ts`'s own rule
 * (`insightSummaryFor`, observer voice). A seat summarised before the
 * observer voice existed gets `summary: null`, never the text that says
 * "you" (`observerFallback: "none"`, as on a share link). Null when neither
 * seat has insights.
 */
function scoutedInsights(
  insights: unknown,
  names: { player1: string | null; player2: string | null },
): { players: Row[] } | null {
  const record = asRecord(insights);
  if (!record) return null;
  const seats = [
    { seat: "player1", name: names.player1, other: names.player2 },
    { seat: "player2", name: names.player2, other: names.player1 },
  ] as const;
  const players = seats.flatMap(({ seat, name, other }): Row[] => {
    const side = asRecord(record[seat]);
    if (!side) return [];
    return [
      {
        player_name: name,
        ...(withoutObserverText(side) as Row),
        summary: insightSummaryFor(
          side as InsightSummaryFields,
          "observer",
          { you: name ?? "", opp: other ?? "" },
          "none",
        ),
      },
    ];
  });
  return players.length > 0 ? { players } : null;
}

/**
 * One side's insights without the observer wording (`insight-voice.ts`). It
 * is the summary again with `[PLAYER]` / `[OPPONENT]` tokens for the report
 * to fill; a caller reading the match already has the summary itself.
 */
function withoutObserverText(side: unknown): unknown {
  const record = asRecord(side);
  if (!record) return side ?? null;
  const {
    observer_headline: _headline,
    observer_description: _description,
    observer_summary: _summary,
    ...rest
  } = record;
  return rest;
}

function text(content: string): CallToolResult {
  return { content: [{ type: "text", text: content }] };
}

function json(structured: Row, summary?: string): CallToolResult {
  return {
    content: [{ type: "text", text: summary ?? JSON.stringify(structured) }],
    structuredContent: structured,
  };
}

/**
 * Every tool reads the app's own data and nothing on the open web. Said
 * outright because the MCP default for `openWorldHint` is true: ChatGPT
 * lists the hint as required, and the Gemini app asks for a confirmation on
 * any tool that leaves it true.
 */
const READ_ONLY = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

const UUID_PATTERN =
  /^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$/;

/**
 * A uuid as every client's schema reader takes it: a string with one short
 * pattern. zod's own `.uuid()` emits `format: "uuid"` beside a
 * 150-character pattern, and the Gemini app and Copilot Studio accept a
 * narrower JSON Schema than Claude does.
 */
const UUID = () => z.string().regex(UUID_PATTERN, "must be a uuid");

/**
 * What "pressure" means in `open_visualization` and `find_points`: the score
 * the point was played at (`isPressurePoint`, the app's one definition).
 */
const PRESSURE_POINTS_RULE =
  "every point played at 30-30, 30-40, 40-30, deuce or an advantage, in either player's service game; no tiebreak point, and not a break, set or match point at another score.";

const PROGRAM_ID = UUID()
  .optional()
  .describe(
    "A program's id, to read that program's matches as a member of it. Omit for the player's own matches.",
  );

/** The `update_match` fields a caller may empty, by the names the tool takes them under. */
const CLEARABLE_MATCH_FIELDS = [
  "tournament_name",
  "round",
  "match_type",
  "court_type",
  "opponent_school",
  "opponent_program_id",
  "opponent_hand",
  "opponent_backhand",
] as const;

/**
 * The roster players a season link's `player_id` or `player_name` names. An
 * id is exact. A name that is somebody's whole name is them alone, so "Sam
 * Lee" is not made ambiguous by "Sam Leeson"; otherwise it is everyone the
 * text appears in.
 */
function seasonPlayersNamed<
  T extends { player_id: string; name: string | null },
>(
  roster: readonly T[],
  playerId: string | undefined,
  playerName: string | undefined,
): T[] {
  if (playerId !== undefined) {
    const id = playerId.toLowerCase();
    return roster.filter((player) => player.player_id === id);
  }
  const needle = (playerName ?? "").trim().toLowerCase();
  const nameOf = (player: T) => (player.name ?? "").trim().toLowerCase();
  const exact = roster.filter((player) => nameOf(player) === needle);
  return exact.length > 0
    ? exact
    : roster.filter((player) => nameOf(player).includes(needle));
}

/** The read tools' descriptions, shared by the connector and Ask's agent mode. */
const READ_TOOL_DESCRIPTIONS = {
  list_matches:
    "The matches in scope — the signed-in player's own, or one program's with program_id — newest first, with each match's id, date (played_on, UTC), opponent, the opponent's school (opponent_school: the linked program's name or the text typed), opponent_program_id and opponent_conference, score from the player's seat, result (i_won), source (video, swingvision, or null when entered by hand), tournament, match type, whether statistics exist for it, and scouting (true for a program staff's film of two players from other teams: player and opponent are the two scouted players and there is no result). These are exactly the rows a query can read. Practice sessions (match_type practice, any case or padding) are listed too: leave them out when counting a record or a win–loss from this list, unless the question is about practice. Leave scouting rows out of every count, always.",
  get_match:
    "One match in full, with no SQL: its ask.matches row (date, opponent and their school, score from the player's seat, result, source, tournament), both sides of ask.match_stats (me and opponent — every count, percentage and rating the views carry), the AI summary with strengths and weaknesses for each side and the key moments where analysis produced them, the match page's URL, and its public share link when one has been created in the app. A scouting match (scouting: true) has no me and opponent: its stats are the two scouted players' rows from ask.scouting_stats, under players, and its insights are under players too, one entry per scouted player named by player_name, each summary written about that player and never to the reader. Call it before summarising a match.",
  opponent_scouting:
    "The Opponents page's record, one entry per opponent the player (or the program, with program_id) has faced: hand and backhand, matches played, wins and losses, the last five results as form, the most recent meeting, up to six recent meetings with the player's side of four measures (total points won, first-serve points won, first-return points won, break points converted), and each measure's recent average with its trend against earlier meetings. In a program scope each entry also says which roster players faced them. Practice sessions and teammates faced in practice are left out of it: practice never counts toward a record, and neither does scouting film. In a program scope the staff's scouting film comes back on its own, in scouting: each scouting match with both scouted players, never part of the record. Pass opponent to filter both by name. Tendencies beyond these four measures — serve zones, rally lengths, return depth against one opponent — are a run_query away.",
  describe_views:
    "The six read-only views a query may read (ask.matches, ask.match_stats, ask.points, ask.shots, ask.point_plays, and ask.scouting_stats for a program's scouting film), every column with its meaning, the percentage definitions, and the rules run_query holds a query to. Call it once before writing SQL.",
  run_query: `One read-only SELECT over the ask views, as the signed-in player (or a program, with program_id). sql must read its matches from scope — "join scope on match_id" or "where match_id in (select match_id from scope)" — where scope holds the match ids scope_sql returns (default: every match in scope). Refused before it runs when it reads anything but the six views, calls a function off the allowlist, sums ask.match_stats without mentioning side, or sums ask.scouting_stats without mentioning player_name. For a record, a win–loss count, a head-to-head or a season statistic, scope_sql leaves practice and scouting out (${ASK_RECORD_FILTER}); practice comes back only when the question asks about practice. At most ${MCP_QUERY_ROW_CAP} rows.`,
} as const;

/** What the read tools need: the question's database, the user-side reads, and whose they are. */
export interface AskReadDeps {
  db: AskDatabase;
  reads: McpUserReads;
  userId: string;
}

/**
 * The read tools' handlers, outside the MCP server so Ask's agent mode
 * (`createAskAgentToolbox()` below) runs the very same code. Each throws a
 * `Refusal` for what the caller can fix; `guarded()` (the connector) and the
 * toolbox (agent mode) each turn it into a tool result.
 */
export function askReadHandlers(deps: AskReadDeps) {
  // ── Scope ──────────────────────────────────────────────────────────────
  // A program id names a workspace; whether the caller is in it is read
  // here, as the user, before a row of the program is.
  async function resolveScope(
    programId: string | undefined,
  ): Promise<AskScope> {
    if (programId === undefined) return PERSONAL_ASK_SCOPE;
    if (!isUuid(programId)) {
      throw refusal("invalid_program_id", "program_id must be a uuid.");
    }
    const program = await deps.reads.program(programId);
    if (!program) {
      throw refusal("not_a_member", "You are not a member of this program.");
    }
    return { kind: "team", programId: program.id, programName: program.name };
  }

  // ── The one way to the database ────────────────────────────────────────
  async function runAskQuery(
    scope: AskScope,
    scopeSql: string,
    sql: string,
  ): Promise<{ rows: Row[]; matches: AskSourceMatch[] }> {
    const checked = checkAskSql({ scopeSql, sql });
    if (!checked.ok) {
      throw refusal("sql_refused", checked.reason);
    }
    const team = scope.kind === "team";
    const { data, error } = team
      ? await deps.db.rpc("ask_run_team_query", {
          p_program_id: scope.programId,
          scope_sql: scopeSql,
          sql,
        })
      : await deps.db.rpc("ask_run_query", { scope_sql: scopeSql, sql });
    if (error) {
      throw refusal("query_failed", databaseHint(error.message));
    }
    const record = asRecord(data);
    if (
      !record ||
      !Array.isArray(record.matches) ||
      !Array.isArray(record.rows)
    ) {
      throw new Error("ask_run_query() answered an unexpected shape");
    }
    return {
      rows: record.rows
        .flatMap((row): Row[] => {
          const cells = asRecord(row);
          return cells ? [cells] : [];
        })
        .slice(0, MCP_QUERY_ROW_CAP),
      matches: record.matches.flatMap((row) => sourceMatch(row, team) ?? []),
    };
  }

  /** The match's row, read through the view: a match outside the scope has no row. */
  async function matchInScope(scope: AskScope, matchId: string): Promise<Row> {
    const team = scope.kind === "team";
    const { rows } = await runAskQuery(
      scope,
      oneMatchScope(matchId),
      matchRowSql(team),
    );
    const row = rows[0];
    if (!row) {
      throw refusal(
        "match_not_found",
        team
          ? "This match is not in the program's matches."
          : "This match is not in your matches.",
      );
    }
    return row;
  }

  // ── list_matches ───────────────────────────────────────────────────────
  async function listMatches({
    program_id,
  }: {
    program_id?: string;
  }): Promise<CallToolResult> {
    const scope = await resolveScope(program_id);
    const team = scope.kind === "team";
    const { rows } = await runAskQuery(
      scope,
      ASK_ALL_MATCHES_SCOPE,
      listMatchesSql(team),
    );
    const matches = rows.map((row) => listedMatch(row, team));
    return json({
      scope: scope.kind,
      program_id: team ? scope.programId : null,
      count: matches.length,
      truncated: matches.length >= MCP_QUERY_ROW_CAP,
      matches,
    });
  }

  // ── list_workspaces ────────────────────────────────────────────────────
  async function listWorkspaces(): Promise<CallToolResult> {
    const programs = await deps.reads.programs();
    return json({
      personal: {
        id: deps.userId,
        label: "Your own matches (no program_id)",
      },
      programs: programs.map((program) => ({
        program_id: program.id,
        name: program.name,
        team: program.team,
        role: program.role,
        status: program.status,
      })),
    });
  }

  // ── get_match ──────────────────────────────────────────────────────────
  async function getMatch({
    match_id,
    program_id,
  }: {
    match_id: string;
    program_id?: string;
  }): Promise<CallToolResult> {
    const scope = await resolveScope(program_id);
    const team = scope.kind === "team";
    const row = await matchInScope(scope, match_id);
    const scouting = isScoutingMatch(row);
    const [{ rows: statRows }, report] = await Promise.all([
      row.has_stats === true
        ? runAskQuery(
            scope,
            oneMatchScope(match_id),
            scouting ? SCOUTING_STATS_SQL : MATCH_STATS_SQL,
          )
        : Promise.resolve({ rows: [] as Row[] }),
      deps.reads.matchReport(match_id),
    ]);
    const side = (name: "me" | "opponent") =>
      statRows.find((stat) => stat.side === name) ?? null;
    // A scouting match has no me/opponent: its two rows are the two scouted
    // players, seat one (the row's player_name) first.
    const scoutedPlayers = () =>
      [...statRows].sort(
        (a, b) =>
          Number(b.player_name === row.player_name) -
          Number(a.player_name === row.player_name),
      );
    return json({
      scope: scope.kind,
      program_id: team ? scope.programId : null,
      match: {
        ...listedMatch(row, team),
        opponent_hand: row.opponent_hand ?? null,
        opponent_backhand: row.opponent_backhand ?? null,
        round: row.round ?? null,
        court_type: row.court_type ?? null,
        duration_seconds: row.duration_seconds ?? null,
      },
      stats:
        statRows.length === 0
          ? null
          : scouting
            ? { players: scoutedPlayers() }
            : { me: side("me"), opponent: side("opponent") },
      // Film has no reader's side: both players by name, in the observer
      // wording. Every other match keeps `me` / `opponent`.
      insights: !report
        ? null
        : scouting
          ? scoutedInsights(report.insights, {
              player1: stringOrNull(row.player_name),
              player2: stringOrNull(row.opponent_name),
            })
          : orientInsights(report.insights, report.seat),
      key_moments: report?.keyMoments ?? null,
      match_url: matchPageUrl(match_id),
      share_url: report?.shareToken ? matchShareUrl(report.shareToken) : null,
    });
  }

  // ── opponent_scouting ──────────────────────────────────────────────────
  async function opponentScouting({
    opponent,
    program_id,
  }: {
    opponent?: string;
    program_id?: string;
  }): Promise<CallToolResult> {
    const scope = await resolveScope(program_id);
    const team = scope.kind === "team";
    // Scouting film, kept apart from the record, which the Opponents loaders
    // already build without it (`countsTowardRecord()`). Only a program has
    // any: the upload refuses personal scouting, so a personal scope reads
    // nothing. A member the program does not let see its film gets no rows
    // from the view (`ask.my_matches()`). Independent of the record, so read
    // together.
    const [data, filmRows] = await Promise.all([
      team
        ? deps.reads.teamOpponents(scope.programId)
        : deps.reads.personalOpponents(),
      team
        ? runAskQuery(scope, SCOUTING_MATCHES_SCOPE, SCOUTING_MATCHES_SQL).then(
            (result) => result.rows,
          )
        : Promise.resolve([]),
    ]);
    const needle = opponent?.toLowerCase() ?? null;
    const named = (name: unknown) =>
      needle === null ||
      (typeof name === "string" && name.toLowerCase().includes(needle));
    // Somebody seen only on film is a row of the Opponents page (T18) but
    // nobody the program faced: their empty record would read as a meeting.
    // They are in the `scouting` block below, and out of the list and its
    // totals, which are recounted over the faced rows the loader's way.
    const all = data.opponents as (PersonalOpponent | TeamOpponent)[];
    const faced = all.filter(
      (entry) => !("scoutingOnly" in entry && entry.scoutingOnly),
    );
    const totals =
      faced.length === all.length
        ? data.totals
        : teamOpponentTotals(
            faced as TeamOpponent[],
            (data.totals as TeamOpponentTotals).unattributed,
          );
    const listed = faced
      .filter((entry) => named(entry.name))
      .slice(0, MCP_QUERY_ROW_CAP);
    const film = filmRows.filter(
      (row) => named(row.player_name) || named(row.opponent_name),
    );
    return json({
      scope: scope.kind,
      program_id: team ? scope.programId : null,
      season: data.season,
      totals,
      count: listed.length,
      opponents: listed.map(scoutedOpponent),
      scouting: {
        count: film.length,
        matches: film.map(scoutingFilm),
      },
    });
  }

  // ── describe_views ─────────────────────────────────────────────────────
  async function describeViews({
    scope,
  }: {
    scope?: "personal" | "team";
  }): Promise<CallToolResult> {
    return text(describeAskViews(scope ?? "personal"));
  }

  // ── run_query ──────────────────────────────────────────────────────────
  async function runQuery({
    sql,
    scope_sql,
    program_id,
  }: {
    sql: string;
    scope_sql?: string;
    program_id?: string;
  }): Promise<CallToolResult> {
    const scope = await resolveScope(program_id);
    const { rows, matches } = await runAskQuery(
      scope,
      scope_sql ?? ASK_ALL_MATCHES_SCOPE,
      sql,
    );
    return json({
      scope: scope.kind,
      program_id: scope.kind === "team" ? scope.programId : null,
      row_count: rows.length,
      truncated: rows.length >= MCP_QUERY_ROW_CAP,
      rows,
      matches_in_scope: matches.length,
      matches: matches.slice(0, MAX_LISTED_SOURCES).map((match) => ({
        match_id: match.matchId,
        played_on: match.playedOn,
        opponent: match.opponentName,
        score: match.scoreText,
        i_won: match.iWon,
        ...(scope.kind === "team" ? { player: match.playerName } : {}),
      })),
    });
  }

  return {
    resolveScope,
    runAskQuery,
    matchInScope,
    listMatches,
    listWorkspaces,
    getMatch,
    opponentScouting,
    describeViews,
    runQuery,
  };
}

export function createAskMcpServer(context: AskMcpContext): McpServer {
  const dailyCap = context.dailyCap ?? MCP_DAILY_CALL_CAP;
  const now = context.now ?? (() => new Date());
  const server = new McpServer(
    { name: MCP_SERVER_NAME, version: MCP_SERVER_VERSION },
    { instructions: INSTRUCTIONS },
  );
  const read = askReadHandlers({
    db: context.db,
    reads: context.reads,
    userId: context.caller.userId,
  });
  const { resolveScope, runAskQuery, matchInScope } = read;

  // ── The guard every tool runs under ────────────────────────────────────
  // The two limits first, then the tool; one `mcp_tool_call` event however
  // it ended. A refusal becomes the `isError` result naming it; anything
  // else is logged and becomes a fixed sentence, as `errorResponse()` would.
  function guarded<Args>(
    name: string,
    run: (args: Args) => Promise<CallToolResult>,
  ): (args: Args) => Promise<CallToolResult> {
    return async (args) => {
      const started = Date.now();
      let ok = false;
      let code: string | null = null;
      try {
        const window = context.limiter.check(context.caller.userId);
        if (!window.ok) {
          throw refusal(
            "rate_limited",
            `Too many calls. Try again in ${window.retryAfterSeconds} seconds.`,
          );
        }
        const count = await context.countCall();
        // A count that could not be taken refuses the call: the daily cap
        // fails closed (`usage.ts`).
        if (count === null) {
          throw refusal(
            "rate_limited",
            `Too many calls. Try again in ${COUNT_UNAVAILABLE_RETRY_SECONDS} seconds.`,
          );
        }
        if (count > dailyCap) {
          throw refusal(
            "daily_cap_reached",
            `You have used today's ${dailyCap} connector calls. The cap resets at midnight UTC.`,
          );
        }
        const result = await run(args);
        ok = true;
        return result;
      } catch (error) {
        if (error instanceof Refusal) {
          code = error.slug;
          return refusalResult(error.slug, error.sentence);
        }
        console.error(`[mcp] ${name} failed`, {
          error: error instanceof Error ? error.message : String(error),
        });
        code = "internal_error";
        return refusalResult(
          "internal_error",
          "Something went wrong on our side. Try again in a moment.",
        );
      } finally {
        context.capture?.("mcp_tool_call", {
          tool: name,
          duration_ms: Date.now() - started,
          ok,
          error_code: code,
          auth: context.caller.kind,
          client: context.client?.client ?? "other",
          client_agent: context.client?.agent ?? null,
        });
      }
    };
  }

  // ── list_matches ───────────────────────────────────────────────────────
  server.registerTool(
    "list_matches",
    {
      title: "List matches",
      description: READ_TOOL_DESCRIPTIONS.list_matches,
      inputSchema: { program_id: PROGRAM_ID },
      annotations: READ_ONLY,
    },
    guarded("list_matches", read.listMatches),
  );

  // ── list_workspaces ────────────────────────────────────────────────────
  server.registerTool(
    "list_workspaces",
    {
      title: "List workspaces",
      description:
        "The caller's workspaces: their personal one (their own matches, the default scope) and every program they belong to, with their role in it (owner, coach, staff or player). A program's id is the program_id the other tools take; call this first when a team or program is mentioned.",
      inputSchema: {},
      annotations: READ_ONLY,
    },
    guarded("list_workspaces", read.listWorkspaces),
  );

  // ── get_match ──────────────────────────────────────────────────────────
  server.registerTool(
    "get_match",
    {
      title: "Get a match report",
      description: READ_TOOL_DESCRIPTIONS.get_match,
      inputSchema: {
        match_id: UUID().describe("A match id from list_matches."),
        program_id: PROGRAM_ID,
      },
      annotations: READ_ONLY,
    },
    guarded("get_match", read.getMatch),
  );

  // ── opponent_scouting ──────────────────────────────────────────────────
  server.registerTool(
    "opponent_scouting",
    {
      title: "Scout an opponent",
      description: READ_TOOL_DESCRIPTIONS.opponent_scouting,
      inputSchema: {
        opponent: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .optional()
          .describe(
            "Part of an opponent's name, matched case-insensitively. Omit for every opponent.",
          ),
        program_id: PROGRAM_ID,
      },
      annotations: READ_ONLY,
    },
    guarded("opponent_scouting", read.opponentScouting),
  );

  // The team to compare a program against: the scope program's squad, or null
  // for a personal, co-ed or unsaid scope, which any program fits.
  async function scopeSquad(scope: AskScope): Promise<GenderedSquad | null> {
    return scope.kind === "team"
      ? context.reads.programSquad(scope.programId)
      : null;
  }

  // ── search_programs ────────────────────────────────────────────────────
  server.registerTool(
    "search_programs",
    {
      title: "Search the program directory",
      description:
        'Find a college program to link as an opponent\'s school, with the matching the app\'s school dropdown uses: the term anywhere in the school name or its abbreviation, prefix hits first, then conference names. Returns each program\'s id, school_name, school_abbrev, team, division and conference. With program_id, team defaults to that program\'s team. Short forms work only where the directory holds them ("USD", "Ohio State"): when one finds nothing, search the full name ("North Carolina State").',
      inputSchema: {
        query: z
          .string()
          .trim()
          .min(2)
          .max(OPPONENT_SCHOOL_MAX)
          .describe("A school name, abbreviation or conference."),
        program_id: PROGRAM_ID,
        team: z
          .enum(["mens", "womens"])
          .optional()
          .describe("Men's or women's programs. Omit for the scope's team."),
        division: z.enum(["D1", "D2", "D3", "NAIA", "JUCO"]).optional(),
        limit: z
          .number()
          .int()
          .min(1)
          .max(25)
          .optional()
          .describe("At most this many programs; 10 when omitted."),
      },
      annotations: READ_ONLY,
    },
    guarded(
      "search_programs",
      async ({ query, program_id, team, division, limit }) => {
        const scope = await resolveScope(program_id);
        const programs = await context.reads.searchPrograms({
          query,
          team: team ?? (await scopeSquad(scope)),
          division,
          limit: limit ?? 10,
        });
        return json({ count: programs.length, programs });
      },
    ),
  );

  // ── update_match ───────────────────────────────────────────────────────
  /**
   * Turns the school fields of `body` into what the dropdown would store,
   * before `normalizeMatchPatch()` sees it: an id is checked, a name that is
   * exactly one program of the scope's team becomes that program's id, and
   * any other name stays as text with the nearest programs alongside.
   */
  async function resolveOpponentTeam(
    body: Record<string, unknown>,
    scope: AskScope,
    allowTeamMismatch: boolean,
  ): Promise<{
    linked?: McpDirectoryProgram;
    candidates?: McpDirectoryProgram[];
  }> {
    const hasProgram = "opponent_program_id" in body;
    const hasSchool = "opponent_school" in body;
    if (hasProgram && hasSchool) {
      throw refusal(
        "opponent_team_exclusive",
        "Send opponent_program_id or opponent_school, not both.",
      );
    }
    if (hasProgram) {
      const id = body.opponent_program_id;
      if (typeof id !== "string") return {};
      const program = await context.reads.directoryProgram(id);
      if (!program) {
        throw refusal("opponent_program_not_found", PROGRAM_NOT_FOUND);
      }
      const squad = await scopeSquad(scope);
      if (squad && program.team !== squad && !allowTeamMismatch) {
        throw refusal(
          "opponent_team_mismatch",
          `${program.school_name}'s ${program.team ?? "unlabelled"} program is not this program's team (${squad}). Find the ${squad} program with search_programs, or pass allow_team_mismatch to link this one.`,
        );
      }
      return { linked: program };
    }
    if (!hasSchool) return {};

    const school =
      typeof body.opponent_school === "string"
        ? body.opponent_school.trim()
        : "";
    if (school === "") {
      // The reads show a linked program as opponent_school, so clearing that
      // field has to clear the link too.
      body.opponent_school = null;
      body.opponent_program_id = null;
      return {};
    }
    const squad = await scopeSquad(scope);
    const named = await context.reads.programsNamed(school, squad);
    if (named.length === 1) {
      delete body.opponent_school;
      body.opponent_program_id = named[0].id;
      return { linked: named[0] };
    }
    return {
      candidates: await context.reads.searchPrograms({
        query: school,
        team: squad,
        limit: 5,
      }),
    };
  }

  server.registerTool(
    "update_match",
    {
      title: "Update a match's details",
      description:
        "Change the details of a match the player created: the opponent's name, tournament, round, date (YYYY-MM-DD), match type, court surface, the opponent's school, hand and backhand. Only the fields passed change; to empty a field, name it in clear. Prefer `opponent_program_id` from `search_programs`. Use `opponent_school` text only for schools that are not in the directory. Text that is exactly one program's name for the scope's team is linked instead and answered as linked_program; any other text is saved as typed and answered with candidates to retry by id. The score, the format and who played are never changed here — they are edited on the match page, where a score change can rebuild the statistics. A match on a scheduled event takes its tournament, date, round, type and surface from the event and refuses them (field_locked).",
      inputSchema: {
        match_id: UUID().describe("A match id from list_matches."),
        program_id: PROGRAM_ID,
        opponent_name: z.string().trim().min(1).max(120).optional(),
        tournament_name: z.string().trim().max(120).optional(),
        round: z.string().trim().max(40).optional(),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .optional()
          .describe("The day the match was played, YYYY-MM-DD."),
        match_type: z.string().trim().max(60).optional(),
        court_type: z.string().trim().max(60).optional(),
        opponent_school: z
          .string()
          .trim()
          .max(OPPONENT_SCHOOL_MAX)
          .optional()
          .describe(
            "A school not in the directory: a high school, club or foreign school. Not with opponent_program_id.",
          ),
        opponent_program_id: UUID()
          .optional()
          .describe(
            "The opponent's program, from search_programs. Not with opponent_school.",
          ),
        allow_team_mismatch: z
          .boolean()
          .optional()
          .describe(
            "Link opponent_program_id even though its team differs from the scope program's team.",
          ),
        opponent_hand: z.enum(HANDS).optional(),
        opponent_backhand: z.enum(BACKHANDS).optional(),
        clear: z
          .array(z.enum(CLEARABLE_MATCH_FIELDS))
          .max(CLEARABLE_MATCH_FIELDS.length)
          .optional()
          .describe(
            "Fields to empty, by name. A field cannot be both set and cleared in one call.",
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: true,
      },
    },
    guarded(
      "update_match",
      async ({
        match_id,
        program_id,
        allow_team_mismatch,
        clear,
        ...fields
      }) => {
        const scope = await resolveScope(program_id);
        const team = scope.kind === "team";
        const stored = await context.reads.ownMatch(match_id);
        if (
          !stored ||
          (team
            ? stored.programId !== scope.programId
            : stored.programId !== null)
        ) {
          throw refusal(
            "match_not_found",
            "This match is not one you created in this workspace.",
          );
        }

        // The dialog's body, in its column names; `opponent_name` is the
        // other seat's name, which the Edit dialog labels the same way.
        const body: Record<string, unknown> = {};
        const sent = fields as Record<string, unknown>;
        for (const [key, value] of Object.entries(sent)) {
          if (value === undefined) continue;
          body[key === "opponent_name" ? "player2_name" : key] = value;
        }
        // `clear` is how a field is emptied: the schema carries no nulls,
        // which the stricter clients' schema readers do not take.
        for (const field of clear ?? []) {
          if (field in body) {
            throw refusal(
              "invalid_field",
              `Set ${field} or clear it, not both. (${field})`,
            );
          }
          body[field] = null;
        }
        // Clearing the school clears the link with it (`resolveOpponentTeam`),
        // so naming both is one request, not the either/or a value is held to.
        // Linking a program replaces typed school text (`normalizeMatchPatch`),
        // so clearing the text beside a new link is the link alone.
        if ("opponent_school" in body && body.opponent_school === null) {
          if (body.opponent_program_id === null)
            delete body.opponent_program_id;
          else if (typeof body.opponent_program_id === "string")
            delete body.opponent_school;
        }
        if (Object.keys(body).length === 0) {
          throw refusal(
            "nothing_to_change",
            "Pass at least one field to change.",
          );
        }
        // A round only means something against a Tournament or Dual Match
        // type; `normalizeMatchPatch` clears it for any other, which would be
        // reported here as a change the caller asked for. Refuse instead.
        const typeForRound =
          "match_type" in body
            ? (body.match_type as string | null)
            : (stored.matchType ?? null);
        if (
          typeof body.round === "string" &&
          body.round.trim() !== "" &&
          roundKindFor(typeForRound) === null
        ) {
          throw refusal(
            "invalid_field",
            "A round needs the match type to be Tournament or Dual Match. (round)",
          );
        }
        const { linked, candidates } = await resolveOpponentTeam(
          body,
          scope,
          allow_team_mismatch === true,
        );
        const normalised = normalizeMatchPatch(body, stored);
        if (!normalised.ok) {
          const slug =
            stored.linked && normalised.field && !normalised.code
              ? "field_locked"
              : "invalid_field";
          throw refusal(
            slug,
            normalised.field
              ? `${normalised.error} (${normalised.field === "player2_name" ? "opponent_name" : normalised.field})`
              : normalised.error,
          );
        }

        const patched = await context.db.rpc("ask_patch_match", {
          p_match_id: match_id,
          p_update: normalised.update,
        });
        if (patched.error) {
          if (patched.error.code === "P0002") {
            throw refusal(
              "match_not_found",
              "This match is not one you created in this workspace.",
            );
          }
          if (patched.error.code === "23503") {
            throw refusal("opponent_program_not_found", PROGRAM_NOT_FOUND);
          }
          throw new Error(`ask_patch_match failed: ${patched.error.message}`);
        }

        // Read back as the view states it, so the person sees the oriented row.
        const { rows } = await runAskQuery(
          scope,
          oneMatchScope(match_id),
          matchRowSql(team),
        );
        const row = rows[0];
        return json({
          scope: scope.kind,
          program_id: team ? scope.programId : null,
          changed: Object.keys(normalised.update).map((key) =>
            key === "player2_name" ? "opponent_name" : key,
          ),
          match: row ? listedMatch(row, team) : null,
          ...(linked ? { linked_program: linked } : {}),
          ...(candidates ? { candidates } : {}),
          match_url: matchPageUrl(match_id),
        });
      },
    ),
  );

  // ── prepare_video_upload ───────────────────────────────────────────────
  server.registerTool(
    "prepare_video_upload",
    {
      title: "Prepare a video upload",
      description:
        "Start a new match from what the player tells you, and hand them the link to finish it: this saves an upload-wizard draft with the opponent, date, score and event filled in, and returns a URL to /dashboard/matches/new that resumes it. The player opens the link, picks the video file (or the SwingVision export), and answers the questions only they can — which player was at the top of the frame, ad scoring, a fixed camera — before the match is created and analysis is spent. Nothing is created or charged by this call. The score is a hint the wizard shows for confirmation, not a result. Singles only: ask whether it was singles or doubles and pass format — a doubles match is refused, since it cannot be analysed or read.",
      inputSchema: {
        program_id: PROGRAM_ID,
        provider: z
          .enum(
            Object.keys(PREFILL_PROVIDERS) as [
              PrefillProvider,
              ...PrefillProvider[],
            ],
          )
          .optional()
          .describe(
            "advantage_intelligence (default): a video to analyse. swingvision: a SwingVision .xlsx export.",
          ),
        opponent_name: z.string().trim().min(1).max(120),
        date: z
          .string()
          .regex(/^\d{4}-\d{2}-\d{2}$/)
          .describe("The day the match was played, YYYY-MM-DD."),
        score: z
          .string()
          .trim()
          .max(60)
          .optional()
          .describe(
            "Sets as the player says them, their games first: 6-4 3-6 7-5.",
          ),
        tournament_name: z.string().trim().max(120).optional(),
        round: z.string().trim().max(40).optional(),
        match_type: z.string().trim().max(60).optional(),
        court_type: z.string().trim().max(60).optional(),
        player_name: z
          .string()
          .trim()
          .max(120)
          .optional()
          .describe("In a program scope, the roster player's name."),
        format: z
          .enum(["singles", "doubles"])
          .optional()
          .describe(
            "singles or doubles, if the player said. Only singles can be analysed or read: doubles is refused. Left out, the wizard asks it before the file.",
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: false,
      },
    },
    guarded(
      "prepare_video_upload",
      async ({
        program_id,
        provider = "advantage_intelligence",
        opponent_name,
        date,
        score,
        tournament_name,
        round,
        match_type,
        court_type,
        player_name,
        format,
      }) => {
        // The wizard refuses doubles on step 1 (neither source can analyse or
        // read it); a draft would only carry the player to that refusal.
        if (format === "doubles") {
          throw refusal(
            "doubles_unsupported",
            "Advantage can't analyse doubles yet, so there is no upload to prepare. Singles matches only for now.",
          );
        }
        const scope = await resolveScope(program_id);
        const team = scope.kind === "team";
        const day = new Date(`${date}T12:00:00Z`);
        if (
          Number.isNaN(day.getTime()) ||
          day.toISOString().slice(0, 10) !== date
        ) {
          throw refusal("invalid_field", "That date doesn't exist. (date)");
        }
        let sets: { player: number[]; opponent: number[] } | null = null;
        if (score !== undefined && score !== "") {
          const parsed = parseScoreHint(score);
          if (!parsed.ok) throw refusal("invalid_score", parsed.reason);
          sets = { player: parsed.player, opponent: parsed.opponent };
        }
        const draft = matchDraftFromPrefill(
          {
            id: randomUUID(),
            provider,
            opponentName: opponent_name,
            date,
            tournamentName: tournament_name ?? null,
            round: round ?? null,
            matchType: match_type ?? null,
            courtType: court_type ?? null,
            playerName: team ? (player_name ?? null) : null,
            discipline: format ?? null,
          },
          sets,
        );
        const summary = draftRowSummary(draft);
        const seeded = await context.db.rpc("ask_seed_match_draft", {
          p_id: draft.id,
          p_program_id: team ? scope.programId : null,
          p_payload: draft,
          p_step: draft.step,
          p_step_index: draft.stepIndex,
          p_step_count: draft.stepCount,
          p_provider: draft.provider,
          p_player_name: summary.playerName,
          p_event_label: summary.eventLabel,
        });
        if (seeded.error) {
          // 42501 is also what the write guard raises for a refused POST
          // (hint oauth_client_read_only): only the function's own refusal
          // is a membership answer.
          if (
            seeded.error.code === "42501" &&
            /not a member/.test(seeded.error.message)
          ) {
            throw refusal(
              "not_a_member",
              "You are not a member of this program.",
            );
          }
          throw new Error(
            `ask_seed_match_draft failed: ${seeded.error.message}`,
          );
        }
        const url = `${siteUrl()}/dashboard/matches/new?draft=${encodeURIComponent(draft.id)}&return=ask`;
        return json(
          {
            scope: scope.kind,
            program_id: team ? scope.programId : null,
            draft_id: draft.id,
            provider,
            url,
            next_steps: [
              team
                ? `Open the link in the ${scope.programName} workspace.`
                : "Open the link.",
              provider === "swingvision"
                ? "Choose the SwingVision export."
                : "Choose the video file; the wizard checks its resolution and frame rate.",
              provider === "swingvision"
                ? "Check the details and save."
                : "Answer which player was at the top of the frame at the start, whether it was ad scoring, and whether the camera was fixed, then confirm the score and save.",
            ],
          },
          `Draft saved. Finish the upload here: ${url}`,
        );
      },
    ),
  );

  // ── open_visualization ─────────────────────────────────────────────────
  const SETS = z
    .array(z.number().int().min(1).max(5))
    .max(5)
    .optional()
    .describe("Set numbers, counting from 1. Omit for every set.");

  server.registerTool(
    "open_visualization",
    {
      title: "Open a visualization",
      description:
        "A link that opens one court chart in the app with filters already applied — nothing is saved to the account. Pass match_id for a match's Visualizations tab, or player_id with program_id for a team roster player's season (or player_name in place of the id: it is matched against the program's roster, and a name that fits no one or several players is answered with the roster's names and ids to choose from; there is no season page for a personal workspace, so use match_id there). cut picks the chart: serves (where serves landed), return_placement, return_contact (where returns were struck), rally_placement, rally_position, or errors. Every filter is optional and narrows the shots drawn; values in one filter are either/or. A filter the chosen chart does not have is left out and named in ignored. A team player's link opens only while that team is the person's active workspace in the app. Give the person the url to open; the figures themselves come from get_match or run_query.",
      inputSchema: {
        match_id: UUID().optional().describe("A match id from list_matches."),
        player_id: UUID()
          .optional()
          .describe(
            "A team roster player's id, for their season. Needs program_id. Not with match_id.",
          ),
        player_name: z
          .string()
          .trim()
          .min(1)
          .max(120)
          .optional()
          .describe(
            "A team roster player's name or part of it, for their season, when their id is not known. Needs program_id. Not with match_id or player_id.",
          ),
        program_id: PROGRAM_ID,
        cut: z.enum(VISUALIZATION_CUT_NAMES).describe("Which chart to open."),
        chart: z
          .enum(VISUALIZATION_CHARTS)
          .optional()
          .describe(
            "scatter (default, every ball), zones (counts per zone) or heat. errors has no zones chart.",
          ),
        player: z
          .enum(["me", "opponent"])
          .optional()
          .describe("Whose shots are drawn. Default me."),
        sets: SETS,
        game: z
          .array(z.enum(["serving", "returning"]))
          .max(2)
          .optional(),
        serve_number: z
          .array(z.enum(["first", "second"]))
          .max(2)
          .optional(),
        court: z
          .array(z.enum(["deuce", "ad"]))
          .max(2)
          .optional(),
        serve_zone: z
          .array(z.enum(["t", "body", "wide"]))
          .max(3)
          .optional()
          .describe("serves only."),
        pressure: z
          .array(z.enum(VISUALIZATION_PRESSURE))
          .max(VISUALIZATION_PRESSURE.length)
          .optional()
          .describe(
            `pressure_points is ${PRESSURE_POINTS_RULE} break_points and set_and_match_points are those points at whatever score. Either/or within the list.`,
          ),
        result: z
          .array(z.enum(["won", "lost", "ace"]))
          .max(3)
          .optional()
          .describe("How the point went for the player; ace is serves only."),
        rally: z
          .array(z.enum(["short", "medium", "long"]))
          .max(3)
          .optional()
          .describe(
            "Rally length as the app's charts band it: short 1–4 shots, medium 5–8, long 9 or more. Not the 5–9 and 10+ bands of ask.match_stats.",
          ),
        error: z
          .array(z.enum(VISUALIZATION_ERRORS))
          .max(3)
          .optional()
          .describe("errors only."),
        opponent_hand: z
          .enum(["right", "left", "unknown"])
          .optional()
          .describe("A player's season only: matches against this hand."),
        season_result: z
          .enum(["won", "lost"])
          .optional()
          .describe("A player's season only: matches they won or lost."),
        surface: z
          .enum(["hard", "clay", "grass", "unknown"])
          .optional()
          .describe("A player's season only."),
      },
      annotations: READ_ONLY,
    },
    guarded(
      "open_visualization",
      async ({ match_id, player_id, player_name, program_id, ...args }) => {
        const targets = [match_id, player_id, player_name].filter(
          (value) => value !== undefined,
        ).length;
        if (targets !== 1) {
          throw refusal(
            "invalid_field",
            "Pass match_id for a match, or player_id or player_name for a team player's season: exactly one of the three.",
          );
        }
        const scope = await resolveScope(program_id);
        const team = scope.kind === "team";
        if (match_id === undefined && !team) {
          throw refusal(
            "invalid_field",
            "A player's season needs program_id: season visualizations exist for team roster players only. In a personal workspace, pass match_id. (program_id)",
          );
        }
        if (match_id !== undefined) await matchInScope(scope, match_id);
        // A season link names a player on this program's roster, read as the
        // caller: an id from anywhere else is refused, and a name is how an
        // id is found when no other tool has given one.
        let seasonPlayer: { player_id: string; name: string | null } | null =
          null;
        if (scope.kind === "team" && match_id === undefined) {
          const roster = await context.reads.roster(scope.programId);
          const found = seasonPlayersNamed(roster, player_id, player_name);
          if (found.length !== 1) {
            const listed = roster
              .slice(0, 60)
              .map(
                (player) => `${player.name ?? "Unnamed"} (${player.player_id})`,
              )
              .join("; ");
            throw refusal(
              "player_not_found",
              `${found.length === 0 ? "No player" : "More than one player"} on ${scope.programName}'s roster fits. The roster: ${listed || "nobody yet"}.`,
            );
          }
          seasonPlayer = found[0];
        }
        const link = visualizationLink(
          match_id !== undefined
            ? { kind: "match", matchId: match_id }
            : {
                kind: "player",
                playerId: (seasonPlayer as { player_id: string }).player_id,
              },
          args,
        );
        if (!link.ok) throw refusal("invalid_field", link.reason);
        return json({
          scope: scope.kind,
          program_id: team ? scope.programId : null,
          target: match_id !== undefined ? "match" : "player_season",
          cut: args.cut,
          url: link.url,
          ignored: link.ignored,
          ...(seasonPlayer
            ? {
                player: {
                  player_id: seasonPlayer.player_id,
                  name: seasonPlayer.name,
                },
                note: `Opens while ${scope.kind === "team" ? scope.programName : "the team"} is the active workspace in the app; otherwise the app shows the home page.`,
              }
            : {}),
        });
      },
    ),
  );

  // ── find_points ────────────────────────────────────────────────────────
  server.registerTool(
    "find_points",
    {
      title: "Find points to watch",
      description: `A link that plays chosen points of one match in its Video tab. Two ways to choose, which combine: filters the tab applies itself (the set, the situation, who served and where, how the return and the point ended), and a point list — pass rally_min and/or rally_max to pick points by how many shots the rally had (the serve counts as one), or point_numbers from a run_query over ask.points for anything the filters do not cover. The answer has the url to give the person, and for a point list the numbers and how many there are; with filters alone the tab does the choosing, so count them with run_query if a number is needed. At most ${MAX_POINT_SET} points fit in one link. has_video says whether there is one to play: likely for an analysed match (its video is kept until the retention period ends), unknown for a SwingVision import (it has video only when one was attached in the app), and no — with no url — for a match entered by hand.`,
      inputSchema: {
        match_id: UUID().describe("A match id from list_matches."),
        program_id: PROGRAM_ID,
        sets: SETS,
        situation: z
          .array(z.enum(POINT_SITUATIONS))
          .max(POINT_SITUATIONS.length)
          .optional()
          .describe(
            `pressure is ${PRESSURE_POINTS_RULE} break_point, set_point and match_point are those points at whatever score. Either/or within the list.`,
          ),
        server: z.enum(["me", "opponent"]).optional().describe("Who served."),
        court: z.enum(["deuce", "ad"]).optional(),
        serve_number: z
          .array(z.enum(["first", "second"]))
          .max(2)
          .optional(),
        serve_zone: z.array(z.enum(POINT_SERVE_ZONES)).max(3).optional(),
        serve_result: z
          .array(z.enum(POINT_SERVE_RESULTS))
          .max(POINT_SERVE_RESULTS.length)
          .optional(),
        return_stroke: z.array(z.enum(POINT_RETURN_STROKES)).max(2).optional(),
        outcome: z
          .enum(["won", "lost"])
          .optional()
          .describe("Points the player won or lost."),
        last_shot_by: z
          .enum(["me", "opponent"])
          .optional()
          .describe("Who hit the point's last shot."),
        last_shot: z
          .array(z.enum(POINT_LAST_SHOTS))
          .max(POINT_LAST_SHOTS.length)
          .optional()
          .describe("The stroke the point ended on."),
        ending: z
          .array(z.enum(["winner", "error"]))
          .max(2)
          .optional()
          .describe("Whether the point ended on a winner or an error."),
        missed: z
          .array(z.enum(POINT_MISSES))
          .max(2)
          .optional()
          .describe("Where the last shot missed."),
        rally_min: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("Fewest shots in the rally, the serve included."),
        rally_max: z
          .number()
          .int()
          .min(1)
          .max(200)
          .optional()
          .describe("Most shots in the rally, the serve included."),
        point_numbers: z
          .array(z.number().int().min(1).max(2000))
          .max(MAX_POINT_SET)
          .optional()
          .describe("ask.points.point_number values to play."),
      },
      annotations: READ_ONLY,
    },
    guarded(
      "find_points",
      async ({
        match_id,
        program_id,
        rally_min,
        rally_max,
        point_numbers,
        ...filters
      }) => {
        if (
          rally_min !== undefined &&
          rally_max !== undefined &&
          rally_min > rally_max
        ) {
          throw refusal(
            "invalid_field",
            "rally_min is larger than rally_max. (rally_min)",
          );
        }
        const scope = await resolveScope(program_id);
        const team = scope.kind === "team";
        const row = await matchInScope(scope, match_id);

        // A point list only when the caller asked for one: the rally range
        // and the numbers are read from ask.points, so a number that is not
        // a point of this match never reaches the link. Every value in the
        // SQL is an integer the schema already held to a range.
        const listed =
          rally_min !== undefined ||
          rally_max !== undefined ||
          (point_numbers?.length ?? 0) > 0;
        let numbers: number[] | null = null;
        if (listed) {
          const conditions = [
            ...(rally_min !== undefined
              ? [`p.rally_length >= ${rally_min}`]
              : []),
            ...(rally_max !== undefined
              ? [`p.rally_length <= ${rally_max}`]
              : []),
            ...(point_numbers && point_numbers.length > 0
              ? [`p.point_number in (${point_numbers.join(", ")})`]
              : []),
          ];
          const { rows: found } = await runAskQuery(
            scope,
            oneMatchScope(match_id),
            `select array_agg(p.point_number) as numbers from ask.points p join scope on scope.match_id = p.match_id where ${conditions.join(" and ")}`,
          );
          const cell = found[0]?.numbers;
          numbers = (Array.isArray(cell) ? cell : [])
            .filter((value): value is number => Number.isInteger(value))
            .sort((a, b) => a - b);
        }

        if (numbers !== null && numbers.length === 0) {
          return json({
            scope: scope.kind,
            program_id: team ? scope.programId : null,
            match_id,
            url: null,
            point_count: 0,
            point_numbers: [],
            note: "No point of this match fits. Nothing to watch.",
          });
        }
        // What the views can say about a video: an analysed match has the
        // one it was analysed from; a SwingVision import has one only when
        // it was attached in the app; a match entered by hand has none.
        const source = row.source ?? null;
        const shown = numbers ? numbers.slice(0, MAX_POINT_SET) : null;
        const link = videoLink(match_id, filters, numbers);
        const filtered = link.filters !== "";
        // A list sent with filters is not a count: the filters narrow it.
        const pointCount = shown && !filtered ? shown.length : null;
        if (source === null) {
          return json({
            scope: scope.kind,
            program_id: team ? scope.programId : null,
            match_id,
            source,
            url: null,
            has_video: "no",
            point_count: pointCount,
            point_numbers: shown,
            note: "This match was entered by hand and has no video to watch.",
          });
        }
        const notes = [
          ...(source === "video"
            ? [
                "An analysed match keeps its video only until its retention period ends; an old match may have none left to play.",
              ]
            : [
                "A SwingVision match has video only when one was attached in the app; without it the link has nothing to play.",
              ]),
          ...(numbers !== null && filtered
            ? [
                "The tab also applies the filters to this list, so fewer points may play than point_numbers holds: do not report its length as a count.",
              ]
            : []),
        ];
        return json({
          scope: scope.kind,
          program_id: team ? scope.programId : null,
          match_id,
          source,
          url: link.url,
          has_video: source === "video" ? "likely" : "unknown",
          point_count: pointCount,
          point_numbers: shown,
          truncated: link.truncated,
          filters_applied_by_the_tab: filtered,
          ...(notes.length > 0 ? { note: notes.join(" ") } : {}),
        });
      },
    ),
  );

  // ── describe_views ─────────────────────────────────────────────────────
  server.registerTool(
    "describe_views",
    {
      title: "Describe the ask views",
      description: READ_TOOL_DESCRIPTIONS.describe_views,
      inputSchema: {
        scope: z
          .enum(["personal", "team"])
          .optional()
          .describe(
            "personal (default) for the player's own matches; team when querying with a program_id, where ask.matches also carries player_name.",
          ),
      },
      annotations: READ_ONLY,
    },
    guarded("describe_views", read.describeViews),
  );

  // ── run_query ──────────────────────────────────────────────────────────
  server.registerTool(
    "run_query",
    {
      title: "Run a query",
      description: READ_TOOL_DESCRIPTIONS.run_query,
      inputSchema: {
        sql: z
          .string()
          .min(1)
          .max(MAX_SQL_LENGTH)
          .describe("The SELECT that computes the answer; it must read scope."),
        scope_sql: z
          .string()
          .min(1)
          .max(MAX_SQL_LENGTH)
          .optional()
          .describe(
            `A SELECT returning the single column match_id: the matches the question is about. Default: ${ASK_ALL_MATCHES_SCOPE}.`,
          ),
        program_id: PROGRAM_ID,
      },
      annotations: READ_ONLY,
    },
    guarded("run_query", read.runQuery),
  );

  // ── ask ────────────────────────────────────────────────────────────────
  server.registerTool(
    "ask",
    {
      title: "Ask a question",
      description: `Ask Advantage a whole question about the player's matches (or a program's, with program_id) and get its answer: a headline, the figures it rests on, the explanation, an optional visual block and the matches it was computed from. Spends one of the player's monthly questions, or one of the team's when the program shares a monthly pool, as asking on the Ask page does; a question the Ask page already answered over unchanged data is replayed from its cache and spends nothing (never a follow-up). Pass conversation_id to ask a follow-up in a saved conversation, and match_ids to pin the question to particular matches.`,
      inputSchema: {
        question: z
          .string()
          .min(1)
          .max(MAX_ASK_QUESTION_LENGTH)
          .describe("The question, in the player's own words."),
        program_id: PROGRAM_ID,
        conversation_id: UUID()
          .optional()
          .describe(
            "The conversation to continue, from an earlier answer's conversation_id.",
          ),
        match_ids: z
          .array(UUID())
          .max(MAX_ASK_TAGS)
          .optional()
          .describe(
            "Match ids from list_matches the question is about, as the page's match tags.",
          ),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        openWorldHint: false,
        idempotentHint: false,
      },
    },
    guarded(
      "ask",
      async ({ question, program_id, conversation_id, match_ids }) => {
        const allowed = assertAskAllowed(context.caller);
        if (!allowed.ok) {
          throw refusal("needs_session", allowed.reason);
        }
        const asked = question.trim();
        if (asked === "") {
          throw refusal("question_empty", "Type a question first.");
        }

        const scope = await resolveScope(program_id);
        const team = scope.kind === "team";

        // The matches in scope, as the page's tag menu lists them: a tag is
        // re-resolved against them, and none at all is the page's day zero.
        const { rows } = await runAskQuery(
          scope,
          ASK_ALL_MATCHES_SCOPE,
          listMatchesSql(team),
        );
        if (rows.length === 0) {
          throw refusal(
            "no_matches",
            team
              ? "Add a team match before you ask a question."
              : "Add a match before you ask a question.",
          );
        }
        const options = tagOptionsFromRows(rows, team);
        const resolved = resolveAskTags(
          (match_ids ?? []).map((id) => ({ kind: "match" as const, id })),
          options,
          scope,
        );
        if (!resolved.ok) {
          throw refusal("tag_not_resolved", resolved.reason);
        }

        const conversation = conversation_id
          ? await context.reads.conversation(
              conversation_id,
              team ? scope.programId : null,
            )
          : null;
        if (conversation_id && !conversation) {
          throw refusal(
            "conversation_not_found",
            "This conversation is not available.",
          );
        }

        const db = context.db;
        const onRun = async (run: AskRunRecord) => {
          const recorded = await db.rpc("ask_record_run", {
            p_run: askRunRow(run),
          });
          if (recorded.error) {
            console.warn("[mcp] could not record the run", {
              sqlstate: recorded.error.code,
              error: recorded.error.message,
            });
          }
          context.capture?.("ask_run", {
            ...askRunProperties(run, scope),
            trigger: "mcp",
          });
        };

        // The answer cache, read as the route reads it: a hit spends nothing.
        // Never for a follow-up — its meaning rests on the conversation, which
        // the key does not carry. Nor is an answer written from here: an
        // entry the page replays must carry its Watch links, and those need
        // the page's seat loader (`getAskPageSeats`), which reads the cookie
        // session this request does not have.
        const cacheKey = askCacheKey({
          question: asked,
          tags: resolved.tags,
          scope,
        });
        const dataVersion =
          context.model.configured && !conversation_id
            ? await readAskDataVersion(db, scope)
            : null;
        const cached = dataVersion
          ? await readAskCache(db, {
              key: cacheKey,
              version: dataVersion,
              scope,
            })
          : null;

        let events: AsyncGenerator<AskEvent, void, undefined>;
        if (cached) {
          events = replayCachedAnswer({
            db,
            cached,
            question: asked,
            tags: resolved.tags,
            conversationId: conversation?.id ?? null,
            scope,
            onRun,
          });
        } else {
          const reserved = await reserveAskQuestion(db, context.model, scope);
          if (!reserved.ok) {
            if (reserved.code === "ask_limit_reached") {
              throw refusal(
                "ask_limit_reached",
                reserved.detail
                  ? `${askLimitSentence(reserved.detail)} Ask resets on ${reserved.detail.resetsOn}.`
                  : askLimitSentence(null),
              );
            }
            console.error("[mcp] could not reserve a question", {
              error: reserved.message,
            });
            throw new Error("reserve_failed");
          }
          const input: AskQuestionInput = {
            db,
            model: context.model,
            now,
            question: asked,
            tags: resolved.tags,
            conversation: conversation
              ? conversationTurnsFromMessages(conversation.messages)
              : [],
            previousPlan: conversation
              ? previousPlanFromMessages(conversation.messages)
              : null,
            conversationId: conversation?.id ?? null,
            reservation: reserved.reservation,
            scope,
          };
          events = recordAskRun(input, {
            planModel: context.stageModels.plan,
            answerModel: context.stageModels.answer,
            onRun,
          });
        }

        return drainAnswer(events);
      },
    ),
  );

  return server;
}

/**
 * Read the stream to its end and shape the answer as one result: the
 * headline, the figures, the body text, the visual block, the sources and
 * where it was saved. An `error` event is the refusal it names, with the
 * same code the page branches on.
 */
async function drainAnswer(
  events: AsyncGenerator<AskEvent, void, undefined>,
): Promise<CallToolResult> {
  let headline: string | null = null;
  const figures: Pick<AskFigureEvent, "label" | "value">[] = [];
  let visual: AskVisual | null = null;
  let body = "";
  let noAdvice = false;
  let sources: AskSourceMatch[] = [];
  let done: {
    conversationId: string;
    answerId: string | null;
    used: number | null;
    cap: number | null;
  } | null = null;
  for await (const event of events) {
    switch (event.type) {
      case "headline":
        headline = event.text;
        break;
      case "figure":
        figures.push({ label: event.label, value: event.value });
        break;
      case "visual":
        visual = event.visual;
        break;
      case "text":
        body += event.delta;
        break;
      case "notice":
        // The one notice kind there is: the question asked for advice.
        noAdvice = true;
        break;
      case "sources":
        sources = event.matches;
        break;
      case "done":
        done = {
          conversationId: event.conversationId,
          answerId: event.answerId ?? null,
          used: event.used ?? null,
          cap: event.cap ?? null,
        };
        break;
      case "error":
        throw refusal(
          event.code,
          event.options?.length
            ? `${event.error} Options: ${event.options.join(" | ")}`
            : event.error,
        );
      default:
        break;
    }
  }
  if (!headline || !done) {
    throw new Error("the answer ended without a headline or a done event");
  }

  const summary = [
    headline,
    figures.map((figure) => `${figure.label}: ${figure.value}`).join("\n"),
    body.trim(),
    sources.length > 0
      ? `Computed from ${sources.length} match${sources.length === 1 ? "" : "es"}: ${sources
          .slice(0, 10)
          .map(
            (match) =>
              `${match.playedOn ?? "undated"} vs ${match.opponentName ?? "unknown opponent"}${match.scoreText ? ` (${match.scoreText})` : ""}`,
          )
          .join("; ")}${sources.length > 10 ? "; …" : ""}`
      : "",
  ]
    .filter((part) => part !== "")
    .join("\n\n");

  return json(
    {
      conversation_id: done.conversationId,
      answer_id: done.answerId,
      headline,
      figures,
      body: body.trim(),
      visual,
      no_advice: noAdvice,
      sources: sources.map((match) => ({
        match_id: match.matchId,
        played_on: match.playedOn,
        opponent: match.opponentName,
        score: match.scoreText,
        i_won: match.iWon,
        player: match.playerName,
      })),
      questions_used: done.used,
      questions_cap: done.cap,
    },
    summary,
  );
}

// ── Ask's agent mode ─────────────────────────────────────────────────────

const AGENT_SQL_SCHEMA = {
  type: "string",
  maxLength: MAX_SQL_LENGTH,
} as const;

/**
 * The read tools as Ask's agent mode calls them (`src/lib/services/ask/agent.ts`):
 * the connector's handlers above, bound to the question's scope — the model
 * passes no program_id, the route already checked membership — and to the
 * question's database, so every query is checked by `checkAskSql()` and
 * runs through `ask_run_query` / `ask_run_team_query` as the route's own
 * do, counted in the run record. No rate limit or daily cap: the question
 * itself is what is metered. A refusal is answered as `slug: sentence`, as
 * the connector answers it.
 */
export function createAskAgentToolbox(
  deps: AskReadDeps & { scope: AskScope },
): AskAgentToolbox {
  const read = askReadHandlers(deps);
  const programId =
    deps.scope.kind === "team" ? deps.scope.programId : undefined;
  const definitions: LLMTool[] = [
    {
      name: "list_matches",
      description: READ_TOOL_DESCRIPTIONS.list_matches,
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "get_match",
      description: READ_TOOL_DESCRIPTIONS.get_match,
      inputSchema: {
        type: "object",
        properties: {
          match_id: { type: "string", description: "A match id." },
        },
        required: ["match_id"],
      },
    },
    {
      name: "opponent_scouting",
      description: READ_TOOL_DESCRIPTIONS.opponent_scouting,
      inputSchema: {
        type: "object",
        properties: {
          opponent: {
            type: "string",
            description:
              "Part of an opponent's name, matched case-insensitively. Omit for every opponent.",
          },
        },
      },
    },
    {
      name: "describe_views",
      description: READ_TOOL_DESCRIPTIONS.describe_views,
      inputSchema: { type: "object", properties: {} },
    },
    {
      name: "run_query",
      description: READ_TOOL_DESCRIPTIONS.run_query,
      inputSchema: {
        type: "object",
        properties: {
          scope_sql: {
            ...AGENT_SQL_SCHEMA,
            description: `A SELECT returning the single column match_id: the matches the question is about. Default: ${ASK_ALL_MATCHES_SCOPE}.`,
          },
          sql: {
            ...AGENT_SQL_SCHEMA,
            description:
              "The SELECT that computes the answer; it must read scope.",
          },
        },
        required: ["sql"],
      },
    },
  ];

  const string = (value: unknown) =>
    typeof value === "string" && value.trim() !== "" ? value : undefined;
  const run = (name: string, args: Record<string, unknown>) => {
    switch (name) {
      case "list_matches":
        return read.listMatches({ program_id: programId });
      case "get_match": {
        const matchId = string(args.match_id);
        if (!matchId || !isUuid(matchId)) {
          throw refusal("invalid_match_id", "match_id must be a match's uuid.");
        }
        return read.getMatch({ match_id: matchId, program_id: programId });
      }
      case "opponent_scouting":
        return read.opponentScouting({
          opponent: string(args.opponent)?.trim().slice(0, 120),
          program_id: programId,
        });
      case "describe_views":
        return read.describeViews({ scope: deps.scope.kind });
      case "run_query": {
        const sql = string(args.sql);
        const scopeSql = string(args.scope_sql);
        if (
          !sql ||
          sql.length > MAX_SQL_LENGTH ||
          (scopeSql?.length ?? 0) > MAX_SQL_LENGTH
        ) {
          throw refusal("invalid_sql", "sql must be one SELECT.");
        }
        return read.runQuery({
          sql,
          scope_sql: scopeSql,
          program_id: programId,
        });
      }
      default:
        throw refusal("unknown_tool", `There is no tool named ${name}.`);
    }
  };

  return {
    definitions,
    async call(name, args) {
      try {
        const result = await run(name, args);
        const first = result.content[0];
        return {
          ok: result.isError !== true,
          text: first && first.type === "text" ? first.text : "",
          ...(result.structuredContent
            ? { structured: result.structuredContent as Row }
            : {}),
        };
      } catch (error) {
        if (error instanceof Refusal) {
          return { ok: false, text: `${error.slug}: ${error.sentence}` };
        }
        console.error(`[ask] agent tool ${name} failed`, {
          error: error instanceof Error ? error.message : String(error),
        });
        return {
          ok: false,
          text: "internal_error: Something went wrong on our side. Try another way.",
        };
      }
    },
  };
}
