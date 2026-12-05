import {
  type RallyLengthBand,
  rallyLengthBandOf,
} from "@/components/dashboard/matches/match-detail/match-filters/model";
import {
  ASK_VISUAL_FIELD_SEPARATOR,
  ASK_VISUAL_LINE_PREFIX,
  type AskRow,
} from "@/lib/services/ask/answer-render";
import { asksForTable } from "@/lib/services/ask/chart-request";
import { ASK_TABLE_ROWS, MAX_ASK_TABLE_ROWS } from "@/lib/services/ask/events";
import type { AskPromptTag } from "@/lib/services/ask/prompts";
import {
  ASK_VISUAL_WATCH_PREFIX,
  type AskTreeWatch,
  treeBranchWatch,
  treeWatchFields,
} from "@/lib/services/ask/tree";

/**
 * Losing plays: "What are Eli's losing plays?", "which of my shots miss the
 * most?", "where does he miss?".
 *
 * Read from the shots, never from the match totals. The fixed comparisons in
 * `compare.ts` know how many winners and errors a side had, not which stroke
 * or which direction they came off — so a question about losing plays sent
 * there came back as break points and aces. This is the server's own query
 * and the server's own answer, like the review (`review.ts`): the planner
 * only chooses the scope.
 *
 * Three things, for ONE side of the court — the subject:
 *
 *   - rally shots by stroke and direction, most often missed first (a miss is
 *     a ball out or in the net, which ends the point);
 *   - serves by stroke and direction, with how many were faults;
 *   - how the points the subject lost ended: the subject's own last shot
 *     missing, or the other side's last shot landing in.
 *
 * It states what happened. It never says what to do about it: "his backhand
 * down the line missed 8 of 48" is the answer, "so hit to his backhand" is
 * not.
 */

/** Groups smaller than this are left out: one miss in three is not a pattern. */
export const MIN_ASK_PLAYS_SHOTS = 8;

/** At most this many rows per section. */
export const MAX_ASK_PLAYS_ROWS = 6;

/** Whose plays: the opponent's side of the court, or the viewer's (the program's player, in a team). */
export type AskPlaysSubject = "opponent" | "mine";

const LOSING_PLAYS =
  /\b(?:losing|worst|weakest|bad|weak) (?:plays?|patterns?|shots?|strokes?)\b|\b(?:shots?|strokes?|plays?|patterns?)\b[^?.!]*\b(?:los(?:e|es|ing|t)|miss(?:es|ed|ing)?|errors?|bad|worst|weak(?:est|ness(?:es)?)?|break(?:s|ing)? down|struggl\w*|fail\w*)\b|\bwhere\b[^?.!]*\bmiss(?:es|ed|ing)?\b|\bwhich (?:shots?|strokes?)\b|\b(?:errors?|misses) by (?:stroke|shot|direction|placement)\b/i;

/** Whether the question asks for losing plays: misses and errors by stroke and direction. */
export function asksForLosingPlays(question: string): boolean {
  return LOSING_PLAYS.test(question);
}

const OTHER_POSSESSIVE =
  /\b(?:his|her|their|opponent['’]?s|(?:this|that) player['’]?s)\b/i;
const OWN_POSSESSIVE = /\b(?:my|our)\b/i;
const ABOUT_THE_OPPONENT =
  /\b(?:opponents?|(?:this|that) players?|he|she|him|they|them)\b/i;
const ABOUT_ME = /\b(?:i|me|mine|we|us)\b/i;
// The opponent's, as a possessive: "the opponent's serve", "his opponents'
// misses". A bare "opponents" ("Rudy versus all his opponents") names who the
// program's player played, not whose shots the question is about.
const OPPONENT_WORD = /\bopponent(?:['’]s|s['’])/i;

/**
 * The side a question names in its own words ("my", "his", "the
 * opponent's"), or null when it names none: the rules of
 * `losingPlaysSubject()` without its fallback to the tags and to the
 * viewer. In a team, only a word for the opponent names a side.
 */
export function namedPlaysSubject(
  question: string,
  team = false,
  /** Only "my", "his" and their kin: a correction's "I meant" names no side. */
  possessiveOnly = false,
): AskPlaysSubject | null {
  if (team) return OPPONENT_WORD.test(question) ? "opponent" : null;
  // In a correction ("No, I meant my opponent's plays") "my" names whose
  // opponent, not whose plays. Only there: elsewhere the first-word rule
  // stands as it was ("where did my opponent beat me" is about me).
  const text = possessiveOnly
    ? question.replace(/\b(?:my|our)\s+(?=opponents?\b)/gi, "")
    : question;
  const first = (own: RegExp, other: RegExp): AskPlaysSubject | null => {
    const a = text.search(own);
    const b = text.search(other);
    if (a < 0 && b < 0) return null;
    if (b < 0 || (a >= 0 && a < b)) return "mine";
    return "opponent";
  };
  const possessive = first(OWN_POSSESSIVE, OTHER_POSSESSIVE);
  return possessiveOnly
    ? possessive
    : (possessive ?? first(ABOUT_ME, ABOUT_THE_OPPONENT));
}

/**
 * Whose losing plays the question is about. Whose plays they are is read
 * first from the possessive ("my losing plays against him" is the viewer's,
 * "his against me" the opponent's), then from any word for one side; a
 * question that says neither is the tagged opponent's when there is one.
 * The viewer is, in a team, the program's player.
 */
export function losingPlaysSubject(
  question: string,
  tags: readonly AskPromptTag[],
  team = false,
): AskPlaysSubject {
  // In a team, "his", "her" and "this player" name the program's own player
  // — the one the question is about. Only a word for the opponent, or an
  // opponent tagged with no player beside it, is the other side.
  if (team) {
    if (OPPONENT_WORD.test(question)) return "opponent";
    const opponentTag = tags.some((tag) => tag.kind === "opponent");
    const playerTag = tags.some((tag) => tag.kind === "player");
    return opponentTag && !playerTag ? "opponent" : "mine";
  }
  // "My opponent's winners" is the opponent's: the "my" is whose opponent.
  if (/\b(?:my|our)\s+opponent(?:['’]s|s['’])/i.test(question))
    return "opponent";
  // Each rule names a side by the word for it that comes FIRST: "which shots
  // do I miss against him" is about me, "where does he beat me" about him.
  return (
    namedPlaysSubject(question) ??
    (tags.some((tag) => tag.kind === "opponent") ? "opponent" : "mine")
  );
}

/**
 * The query, over `scope`. One row per group, every section the same
 * columns: `section` (total, rally, serve, lost_error, lost_winner),
 * `stroke`, `direction`, `shots`, `missed`, `miss_pct`, `place`.
 *
 * The `total` row comes first: `shots` is how many points the subject lost,
 * `missed` how many matches in scope have any shot recorded. `lost_error`
 * and `lost_winner` count points: the subject's own miss that ended a point
 * they lost, and the other side's ball that landed in to end one.
 *
 * The rally and serve sections are per shot, read from ask.shots. The
 * lost_* sections and the total are per point, read from ask.point_plays,
 * where the last shot of every point is already picked out (migration
 * 20261015090038) — one row per point, so a SwingVision double fault, whose
 * two serves share a shot number, is one lost point and not two. Its
 * direction is taken from the same pass over ask.shots as the miss rates
 * (by last_shot_number), not from the view's last_direction, so ask.shots
 * is built once per query rather than twice.
 */
export function losingPlaysSql(
  subject: AskPlaysSubject,
  rally: AskRallyLength | null = null,
  court: AskPlaysCourt | null = null,
  serve: AskPlaysServe | null = null,
): string {
  // `mine` is the viewer's side; `i_won` is too.
  const theirs = subject === "mine" ? "true" : "false";
  const lost = subject === "mine" ? "false" : "true";
  const filter = pointFilter(rally, court, serve);
  // A rally length, a side or a serve narrows the shots to the points that have it.
  const shotPoints =
    filter === ""
      ? ""
      : `\n  and (s.match_id, s.point_number) in (
    select p.match_id, p.point_number from ask.point_plays p
    where p.match_id in (select match_id from scope)${filter}
  )`;
  return `with sh as (
  select s.match_id, s.point_number, s.shot_number, s.mine, s.shot_type, s.direction, s.result
  from ask.shots s
  where s.match_id in (select match_id from scope)${shotPoints}
),
ended as (
  select p.match_id, p.has_shots, p.i_won, p.last_mine,
    p.last_shot_type as shot_type, l.direction, p.last_result as result
  from ask.point_plays p
  left join (
    select match_id, point_number, shot_number, coalesce(shot_type, '') as label, mine, min(direction) as direction
    from sh
    group by match_id, point_number, shot_number, coalesce(shot_type, ''), mine
  ) l on l.match_id = p.match_id and l.point_number = p.point_number
    and l.shot_number = p.last_shot_number and l.label = coalesce(p.last_shot_type, '') and l.mine = p.last_mine
  where p.match_id in (select match_id from scope)${filter}
),
grouped as (
  select case when shot_type in ('First Serve', 'Second Serve') then 'serve' else 'rally' end as section,
    shot_type as stroke, direction, count(*) as shots,
    count(*) filter (where result in ('Out', 'Net')) as missed,
    round(100.0 * count(*) filter (where result in ('Out', 'Net')) / count(*), 1) as miss_pct
  from sh
  where mine = ${theirs} and direction is not null
    and shot_type in ('Forehand', 'Backhand', 'Volley', 'Overhead', 'First Serve', 'Second Serve')
  group by shot_type, direction
  having count(*) >= ${MIN_ASK_PLAYS_SHOTS}
  union all
  select case when last_mine = ${theirs} then 'lost_error' else 'lost_winner' end,
    shot_type, direction, count(*), null, null
  from ended
  where has_shots and i_won = ${lost} and shot_type is not null and direction is not null
    and ((last_mine = ${theirs} and result in ('Out', 'Net')) or (last_mine <> ${theirs} and result = 'In'))
  group by 1, shot_type, direction
  union all
  select 'total', null, null,
    count(*) filter (where has_shots and i_won = ${lost}),
    count(distinct match_id) filter (where has_shots), null
  from ended
),
ranked as (
  select section, stroke, direction, shots, missed, miss_pct,
    row_number() over (partition by section order by miss_pct desc nulls last, shots desc) as place
  from grouped
)
select section, stroke, direction, shots, missed, miss_pct, place
from ranked
where place <= ${MAX_ASK_PLAYS_ROWS}
order by case section when 'total' then 0 when 'rally' then 1 when 'serve' then 2 when 'lost_error' then 3 else 4 end, place`;
}

/** Whether `sql` is one of the losing-plays queries, whatever it is narrowed to. */
export function isLosingPlaysSql(sql: string): boolean {
  return playsRequestOfSql(sql)?.kind === "losing";
}

// ── Writing the answer ───────────────────────────────────────────────────────

/** Who the sentences are about. */
export interface AskPlaysVoice {
  /** "Eli Stephenson", "Emon van Loben Sels", or "you". */
  name: string;
  /** "Eli Stephenson's", "your". */
  possessive: string;
  /** True when `name` is "you": the verbs agree with it. */
  second: boolean;
  /**
   * Whose side the plays are, for the tree's Video links (`tree.ts`).
   * Absent on a voice built by hand before it existed: the tree then draws
   * with no links.
   */
  subject?: AskPlaysSubject;
}

/** The voice for a subject: the one name the matches agree on, or a plain word for the side. */
export function losingPlaysVoice(
  subject: AskPlaysSubject,
  name: string | null,
  team = false,
): AskPlaysVoice {
  if (name) return { name, possessive: `${name}'s`, second: false, subject };
  // A team's answer over several of its players: never "you", which on the
  // team page is the coach reading it.
  if (subject === "mine" && team) {
    return {
      name: "the team",
      possessive: "the team's",
      second: false,
      subject,
    };
  }
  if (subject === "mine") {
    return { name: "you", possessive: "your", second: true, subject };
  }
  return {
    name: "the opponent",
    possessive: "the opponent's",
    second: false,
    subject,
  };
}

const S = ASK_VISUAL_FIELD_SEPARATOR;

const DIRECTION_PHRASE: Record<string, string> = {
  "Down the Line": "down the line",
  Crosscourt: "crosscourt",
  Middle: "through the middle",
  "Inside Out": "inside out",
  "Inside In": "inside in",
  T: "to the T",
  Wide: "out wide",
  Body: "into the body",
};

function phrase(row: AskRow): string {
  const stroke = String(row.stroke ?? "").toLowerCase();
  const direction = String(row.direction ?? "");
  return `${stroke} ${DIRECTION_PHRASE[direction] ?? direction.toLowerCase()}`;
}

function label(row: AskRow): string {
  const text = phrase(row);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** A shot row as the two steps of a tree branch — the stroke, then the direction in words — or null when it names neither. */
function treeSteps(row: AskRow): string[] | null {
  if (typeof row.stroke !== "string" || typeof row.direction !== "string") {
    return null;
  }
  return [
    row.stroke,
    DIRECTION_PHRASE[row.direction] ?? row.direction.toLowerCase(),
  ];
}

export function sentenceCase(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function joined(parts: readonly string[]): string {
  return parts.length <= 1
    ? (parts[0] ?? "")
    : `${parts.slice(0, -1).join(", ")} and ${parts[parts.length - 1]}`;
}

export function count(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

/**
 * The answer, in the renderer's syntax, from `losingPlaysSql()`'s rows, or
 * null when no match in scope has a shot recorded — that is "no data", and
 * the caller says so in its own words.
 *
 * Every figure is a cell reference: the rows go to the renderer exactly as
 * given, with the scope count added by the caller.
 */
export function buildLosingPlaysAnswer(
  rows: readonly AskRow[],
  voice: AskPlaysVoice,
  matchCount: number,
  rallyLength: AskRallyLength | null = null,
  court: AskPlaysCourt | null = null,
  serveFilter: AskPlaysServe | null = null,
  /** "In a table": the rally shots as a table, never the tree. */
  asTable = false,
): string | null {
  const within = playsFilterPhrase(rallyLength, court, serveFilter);
  const indexed = rows.map((row, index) => ({ row, ref: `r${index + 1}` }));
  const total = indexed.find((entry) => entry.row.section === "total");
  if (!total || count(total.row.missed) === 0) return null;
  const section = (name: string) =>
    indexed.filter((entry) => entry.row.section === name);
  const rally = section("rally");
  const serve = section("serve");
  const errors = section("lost_error");
  const winners = section("lost_winner");
  if (rally.length === 0 && serve.length === 0 && errors.length === 0) {
    return null;
  }

  const cell = (ref: string, column: string) => `{{${ref}.${column}}}`;
  const missedOf = (entry: { ref: string }) =>
    `${cell(entry.ref, "missed")} of ${cell(entry.ref, "shots")}`;

  // ── Headline: the rally shots missed most often ──
  let headline: string;
  if (rally.length > 0) {
    const top = rally.slice(0, 2);
    headline = `${sentenceCase(voice.possessive)} most-missed rally shots${within} were ${joined(
      top.map(
        (entry) =>
          `the ${phrase(entry.row)} (${missedOf(entry)}, ${cell(entry.ref, "miss_pct")})`,
      ),
    )}.`;
  } else if (serve.length > 0) {
    const top = serve[0];
    headline = `${sentenceCase(voice.possessive)} most-missed serve${within} was the ${phrase(top.row)}: ${missedOf(top)} were faults.`;
  } else {
    const top = errors[0];
    headline = `${sentenceCase(voice.possessive)} most common losing shot${within} was the ${phrase(top.row)}, which missed to end ${cell(top.ref, "shots")} points.`;
  }

  // ── The tree: rally shots as branches — the stroke, then the direction,
  // the miss rate as the bar — most missed first; the table when a row
  // cannot be a branch ──
  const caption = `${sentenceCase(voice.possessive)} rally shots${within} by direction, most often missed first.`;
  // The Video filter has the rally bands and no side, and the tree's links
  // carry no serve: a narrowed answer links only when its film would hold
  // exactly the points it counted.
  const band = rallyLength === null ? undefined : rallyFilterBand(rallyLength);
  const linkable =
    voice.subject !== undefined &&
    court === null &&
    serveFilter === null &&
    band !== null;
  const shown = rally.slice(0, ASK_TABLE_ROWS);
  const branches = shown.map((entry) => ({
    entry,
    steps: treeSteps(entry.row),
  }));
  const cells = (entry: { ref: string }) =>
    `${cell(entry.ref, "shots")} ${S} ${cell(entry.ref, "missed")} ${S} ${cell(entry.ref, "miss_pct")}`;
  const table =
    rally.length === 0
      ? []
      : !asTable && branches.every((branch) => branch.steps !== null)
        ? [
            `${ASK_VISUAL_LINE_PREFIX} tree ${S} ${caption}`,
            `COLUMNS: Stroke ${S} Direction`,
            `SERIES: Shots ${S} Missed ${S} Miss rate`,
            // Whose shots, so each branch can open the film on the points
            // it was hit in (`tree.ts`); a voice with no side draws no links.
            ...(linkable && voice.subject
              ? [
                  `${ASK_VISUAL_WATCH_PREFIX} ${treeWatchFields({ kind: "plays", subject: voice.subject, ...(band ? { rally: band } : {}) }).join(` ${S} `)}`,
                ]
              : []),
            ...branches.map(
              ({ entry, steps }) =>
                `ROW: ${(steps ?? []).join(` ${S} `)} ${S} ${cells(entry)}`,
            ),
          ]
        : [
            `${ASK_VISUAL_LINE_PREFIX} table ${S} ${caption}`,
            `COLUMNS: Shots ${S} Missed ${S} Miss rate`,
            ...shown.map(
              (entry) => `ROW: ${label(entry.row)} ${S} ${cells(entry)}`,
            ),
          ];

  // ── How the points they lost ended ──
  const paragraphs: string[] = [];
  const ended: string[] = [];
  const points = cell(total.ref, "shots");
  if (errors.length > 0) {
    ended.push(
      `Of the ${points} points ${voice.name} lost${within}, the most common finish was ${voice.second ? "your" : "their"} own miss: ${joined(
        errors
          .slice(0, 3)
          .map(
            (entry) => `the ${phrase(entry.row)} (${cell(entry.ref, "shots")})`,
          ),
      )}.`,
    );
  } else {
    ended.push(`${sentenceCase(voice.name)} lost ${points} points${within}.`);
  }
  if (winners.length > 0) {
    ended.push(
      `The balls that won points against ${voice.second ? "you" : voice.name} came most from ${joined(
        winners
          .slice(0, 3)
          .map(
            (entry) => `the ${phrase(entry.row)} (${cell(entry.ref, "shots")})`,
          ),
      )}.`,
    );
  }
  paragraphs.push(ended.join(" "));

  // ── Serve ──
  if (serve.length > 0) {
    const first = serve.filter((entry) => entry.row.stroke === "First Serve");
    const second = serve.filter((entry) => entry.row.stroke === "Second Serve");
    const parts: string[] = [];
    if (first.length > 0) {
      parts.push(
        `first serves were faults on ${joined(
          first.map(
            (entry) =>
              `${missedOf(entry)} ${DIRECTION_PHRASE[String(entry.row.direction)] ?? String(entry.row.direction).toLowerCase()}`,
          ),
        )}`,
      );
    }
    if (second.length > 0) {
      parts.push(
        `second serves were double faults on ${joined(
          second.map(
            (entry) =>
              `${missedOf(entry)} ${DIRECTION_PHRASE[String(entry.row.direction)] ?? String(entry.row.direction).toLowerCase()}`,
          ),
        )}`,
      );
    }
    paragraphs.push(
      `On serve${within}, ${voice.possessive} ${parts.join("; ")}.`,
    );
  }

  // ── What it was counted from ──
  const withShots = count(total.row.missed);
  paragraphs.push(
    withShots < matchCount
      ? `Counted from the shots of ${cell(total.ref, "missed")} of the ${cell(total.ref, "matches_in_scope")} matches here; the others have ${within === "" ? "no shot-by-shot data" : `no recorded shot${within}`}. A shot type with fewer than eight balls in one direction is left out.`
      : withShots === 1
        ? "Counted from the shots of this one match. A shot type with fewer than eight balls in one direction is left out."
        : `Counted from the shots of ${cell(total.ref, "missed")} matches. A shot type with fewer than eight balls in one direction is left out.`,
  );

  return [headline, ...table, "", ...paragraphs.flatMap((p) => [p, ""])]
    .join("\n")
    .trimEnd();
}

/** What "no data" says when no match in scope has a shot recorded. */
export const ASK_NO_SHOTS_MESSAGE =
  "None of these matches has shot-by-shot data, so strokes and directions can't be counted. Shots come from Advantage Intelligence video or a SwingVision file; a match entered by hand has only its score and totals.";

// ── Winning plays ────────────────────────────────────────────────────────────

const WINNING_PLAYS =
  /\b(?:best|winning|strongest|good|top|favou?rite)\s+(?:plays?|patterns?|shots?|strokes?|weapons?)\b|\bstrengths?\b|\b(?:which|what)\s+(?:shots?|plays?|strokes?)\b[^?.!]*\b(?:win|wins|won)\b|\b(?:shots?|plays?|patterns?|strokes?)\b[^?.!]*\b(?:should|to|can|could)\b[^?.!]*\bkeep\s+(?:going(?!\s+(?:out|long|wide|short|in|into)\b)|doing|using|hitting|playing|running)\b/i;

/**
 * Whether the question asks for winning plays: which strokes, in which
 * direction, won the subject points — or which to keep going to ("what
 * patterns should I keep going", "which plays should she keep using").
 * Losing plays are asked for first, so "winning and losing" is the losing
 * plays' answer, which shows both ends.
 */
export function asksForWinningPlays(question: string): boolean {
  return WINNING_PLAYS.test(question);
}

/**
 * Whose winning plays. In a team, "this player" and "his" are the program's
 * player — the one the conversation is about — and only a word for the
 * opponent, or an opponent tagged with no player, is the other side. On the
 * personal page it is `losingPlaysSubject()`'s rule.
 */
export function winningPlaysSubject(
  question: string,
  tags: readonly AskPromptTag[],
  team: boolean,
): AskPlaysSubject {
  // The losing plays' rule, team words and all: whose plays is the same
  // question whichever way they went.
  return losingPlaysSubject(question, tags, team);
}

/**
 * The `ended` CTE the winning and both-ends plays queries open with: every
 * point in scope that the rally, side and serve filters keep, with its last
 * shot and the one before it.
 */
function endedPointsCte(
  rally: AskRallyLength | null,
  court: AskPlaysCourt | null,
  serve: AskPlaysServe | null,
): string {
  return `with ended as (
  select p.match_id, p.has_shots, p.i_won,
    p.last_mine, p.last_shot_type, p.last_direction, p.last_result,
    p.prev_mine, p.prev_shot_type, p.prev_direction
  from ask.point_plays p
  where p.match_id in (select match_id from scope)${pointFilter(rally, court, serve)}
)`;
}

/**
 * The query, over `scope`. A `total` row first — `points` the subject won,
 * `winners` how many of those a play below accounts for, `errors_drawn`
 * how many matches have shots — then one `play` row per stroke and
 * direction: the points it won (`points`), as the subject's own winner
 * (`winners`) or as the shot before the other side's miss (`errors_drawn`),
 * and its share of all the points the subject won (`points_pct`, of the
 * total row's `points`). Most points first.
 *
 * Per point, from ask.point_plays: the last shot of every point and the
 * one before it are already picked out there (migration 20261015090038),
 * so a point is counted once however the vendor numbered its shots.
 */
export function winningPlaysSql(
  subject: AskPlaysSubject,
  rally: AskRallyLength | null = null,
  court: AskPlaysCourt | null = null,
  serve: AskPlaysServe | null = null,
): string {
  const theirs = subject === "mine" ? "true" : "false";
  return `${endedPointsCte(rally, court, serve)},
credited as (
  select last_shot_type as stroke, last_direction as direction, 'winner' as kind
  from ended
  where has_shots and i_won = ${theirs} and last_mine = ${theirs} and last_result = 'In'
  union all
  select prev_shot_type, prev_direction, 'drew'
  from ended
  where has_shots and i_won = ${theirs} and last_mine <> ${theirs} and last_result in ('Out', 'Net')
    and prev_mine = ${theirs}
),
plays as (
  select stroke, direction, count(*) as points,
    count(*) filter (where kind = 'winner') as winners,
    count(*) filter (where kind = 'drew') as errors_drawn
  from credited
  where stroke is not null and direction is not null
    and stroke in ('Forehand', 'Backhand', 'Volley', 'Overhead', 'First Serve', 'Second Serve')
  group by stroke, direction
),
won as (
  select count(*) as points from ended where has_shots and i_won = ${theirs}
),
ranked as (
  select 'play' as section, stroke, direction, points, winners, errors_drawn,
    round(100.0 * points / nullif((select points from won), 0), 1) as points_pct,
    row_number() over (order by points desc, winners desc) as place
  from plays
)
select 'total' as section, null as stroke, null as direction,
  (select points from won) as points,
  (select coalesce(sum(points), 0) from plays) as winners,
  (select count(distinct match_id) from ended where has_shots) as errors_drawn,
  null::numeric as points_pct
union all
select section, stroke, direction, points, winners, errors_drawn, points_pct
from ranked
where place <= ${MAX_ASK_TABLE_ROWS}`;
}

/** Whether `sql` is one of the winning-plays queries, whatever it is narrowed to. */
export function isWinningPlaysSql(sql: string): boolean {
  return playsRequestOfSql(sql)?.kind === "winning";
}

/** Which plays answer: the shots that won points, the ones that lost them, or both side by side. */
export type AskPlaysKind = "winning" | "losing" | "both";

/** One of the server's plays answers: which, whose, and the points it is narrowed to. */
export interface AskPlaysRequest {
  kind: AskPlaysKind;
  subject: AskPlaysSubject;
  rally: AskRallyLength | null;
  court: AskPlaysCourt | null;
  serve: AskPlaysServe | null;
}

/**
 * The plays answer `sql` is the query of, read back from the sql itself —
 * the server knows its own queries by rebuilding them — or null for any
 * other query. How a follow-up to a plays answer keeps what it does not
 * change.
 */
export function playsRequestOfSql(sql: string | null): AskPlaysRequest | null {
  if (!sql) return null;
  const rally = rallyLengthOfPlaysSql(sql);
  const court = courtOfPlaysSql(sql);
  const serve = serveOfPlaysSql(sql);
  for (const kind of ["winning", "losing", "both"] as const) {
    for (const subject of ["mine", "opponent"] as const) {
      if (sql === playsSql({ kind, subject, rally, court, serve })) {
        return { kind, subject, rally, court, serve };
      }
    }
  }
  return null;
}

/** The query of a plays answer. */
export function playsSql(request: AskPlaysRequest): string {
  const { subject, rally, court, serve } = request;
  return request.kind === "winning"
    ? winningPlaysSql(subject, rally, court, serve)
    : request.kind === "losing"
      ? losingPlaysSql(subject, rally, court, serve)
      : bothPlaysSql(subject, rally, court, serve);
}

// ── Winning and losing, side by side ─────────────────────────────────────────

const BOTH_PLAYS =
  /\b(?:winning|best|good|strong(?:est)?|top)\b[^?.!]{0,40}\b(?:and|or|vs\.?|versus|&)\b[^?.!]{0,20}\b(?:losing|worst|bad|weak(?:est)?)\b|\b(?:losing|worst|bad|weak(?:est)?)\b[^?.!]{0,40}\b(?:and|or|vs\.?|versus|&)\b[^?.!]{0,20}\b(?:winning|best|good|strong(?:est)?|top)\b|\bstrengths?\s+(?:and|or|vs\.?|versus|&)\s+weakness(?:es)?\b|\bweakness(?:es)?\s+(?:and|or|vs\.?|versus|&)\s+strengths?\b/i;

/**
 * Whether the question asks for the winning and the losing plays together:
 * "winning and losing plays", "best and worst shots", "strengths and
 * weaknesses". Asked before either alone, since each one's words are in it.
 */
export function asksForBothPlays(question: string): boolean {
  return BOTH_PLAYS.test(question) && ABOUT_PLAYS.test(question);
}

/**
 * The query, over `scope`: every stroke and direction with the points the
 * subject won with it (`points_won`: their own winner, or the shot before
 * the other side's miss — the winning plays' count) beside the points they
 * lost on it (`points_lost`: their own miss that ended the point — the
 * losing plays' `lost_error`), and the difference (`net`). A `total` row
 * first: the points won and lost that have shots, and in `net` how many
 * matches have any. Most points either way first.
 *
 * Per point, from ask.point_plays, as the winning plays read it.
 */
export function bothPlaysSql(
  subject: AskPlaysSubject,
  rally: AskRallyLength | null = null,
  court: AskPlaysCourt | null = null,
  serve: AskPlaysServe | null = null,
): string {
  const theirs = subject === "mine" ? "true" : "false";
  const lost = subject === "mine" ? "false" : "true";
  return `${endedPointsCte(rally, court, serve)},
credited as (
  select last_shot_type as stroke, last_direction as direction, 'won' as kind
  from ended
  where has_shots and i_won = ${theirs} and last_mine = ${theirs} and last_result = 'In'
  union all
  select prev_shot_type, prev_direction, 'won'
  from ended
  where has_shots and i_won = ${theirs} and last_mine <> ${theirs} and last_result in ('Out', 'Net')
    and prev_mine = ${theirs}
  union all
  select last_shot_type, last_direction, 'lost'
  from ended
  where has_shots and i_won = ${lost} and last_mine = ${theirs} and last_result in ('Out', 'Net')
),
plays as (
  select stroke, direction,
    count(*) filter (where kind = 'won') as points_won,
    count(*) filter (where kind = 'lost') as points_lost
  from credited
  where stroke is not null and direction is not null
    and stroke in ('Forehand', 'Backhand', 'Volley', 'Overhead', 'First Serve', 'Second Serve')
  group by stroke, direction
),
ranked as (
  select 'play' as section, stroke, direction, points_won, points_lost,
    points_won - points_lost as net,
    row_number() over (order by points_won + points_lost desc, points_won desc) as place
  from plays
)
select 'total' as section, null as stroke, null as direction,
  (select count(*) from ended where has_shots and i_won = ${theirs}) as points_won,
  (select count(*) from ended where has_shots and i_won = ${lost}) as points_lost,
  (select count(distinct match_id) from ended where has_shots) as net
union all
select section, stroke, direction, points_won, points_lost, net
from ranked
where place <= ${MAX_ASK_TABLE_ROWS}`;
}

/**
 * The answer from `bothPlaysSql()`'s rows — one table, a row per play: the
 * points won with it, the points lost on it, and the difference — or null
 * when no point in scope ended on a recorded shot of the subject's. Every
 * figure is a cell reference.
 */
export function buildBothPlaysAnswer(
  rows: readonly AskRow[],
  voice: AskPlaysVoice,
  matchCount: number,
  rally: AskRallyLength | null = null,
  court: AskPlaysCourt | null = null,
  serve: AskPlaysServe | null = null,
): string | null {
  const within = playsFilterPhrase(rally, court, serve);
  const indexed = rows.map((row, index) => ({ row, ref: `r${index + 1}` }));
  const total = indexed.find((entry) => entry.row.section === "total");
  const plays = indexed.filter((entry) => entry.row.section === "play");
  if (!total || plays.length === 0) return null;
  const cell = (ref: string, column: string) => `{{${ref}.${column}}}`;
  const most = (column: "points_won" | "points_lost") =>
    plays.reduce((best, entry) =>
      count(entry.row[column]) > count(best.row[column]) ? entry : best,
    );
  const won = most("points_won");
  const lostMost = most("points_lost");
  const yours = voice.second ? "your" : "their";
  const headline =
    count(lostMost.row.points_lost) === 0
      ? `${sentenceCase(voice.possessive)} ${phrase(won.row)} won the most points${within}: ${cell(won.ref, "points_won")}.`
      : count(won.row.points_won) === 0
        ? `${sentenceCase(voice.possessive)} ${phrase(lostMost.row)} lost the most points${within}: ${cell(lostMost.ref, "points_lost")}.`
        : `${sentenceCase(voice.possessive)} ${phrase(won.row)} won the most points${within} (${cell(won.ref, "points_won")}) and the ${phrase(lostMost.row)} lost the most (${cell(lostMost.ref, "points_lost")}).`;
  const table = [
    `${ASK_VISUAL_LINE_PREFIX} table ${S} ${sentenceCase(voice.possessive)} plays${within}, by stroke and direction: points won with each, and points lost on it.`,
    `COLUMNS: Points won ${S} Points lost ${S} Net`,
    ...plays
      .slice(0, ASK_TABLE_ROWS)
      .map(
        (entry) =>
          `ROW: ${label(entry.row)} ${S} ${cell(entry.ref, "points_won")} ${S} ${cell(entry.ref, "points_lost")} ${S} ${cell(entry.ref, "net")}`,
      ),
  ];
  const withShots = count(total.row.net);
  const paragraphs = [
    `A play's points won are its winners and the errors it drew; its points lost are ${yours} own misses with it that ended the point. A ball hit past ${voice.second ? "you" : voice.name} for a winner is no play of ${voice.second ? "yours" : "theirs"}, so the two columns do not add up to every point: ${voice.name} won ${cell(total.ref, "points_won")} and lost ${cell(total.ref, "points_lost")}${within}.`,
    withShots < matchCount
      ? `Counted from the shots of ${cell(total.ref, "net")} of the ${cell(total.ref, "matches_in_scope")} matches here; the others have ${within === "" ? "no shot-by-shot data" : `no recorded shot${within}`}.`
      : withShots === 1
        ? "Counted from the shots of this one match."
        : `Counted from the shots of ${cell(total.ref, "net")} matches.`,
  ];
  return [headline, ...table, "", ...paragraphs.flatMap((p) => [p, ""])]
    .join("\n")
    .trimEnd();
}

// ── Rally length ─────────────────────────────────────────────────────────────

/**
 * The rallies a plays question is narrowed to, in shots, the serve
 * included: `min` to `max`, `max` null for no upper bound. The bands are
 * the ones ask.match_stats and ask.point_plays.rally_band count — short
 * 1–4, medium 5–9, long 10 or more (migration 20261015090038).
 */
export interface AskRallyLength {
  min: number;
  max: number | null;
}

export const ASK_SHORT_RALLY: AskRallyLength = { min: 1, max: 4 };
export const ASK_MEDIUM_RALLY: AskRallyLength = { min: 5, max: 9 };
export const ASK_LONG_RALLY: AskRallyLength = { min: 10, max: null };

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fifteen: 15,
  twenty: 20,
};
const N = String.raw`(\d{1,2}|one|two|three|four|five|six|seven|eight|nine|ten|twelve|fifteen|twenty)`;
// Upper bounds that exclude the number itself: "under 5 shots" ends at 4.
const STRICT_UPPER = "under|fewer than|less than|shorter than|below";
const AT_MOST = new RegExp(
  String.raw`\b(?:up to|at most|within(?: the first)?|${STRICT_UPPER}|max(?:imum)? of)\s+${N}\s*(?:-\s*)?shots?\b|\b${N}\s*(?:-\s*)?shots?\s+or\s+(?:less|fewer|under)\b|\b(?:first|opening)\s+${N}\s+shots?\b`,
  "i",
);
const BETWEEN = new RegExp(
  String.raw`\b${N}\s*(?:-|to)\s*${N}\s+shots?\b`,
  "i",
);
// Lower bounds that exclude the number itself: "over 5 shots" starts at 6.
const STRICT_LOWER = "more than|over|longer than|greater than|above|beyond";
const AT_LEAST = new RegExp(
  String.raw`\b(?:at least|${STRICT_LOWER})\s+${N}\s*(?:-\s*)?shots?\b|\b${N}\s*\+\s*shots?\b|\b${N}\s*(?:-\s*)?shots?\s+or\s+(?:more|longer)\b`,
  "i",
);
// Only a bound that opens with the comparator is strict: "4 shots or under"
// keeps the 4.
const STRICT_UPPER_LEAD = new RegExp(String.raw`^(?:${STRICT_UPPER})\b`, "i");
const STRICT_LOWER_LEAD = new RegExp(String.raw`^(?:${STRICT_LOWER})\b`, "i");
const AT_MOST_ALL = new RegExp(AT_MOST.source, "gi");
const AT_LEAST_ALL = new RegExp(AT_LEAST.source, "gi");
// "no" or "not" just before the comparator — but not the "or not" of "does it
// help or not over 5 shots", which belongs to the clause before.
const NEGATED =
  /(?:(?<!\bor\s+)\b(?:no|not)|\bnever(?:\s+\w+)?|n't(?:\s+\w+)?)\s+$/i;

/** Whether the match is negated: "no longer than 4". */
function negated(question: string, match: RegExpMatchArray): boolean {
  return NEGATED.test(question.slice(0, match.index));
}

const SHORT_RALLY = /\b(?:short(?:er)?|quick)\s+(?:rall(?:y|ies)|points?)\b/i;
const MEDIUM_RALLY = /\bmedium(?:[- ]length)?\s+(?:rall(?:y|ies)|points?)\b/i;
const LONG_RALLY = /\b(?:long(?:er)?|extended)\s+(?:rall(?:y|ies)|points?)\b/i;

function numberOf(word: string | undefined): number | null {
  if (word === undefined) return null;
  const lower = word.toLowerCase();
  const n = /^\d+$/.test(lower) ? Number(lower) : NUMBER_WORDS[lower];
  return n !== undefined && Number.isFinite(n) && n >= 1 && n <= 50 ? n : null;
}

/**
 * The rally length a question narrows its plays to — "short rallies",
 * "rallies that went up to 4 shots", "points of 10 shots or more" — or null
 * when it names none. "Under 5 shots" and "fewer than 5" are at most 4.
 */
export function rallyLengthOf(question: string): AskRallyLength | null {
  // "Rallies of 5 to 9 shots": both ends as said.
  const between = BETWEEN.exec(question);
  if (between) {
    const min = numberOf(between[1]);
    const max = numberOf(between[2]);
    if (min !== null && max !== null && min <= max) return { min, max };
  }
  // Every bound the question names, both ends kept: "at least 3 and no more
  // than 8" is 3 to 8. A negated bound turns over: "not under 5" is 5 or
  // more, "no more than 4" is at most 4. Bounds that cannot all hold ("over
  // 4 vs under 4") are a comparison: the first one read stands alone.
  const bounds: AskRallyLength[] = [];
  for (const most of question.matchAll(AT_MOST_ALL)) {
    const n = numberOf(most.slice(1).find((group) => group !== undefined));
    if (n === null) continue;
    const max = STRICT_UPPER_LEAD.test(most[0]) ? n - 1 : n;
    if (negated(question, most)) bounds.push({ min: max + 1, max: null });
    else if (max >= 1) bounds.push({ min: 1, max });
  }
  for (const least of question.matchAll(AT_LEAST_ALL)) {
    const n = numberOf(least.slice(1).find((group) => group !== undefined));
    if (n === null) continue;
    const min = STRICT_LOWER_LEAD.test(least[0]) ? n + 1 : n;
    if (!negated(question, least)) bounds.push({ min, max: null });
    else if (min > 1) bounds.push({ min: 1, max: min - 1 });
  }
  if (bounds.length > 0) {
    const min = Math.max(...bounds.map((bound) => bound.min));
    const maxes = bounds.flatMap((bound) =>
      bound.max === null ? [] : [bound.max],
    );
    const max = maxes.length > 0 ? Math.min(...maxes) : null;
    return max === null || min <= max ? { min, max } : bounds[0];
  }
  if (SHORT_RALLY.test(question)) return ASK_SHORT_RALLY;
  if (MEDIUM_RALLY.test(question)) return ASK_MEDIUM_RALLY;
  if (LONG_RALLY.test(question)) return ASK_LONG_RALLY;
  return null;
}

/** The query's line that keeps only those rallies. */
function rallyFilter(rally: AskRallyLength): string {
  return rally.max === null
    ? `    and p.rally_length >= ${rally.min}`
    : `    and p.rally_length between ${rally.min} and ${rally.max}`;
}

/** The service court a plays question is narrowed to, as ask.point_plays.court spells it. */
export type AskPlaysCourt = "Deuce" | "Ad";

/**
 * The serve a plays question is narrowed to: the one that started the
 * rally (ask.point_plays.serve_type), whoever served it. "Best plays on
 * second serves" is every point played behind a second serve.
 */
export type AskPlaysServe = "first" | "second";

/** The query's lines that keep only the points a rally length, a side and a serve name; "" for none. */
function pointFilter(
  rally: AskRallyLength | null,
  court: AskPlaysCourt | null,
  serve: AskPlaysServe | null = null,
): string {
  return [
    ...(rally === null ? [] : [rallyFilter(rally)]),
    ...(court === null ? [] : [`    and p.court = '${court}'`]),
    ...(serve === null
      ? []
      : [
          `    and p.serve_type = '${serve === "first" ? "First Serve" : "Second Serve"}'`,
        ]),
  ]
    .map((line) => `\n${line}`)
    .join("");
}

/**
 * The side a plays question names, only when it names it AS a side or a
 * court ("on the ad side", "deuce court"); null otherwise. A bare "at
 * deuce" is the score, which the plays queries cannot narrow to — that
 * question stays the planner's.
 */
export function playsCourtOf(question: string): AskPlaysCourt | null {
  const deuce = /\bdeuce\s+(?:side|court)s?\b/i.test(question);
  const ad = /\b(?:ad|advantage)\s+(?:side|court)s?\b/i.test(question);
  if (deuce === ad) return null;
  return deuce ? "Deuce" : "Ad";
}

/** The side a plays query was narrowed to, read back from its sql. */
export function courtOfPlaysSql(sql: string): AskPlaysCourt | null {
  const court = /\n {4}and p\.court = '(Deuce|Ad)'\n/.exec(sql);
  return court ? (court[1] as AskPlaysCourt) : null;
}

/**
 * The serve a plays question names, when it names exactly one: "on second
 * serves", "behind my first serve". Both ("by first and second serve") is a
 * split, which the plays queries do not draw.
 */
export function playsServeOf(question: string): AskPlaysServe | null {
  // "First and second serve" names both with one "serve".
  if (
    /\b(?:first|1st)\s*(?:and|or|vs\.?|versus|&|\/)\s*(?:second|2nd)\b/i.test(
      question,
    )
  ) {
    return null;
  }
  const first = /\b(?:first|1st)[- ]serves?\b/i.test(question);
  const second = /\b(?:second|2nd)[- ]serves?\b/i.test(question);
  if (first === second) return null;
  return first ? "first" : "second";
}

/** The serve a plays query was narrowed to, read back from its sql. */
export function serveOfPlaysSql(sql: string): AskPlaysServe | null {
  const serve = /\n {4}and p\.serve_type = '(First|Second) Serve'\n/.exec(sql);
  return serve ? (serve[1] === "First" ? "first" : "second") : null;
}

/** " in rallies of up to four shots on second-serve points on the ad side", or "" for no filter. */
export function playsFilterPhrase(
  rally: AskRallyLength | null,
  court: AskPlaysCourt | null,
  serve: AskPlaysServe | null = null,
): string {
  return `${rally === null ? "" : ` in ${rallyPhrase(rally)}`}${serve === null ? "" : ` on ${serve}-serve points`}${court === null ? "" : ` on the ${court === "Ad" ? "ad" : "deuce"} side`}`;
}

/**
 * Whether a follow-up to a plays answer asks for the same answer narrowed
 * or redrawn — "for short rallies", "on second serves", "on the ad side",
 * "in a table" — and nothing that is a question of its own.
 */
export function continuesPlays(question: string): boolean {
  return (
    rallyLengthOf(question) !== null ||
    playsCourtOf(question) !== null ||
    playsServeOf(question) !== null ||
    asksForTable(question)
  );
}

/** The rally length a plays query was narrowed to, read back from its sql. */
export function rallyLengthOfPlaysSql(sql: string): AskRallyLength | null {
  const between = /\n {4}and p\.rally_length between (\d+) and (\d+)\n/.exec(
    sql,
  );
  if (between) return { min: Number(between[1]), max: Number(between[2]) };
  const least = /\n {4}and p\.rally_length >= (\d+)\n/.exec(sql);
  return least ? { min: Number(least[1]), max: null } : null;
}

/** "rallies of up to four shots", "rallies of ten shots or more", as a phrase. */
export function rallyPhrase(rally: AskRallyLength): string {
  const words = (n: number) =>
    Object.entries(NUMBER_WORDS).find(([, value]) => value === n)?.[0] ??
    String(n);
  if (rally.max === null) return `rallies of ${words(rally.min)} shots or more`;
  if (rally.min <= 1) {
    return `rallies of up to ${words(rally.max)} ${rally.max === 1 ? "shot" : "shots"}`;
  }
  return `rallies of ${words(rally.min)} to ${words(rally.max)} shots`;
}

/**
 * The Video filter's rally band that holds exactly `rally`'s rallies
 * (`rallyLengthBandOf`), or null when none does — Ask's medium (5–9) and
 * long (10+) are not the filter's 5–8 and 9+.
 */
export function rallyFilterBand(rally: AskRallyLength): RallyLengthBand | null {
  const min = Math.max(rally.min, 1);
  const band = rallyLengthBandOf(min);
  if (band === null || rallyLengthBandOf(min - 1) === band) return null;
  if (rally.max === null) return band === "long" ? band : null;
  return rallyLengthBandOf(rally.max) === band &&
    rallyLengthBandOf(rally.max + 1) !== band
    ? band
    : null;
}

/**
 * The answer from `winningPlaysSql()`'s rows, or null when no point won in
 * scope ended on a recorded shot — "no data", said by the caller. Every
 * figure is a cell reference.
 */
export function buildWinningPlaysAnswer(
  rows: readonly AskRow[],
  voice: AskPlaysVoice,
  matchCount: number,
  rally: AskRallyLength | null = null,
  court: AskPlaysCourt | null = null,
  serve: AskPlaysServe | null = null,
  /** "In a table": the plays as a table, never the tree. */
  asTable = false,
): string | null {
  const within = playsFilterPhrase(rally, court, serve);
  const indexed = rows.map((row, index) => ({ row, ref: `r${index + 1}` }));
  const total = indexed.find((entry) => entry.row.section === "total");
  const plays = indexed.filter((entry) => entry.row.section === "play");
  if (!total || count(total.row.points) === 0 || plays.length === 0) {
    return null;
  }
  const cell = (ref: string, column: string) => `{{${ref}.${column}}}`;
  const top = plays[0];
  const headline = `${sentenceCase(voice.possessive)} best play${within} was the ${phrase(top.row)}: it won ${cell(top.ref, "points")} points — ${cell(top.ref, "winners")} as ${voice.second ? "your" : "their"} own winner and ${cell(top.ref, "errors_drawn")} by drawing an error.`;

  // The tree, as the losing plays draw theirs: each play a branch — the
  // stroke, then the direction. A play's film (`tree.ts`, `won`) holds every
  // point won with that shot anywhere in the rally, not only the ones it
  // ended, which the filter cannot pick out; the copy below says so. A
  // narrowed rally length the Video filter has no band for draws no links
  // rather than film of other rallies.
  const caption = `The shots that won ${voice.second ? "you" : voice.name} points${within}, by stroke and direction. Most points first.`;
  const branches = plays.slice(0, ASK_TABLE_ROWS).flatMap((entry) => {
    const steps = treeSteps(entry.row);
    return steps ? [{ entry, steps }] : [];
  });
  const band = rally === null ? undefined : rallyFilterBand(rally);
  // The Video filter has no side and the links carry no serve: an answer
  // narrowed to either draws no links.
  const watch: AskTreeWatch | null =
    voice.subject && band !== null && court === null && serve === null
      ? {
          kind: "plays",
          subject: voice.subject,
          won: true,
          ...(band ? { rally: band } : {}),
        }
      : null;
  // Whether any branch draws a link: the tree links only over one match
  // (`tree-visual.tsx`), and a serve or a middle is no Custom shot the
  // Video filter offers.
  const linked =
    !asTable &&
    watch !== null &&
    matchCount === 1 &&
    branches.some(({ entry }) => treeBranchWatch(watch, entry.row) !== null);
  const cells = (entry: { ref: string }) =>
    `${cell(entry.ref, "points")} ${S} ${cell(entry.ref, "winners")} ${S} ${cell(entry.ref, "points_pct")}`;
  const tree = asTable
    ? [
        `${ASK_VISUAL_LINE_PREFIX} table ${S} ${caption}`,
        `COLUMNS: Points won ${S} Winners ${S} Share of points won`,
        ...branches.map(
          ({ entry }) => `ROW: ${label(entry.row)} ${S} ${cells(entry)}`,
        ),
      ]
    : [
        `${ASK_VISUAL_LINE_PREFIX} tree ${S} ${caption}`,
        `COLUMNS: Stroke ${S} Direction`,
        `SERIES: Points won ${S} Winners ${S} Share of points won`,
        ...(watch
          ? [
              `${ASK_VISUAL_WATCH_PREFIX} ${treeWatchFields(watch).join(` ${S} `)}`,
            ]
          : []),
        ...branches.map(
          ({ entry, steps }) =>
            `ROW: ${steps.join(` ${S} `)} ${S} ${cells(entry)}`,
        ),
      ];

  const paragraphs: string[] = [];
  paragraphs.push(
    `${sentenceCase(voice.name)} won ${cell(total.ref, "points")} points${within}; ${cell(total.ref, "winners")} of them ended on a recorded shot of ${voice.second ? "yours" : "theirs"} — ${voice.second ? "your" : "their"} own winner, or the shot before the other side missed. A play's points won are its winners and the errors it drew.${linked ? " Each linked play below opens the film on every point won with it anywhere in the rally, so the film can hold more points than the play counts." : ""}`,
  );
  const withShots = count(total.row.errors_drawn);
  paragraphs.push(
    withShots < matchCount
      ? `Counted from the shots of ${cell(total.ref, "errors_drawn")} of the ${cell(total.ref, "matches_in_scope")} matches here; the others have ${within === "" ? "no shot-by-shot data" : `no recorded shot${within}`}.`
      : withShots === 1
        ? "Counted from the shots of this one match."
        : `Counted from the shots of ${cell(total.ref, "errors_drawn")} matches.`,
  );
  return [headline, ...tree, "", ...paragraphs.flatMap((p) => [p, ""])]
    .join("\n")
    .trimEnd();
}

// ── When the question could be any of them ──────────────────────────────────

const ABOUT_PLAYS =
  /\b(?:plays?|patterns?|shots?|strokes?|weapons?|strengths?|weakness(?:es)?|tendenc(?:y|ies)|game ?plan)\b/i;

/** Whether a question the planner could not place is about shots or plays. */
export function asksAboutPlays(question: string): boolean {
  return ABOUT_PLAYS.test(question);
}

/** What Ask asks back for such a question. */
export const ASK_PLAYS_CLARIFY_QUESTION = "Which of these should I look at?";

/**
 * The answers Ask has for a question about plays. Each choice is re-asked
 * as the question with the choice attached, and each one's words route to
 * its own fixed answer (`asksForWinningPlays`, `asksForLosingPlays`,
 * `plusOneBreakdownAsked`).
 */
export const ASK_PLAYS_CLARIFY_OPTIONS = [
  "Winning plays: the shots that won points",
  "Losing plays: the shots that lost points",
  "Serve +1 patterns",
  "Return +1 patterns",
] as const;

/**
 * The plays a correction routed by its rewrite (`routingQuestion()`) asks
 * for, or null when the server should not force them and the question is the
 * planner's, as it was before the rewrite. Forced only when the correction
 * keeps whose plays they are and changes what is asked of them: the same
 * side, and another rally length, court or serve, read from the rewrite ("No
 * I meant for only rallies that went up to 4 shots"), or the other kind when
 * the correction itself names it ("No, I meant losing plays"). Left unforced,
 * that one would be routed by the correction's bare words, which name no
 * side and carry no narrowing.
 *
 * Anything that might change whose plays they are is the planner's: a side
 * named in the correction or its rewrite ("my", "his", "opponent's"), a
 * player or opponent tag, or no plays answer to correct. So is a rewrite
 * that narrows as the corrected plays already did ("bad answer", rewritten
 * as the question before): forced, it would return the answer just
 * rejected, past the repeat check.
 */
export function correctionNarrowsPlays(
  question: string,
  rewrite: string,
  tags: readonly AskPromptTag[],
  team: boolean,
  corrected: AskPlaysRequest | null,
): AskPlaysRequest | null {
  if (corrected === null) return null;
  // Both ends are their own route, which reads the question as asked.
  if (corrected.kind === "both" || asksForBothPlays(rewrite)) return null;
  // The order the routes test them in.
  const kind = asksForLosingPlays(rewrite) ? "losing" : "winning";
  // Another kind is forced only when the correction's own words ask for it:
  // a rewrite that turned "No, long rallies" into the other kind guessed.
  if (
    kind !== corrected.kind &&
    !(kind === "losing"
      ? asksForLosingPlays(question)
      : asksForWinningPlays(question))
  ) {
    return null;
  }
  if (tags.some((tag) => tag.kind === "player" || tag.kind === "opponent")) {
    return null;
  }
  if (!keepsPlaysSide(question, team, corrected.subject)) return null;
  // The rewrite usually names the player ("Rudy Quan's best plays"): only
  // its side words are read, never a name.
  if (!keepsPlaysSide(rewrite, team, corrected.subject, false)) return null;
  const next: AskPlaysRequest = {
    kind,
    subject: corrected.subject,
    // A filter the rewrite leaves out is kept: "bad answer", rewritten
    // without the corrected plays' serve, is the same plays, not every serve.
    rally: rallyLengthOf(rewrite) ?? corrected.rally,
    court: playsCourtOf(rewrite) ?? corrected.court,
    serve: playsServeOf(rewrite) ?? corrected.serve,
  };
  const flat = (sql: string) => sql.replace(/\s+/g, " ");
  return flat(playsSql(corrected)) === flat(playsSql(next)) ? null : next;
}

/** "Rudy's", "Mara Sokolov's": a capitalised word's possessive that is not a contraction. */
const NAME_POSSESSIVE =
  /\b(?!(?:What|That|It|Let|There|Here|Who|He|She|Where|How)['’]s\b)[A-Z][\w-]*['’]s\b/;

/**
 * Whether the words name no side of the plays other than `subject`: a
 * follow-up or correction that names the same side ("his second serves",
 * after his plays) keeps them; one naming the other side is the planner's.
 * On a team page "his" and "her" may be either player, so only a word for
 * the opponent is read there; any other possessive is the planner's.
 */
export function keepsPlaysSide(
  words: string,
  team: boolean,
  subject: AskPlaysSubject,
  readNames = true,
): boolean {
  // A name's possessive ("Rudy's best plays") may be either side.
  if (readNames && NAME_POSSESSIVE.test(words)) return false;
  // Who the plays were against names no side: "against my opponents",
  // "against her".
  const own = words
    .replace(
      /\b(?:against|vs\.?|versus|beat|beats)\s+(?:(?:my|our|his|her|their|the)\s+)?(?:opponents?(?!['’])|her|him|them)\b/gi,
      "",
    )
    .replace(/\b(?:(?:my|our|his|her|their|the)\s+)?opponents\b(?!['’])/gi, "");
  const named = namedPlaysSubject(own, false, true);
  if (named === null) return true;
  if (!team) return named === subject;
  return (
    namedPlaysSubject(own, true, true) === "opponent" && subject === "opponent"
  );
}
