import { surnameList } from "@/lib/data/match-utils";
import {
  type AskSiblingRanking,
  comparedPairs,
  isNumber,
  perRowCountColumn,
  rowLabelColumn,
  siblingRankings,
  singleRowOwnCount,
  uniqueRowLabelTokens,
} from "@/lib/services/ask/facts";
import {
  type AskResolvedMeasure,
  askMeasure,
  askMeasureFullLabel,
  forcedErrorsColumn,
} from "@/lib/services/ask/measures";
import {
  ASK_VISUAL_KINDS,
  type AskAnswerEvent,
  type AskBarsVisual,
  type AskErrorEvent,
  type AskFigureEvent,
  type AskFormTick,
  type AskMomentumVisual,
  type AskServeVisual,
  type AskTableVisual,
  type AskTreeVisual,
  type AskVisual,
  type AskTrendVisual,
  type AskVisualKind,
  type AskVisualNumber,
  MAX_ASK_BARS_ROWS,
  MAX_ASK_FORM_RESULTS,
  MAX_ASK_MOMENTUM_POINTS,
  MAX_ASK_SERVE_COURTS,
  MAX_ASK_SPLIT_PARTS,
  MAX_ASK_TABLE_COLUMNS,
  MAX_ASK_TABLE_ROWS,
  MAX_ASK_TREE_BRANCHES,
  MAX_ASK_TREE_LEVELS,
  MAX_ASK_TREND_POINTS,
  MAX_ASK_VISUALS,
  MIN_ASK_FORM_RESULTS,
  MIN_ASK_MOMENTUM_POINTS,
  MIN_ASK_SERVE_COURTS,
  MIN_ASK_SPLIT_PARTS,
  MIN_ASK_TABLE_COLUMNS,
  MIN_ASK_TREE_BRANCHES,
  MIN_ASK_TREE_LEVELS,
  MIN_ASK_TREND_POINTS,
} from "@/lib/services/ask/events";
import {
  ASK_VISUAL_WATCH_PREFIX,
  type AskTreeWatch,
  parseTreeWatch,
  treeBranchWatch,
} from "@/lib/services/ask/tree";

/** The text with its first letter in capitals. */
function capitalise(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/**
 * The streaming transform between the model's answer text and the events the
 * Ask route sends (design "Route → Answer step", plan step 5).
 *
 * The rule it exists to enforce is "never type a number". The model writes
 * every figure, percentage, count and date as a reference to a cell of the
 * query result — `{{r2.second_serve_won_pct}}` — and this module substitutes
 * the cell's formatted value as the text streams. A digit the model typed
 * itself is dropped and reported. So every number the player reads traces to
 * a row the query returned, by construction: it is `/api/home-insight`'s rule
 * ("a number you write is a number nobody verified") made mechanical.
 *
 * The answer's shape, line by line:
 *
 *   1. the first non-blank line                → one `headline` event
 *   2. the figure lines directly beneath it    → `figure` events, at most
 *      (`ASK_FIGURE_LINE_SYNTAX`)                `MAX_ASK_FIGURES`, sent once
 *                                                the block has resolved, minus
 *                                                any that repeat a block cell
 *   3. an optional visual block                → one `visual` event, resolved
 *      (`ASK_VISUAL_SYNTAX`)                      against the rows
 *   4. everything after                        → `text` deltas
 *
 * A visual block that cannot be drawn — unknown kind, wrong shape, a cell the
 * result does not hold, a value of the wrong type, a limit exceeded, or a
 * second block — is dropped on its own and recorded in `droppedVisuals`; the
 * headline, figures and text still render. A bad reference anywhere else
 * still fails the whole answer, as it always has.
 *
 * Two things the server decides over the model's block (roadmap 3.9). A
 * `split` whose parts are not one whole — shares that do not sum to a
 * hundred, counts that nest or miss their total — is redrawn as a table of
 * its parts (`convertSplit()`); and a block that drops for its shape is
 * replaced by one picked from the rows themselves (`visualFromRows()`), the
 * way the server-written answers choose theirs. Both are recorded in
 * `convertedVisuals`.
 *
 * Pure: no database, no network, no Next.js.
 */

// ── The syntax the answer prompt quotes ──────────────────────────────────────

/**
 * How the model writes a number: row N of the result (1-based, in the order
 * the query returned them) and a column name exactly as the query named it.
 */
export const ASK_CELL_REFERENCE_SYNTAX = "{{rN.column}}";

/** What opens and closes a cell reference. */
export const ASK_CELL_REFERENCE_OPEN = "{{";
export const ASK_CELL_REFERENCE_CLOSE = "}}";

/** What a figure line starts with. Case-sensitive, at the start of the line. */
export const ASK_FIGURE_LINE_PREFIX = "FIGURE:";

/** What separates a figure line's label from its value. */
export const ASK_FIGURE_LINE_SEPARATOR = "=";

/**
 * A figure line, whole: the prefix, a label with no digits and no `=`, the
 * separator, and one cell reference.
 */
export const ASK_FIGURE_LINE_SYNTAX = `${ASK_FIGURE_LINE_PREFIX} <label> ${ASK_FIGURE_LINE_SEPARATOR} ${ASK_CELL_REFERENCE_SYNTAX}`;

/** Figure lines beyond this many are dropped and reported. */
export const MAX_ASK_FIGURES = 3;

/**
 * The visual block's lines. Each starts with one of these keywords, at the
 * start of the line, case-sensitive, and holds fields separated by
 * `ASK_VISUAL_FIELD_SEPARATOR`. The block opens with a `CHART:` line and
 * runs until the first line that starts with none of them.
 */
export const ASK_VISUAL_LINE_PREFIX = "CHART:";
export const ASK_VISUAL_SERIES_PREFIX = "SERIES:";
export const ASK_VISUAL_COLUMNS_PREFIX = "COLUMNS:";
export const ASK_VISUAL_ROW_PREFIX = "ROW:";
export const ASK_VISUAL_PLOT_PREFIX = "PLOT:";
export const ASK_VISUAL_FIELD_SEPARATOR = "|";

/** The line every block opens with: the kind, then the caption. */
export const ASK_VISUAL_LINE_SYNTAX = `${ASK_VISUAL_LINE_PREFIX} <kind> ${ASK_VISUAL_FIELD_SEPARATOR} <caption>`;

/**
 * The whole block, per kind, as the answer prompt quotes it. A cell is one
 * reference and nothing else; a label or caption is plain words, which may
 * hold a reference. `PLOT:` names result columns, not cells: the server walks
 * every row itself, so a trend or a form never needs thirty references.
 */
export const ASK_VISUAL_SYNTAX: Record<AskVisualKind, string> = {
  bars: [
    `${ASK_VISUAL_LINE_PREFIX} bars ${ASK_VISUAL_FIELD_SEPARATOR} <caption>`,
    `${ASK_VISUAL_SERIES_PREFIX} <subject label> ${ASK_VISUAL_FIELD_SEPARATOR} <baseline label>`,
    `${ASK_VISUAL_ROW_PREFIX} <label> ${ASK_VISUAL_FIELD_SEPARATOR} ${ASK_CELL_REFERENCE_SYNTAX} ${ASK_VISUAL_FIELD_SEPARATOR} ${ASK_CELL_REFERENCE_SYNTAX}`,
  ].join("\n"),
  table: [
    `${ASK_VISUAL_LINE_PREFIX} table ${ASK_VISUAL_FIELD_SEPARATOR} <caption>`,
    `${ASK_VISUAL_COLUMNS_PREFIX} <heading> ${ASK_VISUAL_FIELD_SEPARATOR} <heading> ${ASK_VISUAL_FIELD_SEPARATOR} <heading>`,
    `${ASK_VISUAL_ROW_PREFIX} <label> ${ASK_VISUAL_FIELD_SEPARATOR} ${ASK_CELL_REFERENCE_SYNTAX} ${ASK_VISUAL_FIELD_SEPARATOR} ${ASK_CELL_REFERENCE_SYNTAX} ${ASK_VISUAL_FIELD_SEPARATOR} ${ASK_CELL_REFERENCE_SYNTAX}`,
  ].join("\n"),
  trend: [
    `${ASK_VISUAL_LINE_PREFIX} trend ${ASK_VISUAL_FIELD_SEPARATOR} <caption>`,
    `${ASK_VISUAL_PLOT_PREFIX} <date column> ${ASK_VISUAL_FIELD_SEPARATOR} <value column>`,
  ].join("\n"),
  split: [
    `${ASK_VISUAL_LINE_PREFIX} split ${ASK_VISUAL_FIELD_SEPARATOR} <caption>`,
    `${ASK_VISUAL_ROW_PREFIX} <label> ${ASK_VISUAL_FIELD_SEPARATOR} ${ASK_CELL_REFERENCE_SYNTAX}`,
  ].join("\n"),
  serve: [
    `${ASK_VISUAL_LINE_PREFIX} serve ${ASK_VISUAL_FIELD_SEPARATOR} <caption>`,
    `${ASK_VISUAL_ROW_PREFIX} <court label> ${ASK_VISUAL_FIELD_SEPARATOR} ${ASK_CELL_REFERENCE_SYNTAX} ${ASK_VISUAL_FIELD_SEPARATOR} ${ASK_CELL_REFERENCE_SYNTAX} ${ASK_VISUAL_FIELD_SEPARATOR} ${ASK_CELL_REFERENCE_SYNTAX}`,
  ].join("\n"),
  form: [
    `${ASK_VISUAL_LINE_PREFIX} form ${ASK_VISUAL_FIELD_SEPARATOR} <caption>`,
    `${ASK_VISUAL_PLOT_PREFIX} <true-or-false column>`,
  ].join("\n"),
  // Server-written only (`momentum.ts`); never in the model's catalogue.
  momentum: [
    `${ASK_VISUAL_LINE_PREFIX} momentum ${ASK_VISUAL_FIELD_SEPARATOR} <caption>`,
    `${ASK_VISUAL_PLOT_PREFIX} <point column> ${ASK_VISUAL_FIELD_SEPARATOR} <won column> ${ASK_VISUAL_FIELD_SEPARATOR} <set column> ${ASK_VISUAL_FIELD_SEPARATOR} <break-point column> ${ASK_VISUAL_FIELD_SEPARATOR} <set-point column> ${ASK_VISUAL_FIELD_SEPARATOR} <match-point column>`,
  ].join("\n"),
  // Server-written only (`serve-plus-one.ts`, `plays.ts`, through `tree.ts`);
  // never in the model's catalogue. COLUMNS names the steps of every
  // branch, SERIES the count, an optional part of it, and the share; the
  // WATCH line, which no model is told of, is the request the rows answer.
  tree: [
    `${ASK_VISUAL_LINE_PREFIX} tree ${ASK_VISUAL_FIELD_SEPARATOR} <caption>`,
    `${ASK_VISUAL_COLUMNS_PREFIX} <level> ${ASK_VISUAL_FIELD_SEPARATOR} <level>`,
    `${ASK_VISUAL_SERIES_PREFIX} <count label> ${ASK_VISUAL_FIELD_SEPARATOR} <part label> ${ASK_VISUAL_FIELD_SEPARATOR} <share label>`,
    `${ASK_VISUAL_WATCH_PREFIX} <request>`,
    `${ASK_VISUAL_ROW_PREFIX} <step> ${ASK_VISUAL_FIELD_SEPARATOR} <step> ${ASK_VISUAL_FIELD_SEPARATOR} ${ASK_CELL_REFERENCE_SYNTAX} ${ASK_VISUAL_FIELD_SEPARATOR} ${ASK_CELL_REFERENCE_SYNTAX} ${ASK_VISUAL_FIELD_SEPARATOR} ${ASK_CELL_REFERENCE_SYNTAX}`,
  ].join("\n"),
};

const VISUAL_LINE_PREFIXES = [
  ASK_VISUAL_LINE_PREFIX,
  ASK_VISUAL_SERIES_PREFIX,
  ASK_VISUAL_COLUMNS_PREFIX,
  ASK_VISUAL_ROW_PREFIX,
  ASK_VISUAL_PLOT_PREFIX,
  ASK_VISUAL_WATCH_PREFIX,
] as const;

// ── Formatting ───────────────────────────────────────────────────────────────

/** What a null, empty or non-finite cell renders as: an em dash, the app's "no value". */
export const ASK_NULL_CELL = "—";

const MONTHS = [
  "Jan",
  "Feb",
  "Mar",
  "Apr",
  "May",
  "Jun",
  "Jul",
  "Aug",
  "Sep",
  "Oct",
  "Nov",
  "Dec",
] as const;

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})(?:$|[T ])/;

/** `*_pct` is the app's percentage convention: a 0–100 number, never a fraction. */
function isPercentColumn(column: string): boolean {
  return /(?:^|_)(?:pct|percent|percentage)$/.test(column);
}

/** A year reads as `2026`, never `2,026`. */
function isYearColumn(column: string): boolean {
  return /(?:^|_)year$/.test(column);
}

/**
 * A number rounded to at most one decimal (half away from zero), a trailing
 * `.0` dropped, the integer part grouped in threes with commas. Written out
 * rather than `toLocaleString()` so the output cannot vary with the server's
 * locale.
 */
function formatNumber(value: number, group: boolean): string {
  if (!Number.isFinite(value)) return ASK_NULL_CELL;
  const tenths = Math.round(Math.abs(value) * 10);
  const whole = Math.floor(tenths / 10);
  const fraction = tenths % 10;
  const digits = group
    ? String(whole).replace(/\B(?=(\d{3})+(?!\d))/g, ",")
    : String(whole);
  const sign = value < 0 && tenths > 0 ? "-" : "";
  return `${sign}${digits}${fraction === 0 ? "" : `.${fraction}`}`;
}

/** The parts of a `YYYY-MM-DD` date, or a timestamp that starts with one; null otherwise. */
function parseDate(
  value: string,
): { year: string; month: number; day: number } | null {
  const match = ISO_DATE.exec(value);
  if (!match) return null;
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year: match[1], month, day };
}

/**
 * A `YYYY-MM-DD` date, or a timestamp that starts with one, as `Sep 14, 2026`.
 * Read from the characters as written — never through `Date`, so neither the
 * server's timezone nor its locale can move the day. Null when the string is
 * not a date.
 */
function formatDate(value: string): string | null {
  const date = parseDate(value);
  if (!date) return null;
  return `${MONTHS[date.month - 1]} ${date.day}, ${date.year}`;
}

/**
 * One result cell as the player reads it. The rules, each pinned by the table
 * in `tests/ask-answer-render.spec.ts`:
 *
 * - null, undefined, an empty string, an empty array, NaN → `ASK_NULL_CELL`
 * - a number in a `*_pct` / `*_percent` / `*_percentage` column → at most one
 *   decimal, then `%` (the value is already 0–100)
 * - a number in a `year` / `*_year` column → as is, no grouping
 * - any other number → at most one decimal, thousands grouped with commas
 * - a string starting `YYYY-MM-DD` → `Mon D, YYYY`
 * - any other string → itself, trimmed, line breaks turned to spaces
 * - a boolean → `yes` / `no`
 * - an array → its items formatted by these rules, joined with `, `
 *
 * Returns null for a value with no sensible reading (an object): the caller
 * fails the answer rather than print `[object Object]`.
 */
export function formatAskCell(column: string, value: unknown): string | null {
  if (value === null || value === undefined) return ASK_NULL_CELL;
  if (typeof value === "number") {
    if (isPercentColumn(column)) {
      const text = formatNumber(value, true);
      return text === ASK_NULL_CELL ? text : `${text}%`;
    }
    return formatNumber(value, !isYearColumn(column));
  }
  if (typeof value === "boolean") return value ? "yes" : "no";
  if (typeof value === "string") {
    const text = value.replace(/\s*[\r\n]+\s*/g, " ").trim();
    if (text === "") return ASK_NULL_CELL;
    return formatDate(text) ?? text;
  }
  if (Array.isArray(value)) {
    if (value.length === 0) return ASK_NULL_CELL;
    const items: string[] = [];
    for (const item of value) {
      const text = formatAskCell(column, item);
      if (text === null) return null;
      items.push(text);
    }
    return items.join(", ");
  }
  return null;
}

// ── The transform ────────────────────────────────────────────────────────────

/** One row of the query result, keyed by the column names the query chose. */
export type AskRow = Record<string, unknown>;

export type AskAnswerFailure =
  /** `{{…}}` that is not `rN.column`, or that never closes. */
  | { kind: "malformed_reference"; reference: string }
  /** `rN` beyond the rows the query returned. */
  | { kind: "missing_row"; reference: string }
  /** A column the query did not return. */
  | { kind: "missing_column"; reference: string }
  /** A cell holding an object, which has no reading. */
  | { kind: "unformattable_cell"; reference: string }
  /** The model wrote nothing. */
  | { kind: "empty_answer" };

/**
 * Why a visual block was left out. Unlike a failure, a drop ends nothing:
 * the rest of the answer renders without the block.
 *
 * - `unknown_kind` — the `CHART:` line names a kind outside the catalogue.
 * - `malformed` — a line is the wrong shape for the kind: a keyword it does
 *   not take, the wrong number of fields, an empty label or caption, a cell
 *   that is not exactly one reference, or a required line missing. Four
 *   slips are read as meant first (`blockFields()`, `LONE_TOKEN`, the
 *   `table` case of `parseBlock()`): a `=` after a `ROW:` label, a trailing
 *   separator, a `%` after a cell, and a table heading written for the
 *   label column.
 * - `bad_reference` — a reference in the block names a row or column the
 *   result does not have, or a `PLOT:` column is missing from a row.
 *
 * In a `table` or `bars` block a `malformed` or `bad_reference` ROW is left
 * out on its own (`droppedVisualRows`) and the block drops only when no row
 * is left: each row there is a separate reading. In `split` and `serve` the
 * rows are parts of one whole, so one bad row still drops the block.
 * - `bad_value` — a cell is the wrong type for its place: a bar outside
 *   0–100, a negative count, a value that is not a number, a form result
 *   that is not a boolean.
 * - `limit` — more rows, columns, parts, courts, points or results than the
 *   kind takes, or fewer than it needs.
 * - `second_block` — a block after the first (`MAX_ASK_VISUALS`).
 */
export type AskVisualDropReason =
  | "unknown_kind"
  | "malformed"
  | "bad_reference"
  | "bad_value"
  | "limit"
  | "second_block";

export interface AskDroppedVisual {
  reason: AskVisualDropReason;
  /** The kind the block claimed, when it was one of the six. */
  kind: AskVisualKind | null;
  /** A fixed description of what was wrong. Never holds model text. */
  detail: string;
}

/**
 * What the transform did, filled in as `events` is consumed and complete once
 * it is exhausted. `headline`, `figures`, `visual` and `text` are the answer
 * exactly as it was sent, for the route to save.
 */
export interface AskAnswerResult {
  headline: string;
  figures: Pick<AskFigureEvent, "label" | "value" | "column">[];
  /** The visual block, resolved; null when the answer had none or it was dropped. */
  visual: AskVisual | null;
  text: string;
  /** Every number the model typed instead of referencing, in order. All were dropped. */
  droppedDigits: string[];
  /**
   * Figure lines left out: a fourth and later, one with no label or no
   * value, or one that repeats a cell of the visual block under the same
   * label (the page would print the number twice).
   */
  droppedFigures: string[];
  /** Visual blocks left out, with why. */
  droppedVisuals: AskDroppedVisual[];
  /**
   * `ROW:` lines left out of a `table` or `bars` block that was still sent:
   * the wrong number of cells, a cell that is not exactly one reference, or
   * a reference the result does not have. A count only — never model text.
   */
  droppedVisualRows: number;
  /**
   * Body sentences left out because they cited one cell as both ends of a
   * range ("from 54.2% … to 54.2%") or recited one cell three times or more,
   * plus a headline that had such a range cut out of it, and a sentence,
   * headline span or caption that gave the scope's match total to more than
   * one row (`citesScopeTotalPerRow()`). A count only — never model text.
   */
  droppedSentences: number;
  /**
   * Figure and row labels replaced by the server's own name for the measure
   * their cells hold (`canonicalLabel()`). A count only.
   */
  renamedLabels: number;
  /**
   * Blocks the server drew differently from how the model asked: a `split`
   * whose parts were not one whole, redrawn as bars or a table, and a block
   * that dropped for its shape, replaced by one picked from the rows
   * (`reason: "shape"`). Kinds and a fixed reason only — never model text.
   */
  convertedVisuals: {
    /** Null when the model's block named no kind in the catalogue. */
    from: AskVisualKind | null;
    to: AskVisualKind;
    reason: string;
  }[];
  /**
   * True when the question asked for a chart (`options.chartAsked`) and the
   * answer carries a block: the `visual` event was sent with `lead`, and
   * the saved answer should say so, so a reopened answer lays out the same.
   */
  visualLead: boolean;
  /** Why the stream ended with an `error` event; null when it did not. */
  failure: AskAnswerFailure | null;
}

export interface AskAnswerRenderOptions {
  /**
   * The question asked for a chart (`chart-request.ts`): the block, when
   * there is one, leads the answer. Off when omitted.
   */
  chartAsked?: boolean;
}

export interface AskAnswerRender {
  events: AsyncIterable<AskAnswerEvent>;
  result: AskAnswerResult;
}

/** The sentence the `error` event carries when the answer cannot be shown. */
export const ASK_ANSWER_FAILED_MESSAGE =
  "That answer could not be completed. Ask the question again.";

/** An unclosed `{{` longer than this is not a reference still arriving. */
const MAX_REFERENCE_LENGTH = 120;

const REFERENCE_BODY = /^r([1-9]\d*)\.([A-Za-z_][A-Za-z0-9_]*)$/;

const COLUMN_NAME = /^[A-Za-z_][A-Za-z0-9_]*$/;

/** A typed number: digits, inner `.`/`,` groups, and a `%` directly after. */
const TYPED_NUMBER = String.raw`\d+(?:[.,]\d+)*%?`;

/**
 * A typed number, taking the space before it too when a space or closing
 * punctuation follows — so "won 55% of" becomes "won of", not "won  of".
 */
const TYPED_NUMBER_IN_TEXT = new RegExp(
  ` (${TYPED_NUMBER})(?=[\\s.,;:!?)])|(${TYPED_NUMBER})`,
  "g",
);

/**
 * The end of a chunk that cannot be judged until more arrives: a space and a
 * number that may still be growing ("5" → "5.5%"), and a lone `{` that may be
 * the first half of `{{`.
 */
const UNSETTLED_TAIL = /[ ]?(?:\d[\d.,]*%?)?\{?$/;

/**
 * A resolved reference, as the substitution stage hands it to the line stage.
 * The line stage prints `text` in prose, a headline or a figure, and reads
 * `raw` in a visual block, where the component needs the number itself.
 */
type Token =
  | {
      ok: true;
      reference: string;
      /** The result row the cell is in, 0-based. */
      row: number;
      column: string;
      raw: unknown;
      text: string;
    }
  | { ok: false; reference: string; failure: AskAnswerFailure };

/**
 * A token's place in the substituted text: two control characters around
 * its index. Chosen because no model writes them; any that arrive in the
 * literal text are stripped, so a token can never be forged.
 */
const TOKEN_OPEN = "\u0001";
const TOKEN_CLOSE = "\u0002";
const TOKEN = /\u0001(\d+)\u0002/g;
const TOKEN_CHARS = /[\u0001\u0002]/g;

/**
 * A result column that holds a person's name: `player_name`,
 * `opponent_name`, `paired_m1_player_name`, and the paired answers'
 * `paired_subject_name` / `paired_other_name` / `paired_absent_name`.
 */
const PLAYER_NAME_COLUMN =
  /(?:^|_)(?:player|opponent|subject|other|absent)_name$/;

function dropTypedNumbers(literal: string, result: AskAnswerResult): string {
  return literal
    .replace(TOKEN_CHARS, "")
    .replace(
      TYPED_NUMBER_IN_TEXT,
      (_match, spaced: string | undefined, bare: string | undefined) => {
        result.droppedDigits.push(spaced ?? bare ?? "");
        return "";
      },
    );
}

function resolveReference(body: string, rows: readonly AskRow[]): Token {
  const reference = `${ASK_CELL_REFERENCE_OPEN}${body}${ASK_CELL_REFERENCE_CLOSE}`;
  const parsed = REFERENCE_BODY.exec(body.trim());
  if (!parsed) {
    return {
      ok: false,
      reference,
      failure: { kind: "malformed_reference", reference },
    };
  }

  const index = Number(parsed[1]) - 1;
  const row = rows[index];
  if (row === undefined || row === null) {
    return {
      ok: false,
      reference,
      failure: { kind: "missing_row", reference },
    };
  }
  const column = parsed[2];
  // Own properties only: `{{r1.constructor}}` is not a column.
  if (!Object.prototype.hasOwnProperty.call(row, column)) {
    return {
      ok: false,
      reference,
      failure: { kind: "missing_column", reference },
    };
  }
  const raw = row[column];
  const text = formatAskCell(column, raw);
  if (text === null) {
    return {
      ok: false,
      reference,
      failure: { kind: "unformattable_cell", reference },
    };
  }
  return { ok: true, reference, row: index, column, raw, text };
}

/**
 * Turn as much of `pending` as can be judged into line-stage text: typed
 * numbers dropped, each reference resolved into a token and written as its
 * marker. `rest` is what must wait for the next chunk. A reference that
 * cannot be resolved becomes a failed token — whether that fails the answer
 * or only drops a block is the line stage's call, since only it knows where
 * the reference sits.
 */
function substitute(
  pending: string,
  rows: readonly AskRow[],
  result: AskAnswerResult,
  tokens: Token[],
  final: boolean,
): { out: string; rest: string } {
  let out = "";
  let rest = pending;

  const mark = (token: Token): string => {
    tokens.push(token);
    return `${TOKEN_OPEN}${tokens.length - 1}${TOKEN_CLOSE}`;
  };

  for (;;) {
    const open = rest.indexOf(ASK_CELL_REFERENCE_OPEN);
    if (open === -1) {
      const held = final ? "" : (UNSETTLED_TAIL.exec(rest)?.[0] ?? "");
      out += dropTypedNumbers(rest.slice(0, rest.length - held.length), result);
      return { out, rest: held };
    }

    out += dropTypedNumbers(rest.slice(0, open), result);
    const bodyStart = open + ASK_CELL_REFERENCE_OPEN.length;
    const close = rest.indexOf(ASK_CELL_REFERENCE_CLOSE, bodyStart);
    if (close === -1) {
      const unclosed = rest.slice(open);
      if (final || unclosed.length > MAX_REFERENCE_LENGTH) {
        const reference = unclosed.slice(0, MAX_REFERENCE_LENGTH);
        out += mark({
          ok: false,
          reference,
          failure: { kind: "malformed_reference", reference },
        });
        return { out, rest: "" };
      }
      return { out, rest: unclosed };
    }

    out += mark(resolveReference(rest.slice(bodyStart, close), rows));
    rest = rest.slice(close + ASK_CELL_REFERENCE_CLOSE.length);
  }
}

/**
 * Line-stage text as the player reads it: every token replaced by its
 * formatted value. Stops at the first failed token and names its failure.
 */
function expand(
  text: string,
  tokens: readonly Token[],
): { text: string; failure: AskAnswerFailure | null } {
  let failure: AskAnswerFailure | null = null;
  const expanded = text.replace(TOKEN, (_match, index: string) => {
    if (failure) return "";
    const token = tokens[Number(index)];
    if (!token) return "";
    if (!token.ok) {
      failure = token.failure;
      return "";
    }
    return token.text;
  });
  return { text: expanded, failure };
}

// ── The visual block ─────────────────────────────────────────────────────────

type BlockOutcome =
  | {
      ok: true;
      visual: AskVisual;
      droppedRows: number;
      /** Set when the block drawn is not the kind the model asked for (`convertSplit()`). */
      converted?: AskAnswerResult["convertedVisuals"][number];
    }
  | { ok: false; drop: AskDroppedVisual };

/** The lone token a block cell must be, or why it is not one. */
type CellRead =
  | { ok: true; token: Extract<Token, { ok: true }> }
  | { ok: false; reason: "malformed" | "bad_reference" };

/**
 * A cell: one token, trimmed, with a `%` after it tolerated — a `_pct` cell
 * already prints with one, and a model that adds another has still named
 * exactly one cell. Anything else beside the token is not a cell.
 */
const LONE_TOKEN = /^\u0001(\d+)\u0002%?$/;

/**
 * A block line's fields after its keyword, split on the separator and
 * trimmed. Two slips a small model makes are read as what it meant, since
 * neither can name a different cell: a `=` after a `ROW:` label, as a figure
 * line uses (`ROW: Saved = {{r1.a}} | {{r1.b}}`), splits the label from the
 * first cell; and a separator with nothing after it (`ROW: A | {{r1.a}} |`)
 * is dropped. A `=` is read this way only when the label would otherwise hold
 * a cell, so a label that merely contains one is left alone.
 */
function blockFields(
  body: string,
  keyword: string,
  kind: AskVisualKind,
): string[] {
  const fields = body.split(ASK_VISUAL_FIELD_SEPARATOR).map((f) => f.trim());
  // A table row keeps a trailing empty field: it is an empty cell, read as
  // `ASK_NULL_CELL` below, where every other kind needs a number there.
  if (
    kind !== "table" &&
    fields.length > 1 &&
    fields[fields.length - 1] === ""
  ) {
    fields.pop();
  }
  if (keyword === ASK_VISUAL_ROW_PREFIX && fields.length > 0) {
    const cut = fields[0].indexOf("=");
    if (cut !== -1 && LONE_TOKEN.test(fields[0].slice(cut + 1).trim())) {
      fields.splice(
        0,
        1,
        fields[0].slice(0, cut).trim(),
        fields[0].slice(cut + 1).trim(),
      );
    }
  }
  return fields;
}

function readCell(field: string, tokens: readonly Token[]): CellRead {
  const match = LONE_TOKEN.exec(field.trim());
  const token = match ? tokens[Number(match[1])] : undefined;
  if (!token) return { ok: false, reason: "malformed" };
  if (!token.ok) return { ok: false, reason: "bad_reference" };
  return { ok: true, token };
}

/** `Sep 14`, or `Sep 14, 2026` when the series spans more than one year. */
function trendLabel(column: string, value: unknown, withYear: boolean) {
  if (typeof value === "string") {
    const date = parseDate(value.trim());
    if (date) {
      const short = `${MONTHS[date.month - 1]} ${date.day}`;
      return withYear ? `${short}, ${date.year}` : short;
    }
  }
  return formatAskCell(column, value);
}

/**
 * The block's lines, validated and resolved into an {@link AskVisual}, or the
 * reason it was dropped. Every number comes from a token; every label and
 * the caption are expanded text.
 */
function parseBlock(
  lines: readonly string[],
  tokens: readonly Token[],
  rows: readonly AskRow[],
): BlockOutcome {
  const drop = (
    reason: AskVisualDropReason,
    kind: AskVisualKind | null,
    detail: string,
  ): BlockOutcome => ({ ok: false, drop: { reason, kind, detail } });

  const [header, ...body] = lines;
  const kind = kindOf(header);
  if (!kind) return drop("unknown_kind", null, "kind is not in the catalogue");

  const headerBody = header.slice(ASK_VISUAL_LINE_PREFIX.length);
  const cut = headerBody.indexOf(ASK_VISUAL_FIELD_SEPARATOR);
  const captionRead = expand(
    cut === -1 ? "" : headerBody.slice(cut + ASK_VISUAL_FIELD_SEPARATOR.length),
    tokens,
  );
  if (captionRead.failure) {
    return drop("bad_reference", kind, "a reference in the caption");
  }
  const caption = captionRead.text.trim();
  if (caption === "") return drop("malformed", kind, "no caption");

  // The lines after the header, by keyword, in order. A keyword the kind
  // does not take is a malformed block.
  const series: string[][] = [];
  const columns: string[][] = [];
  const rowLines: string[][] = [];
  const plots: string[][] = [];
  const watches: string[][] = [];
  const taken: Record<AskVisualKind, readonly string[]> = {
    bars: [ASK_VISUAL_SERIES_PREFIX, ASK_VISUAL_ROW_PREFIX],
    table: [ASK_VISUAL_COLUMNS_PREFIX, ASK_VISUAL_ROW_PREFIX],
    trend: [ASK_VISUAL_PLOT_PREFIX],
    split: [ASK_VISUAL_ROW_PREFIX],
    serve: [ASK_VISUAL_ROW_PREFIX],
    form: [ASK_VISUAL_PLOT_PREFIX],
    momentum: [ASK_VISUAL_PLOT_PREFIX],
    tree: [
      ASK_VISUAL_COLUMNS_PREFIX,
      ASK_VISUAL_SERIES_PREFIX,
      ASK_VISUAL_WATCH_PREFIX,
      ASK_VISUAL_ROW_PREFIX,
    ],
  };
  for (const line of body) {
    const keyword = VISUAL_LINE_PREFIXES.find((prefix) =>
      line.startsWith(prefix),
    );
    if (!keyword || !taken[kind].includes(keyword)) {
      return drop("malformed", kind, "a line this kind does not take");
    }
    const fields = blockFields(line.slice(keyword.length), keyword, kind);
    if (keyword === ASK_VISUAL_SERIES_PREFIX) series.push(fields);
    else if (keyword === ASK_VISUAL_COLUMNS_PREFIX) columns.push(fields);
    else if (keyword === ASK_VISUAL_ROW_PREFIX) rowLines.push(fields);
    else if (keyword === ASK_VISUAL_WATCH_PREFIX) watches.push(fields);
    else plots.push(fields);
  }

  /**
   * The player a label is, when its field is nothing but one name cell
   * (`{{r1.player_name}}`, `{{r2.opponent_name}}`), else null.
   */
  const nameIn = (field: string): string | null => {
    const whole = /^\s*\u0001(\d+)\u0002\s*$/.exec(field);
    const token = whole ? tokens[Number(whole[1])] : undefined;
    if (!token?.ok || !PLAYER_NAME_COLUMN.test(token.column)) return null;
    return token.text.trim() || null;
  };
  /**
   * Labels with every player named by surname alone, as the match report's
   * cards name them (`surnameList`): a head-to-head's columns, a team
   * table's rows. `names` runs beside `labels`, null where a label is not a
   * name. The prose keeps the full names.
   */
  const bySurname = (
    labelled: readonly string[],
    names: readonly (string | null)[],
  ): string[] => {
    const named = names.flatMap((name) => (name === null ? [] : [name]));
    if (named.length === 0) return [...labelled];
    const short = surnameList(named);
    let next = 0;
    return labelled.map((label, index) =>
      names[index] === null ? label : short[next++],
    );
  };

  /** Labels for a list of fields, or which drop they earn. */
  const labels = (
    fields: readonly string[],
  ):
    | { ok: true; labels: string[] }
    | { ok: false; reason: AskVisualDropReason } => {
    const out: string[] = [];
    for (const field of fields) {
      const read = expand(field, tokens);
      if (read.failure) return { ok: false, reason: "bad_reference" };
      const text = read.text.trim();
      if (text === "") return { ok: false, reason: "malformed" };
      out.push(text);
    }
    return { ok: true, labels: out };
  };

  const number = (
    field: string,
    check: (n: number) => boolean,
  ):
    | { ok: true; number: AskVisualNumber; token: Extract<Token, { ok: true }> }
    | { ok: false; reason: AskVisualDropReason } => {
    const cell = readCell(field, tokens);
    if (!cell.ok) return cell;
    const { raw, text } = cell.token;
    if (typeof raw !== "number" || !Number.isFinite(raw) || !check(raw)) {
      return { ok: false, reason: "bad_value" };
    }
    return { ok: true, number: { value: raw, text }, token: cell.token };
  };

  /**
   * The rows a `table` or `bars` block leaves out. Only a `malformed` or
   * `bad_reference` row is skipped: a `bad_value` (a count where a share
   * belongs) says the block itself was built on the wrong columns, and still
   * drops it. When every row was skipped the block drops for the first
   * row's reason, as it did before rows could be skipped.
   */
  const rowSkips = (blockKind: AskVisualKind) => {
    const skips: { reason: AskVisualDropReason; detail: string }[] = [];
    const add = (reason: AskVisualDropReason, detail: string) => {
      skips.push({ reason, detail });
    };
    return {
      add,
      /** Skips the row and answers true, or answers false: the block drops. */
      take: (reason: AskVisualDropReason, detail: string) => {
        if (reason !== "malformed" && reason !== "bad_reference") return false;
        add(reason, detail);
        return true;
      },
      count: () => skips.length,
      block: (): BlockOutcome =>
        drop(
          skips[0]?.reason ?? "malformed",
          blockKind,
          skips[0]?.detail ?? "no ROW line",
        ),
    };
  };

  const isPercent = (n: number) => n >= 0 && n <= 100;
  const isCount = (n: number) => n >= 0;

  switch (kind) {
    case "bars": {
      if (series.length !== 1) {
        return drop("malformed", kind, "exactly one SERIES line is needed");
      }
      if (series[0].length !== 2) {
        return drop("malformed", kind, "SERIES needs two labels");
      }
      const seriesLabels = labels(series[0]);
      if (!seriesLabels.ok)
        return drop(seriesLabels.reason, kind, "a series label");
      if (rowLines.length < 1 || rowLines.length > MAX_ASK_BARS_ROWS) {
        return drop("limit", kind, `rows must be 1 to ${MAX_ASK_BARS_ROWS}`);
      }
      const [subjectLabel, baselineLabel] = bySurname(
        seriesLabels.labels,
        series[0].map(nameIn),
      );
      const out: AskVisual = {
        kind,
        caption,
        subjectLabel,
        baselineLabel,
        rows: [],
      };
      const skipped = rowSkips(kind);
      for (const fields of rowLines) {
        if (fields.length !== 3) {
          skipped.add("malformed", "a ROW needs a label and two cells");
          continue;
        }
        const rowLabel = labels([fields[0]]);
        if (!rowLabel.ok) {
          if (!skipped.take(rowLabel.reason, "a row label")) {
            return drop(rowLabel.reason, kind, "a row label");
          }
          continue;
        }
        const subject = number(fields[1], isPercent);
        if (!subject.ok) {
          if (!skipped.take(subject.reason, "a subject cell")) {
            return drop(subject.reason, kind, "a subject cell");
          }
          continue;
        }
        const baseline = number(fields[2], isPercent);
        if (!baseline.ok) {
          if (!skipped.take(baseline.reason, "a baseline cell")) {
            return drop(baseline.reason, kind, "a baseline cell");
          }
          continue;
        }
        out.rows.push({
          label: rowLabel.labels[0],
          subject: subject.number,
          baseline: baseline.number,
        });
      }
      if (out.rows.length === 0) return skipped.block();
      return { ok: true, visual: out, droppedRows: skipped.count() };
    }

    case "table": {
      if (columns.length !== 1) {
        return drop("malformed", kind, "exactly one COLUMNS line is needed");
      }
      // A heading written for the label column ("Set | Points played |
      // Points won", "Metric | Value") leaves every row one cell short. When
      // every row is short by exactly that one, the first heading is the
      // label column's — the wire format has none — and is dropped so the
      // rows line up. When only some rows are short, the headings stand and
      // those rows are left out below.
      if (
        columns[0].length >= 2 &&
        rowLines.length > 0 &&
        rowLines.every((fields) => fields.length === columns[0].length)
      ) {
        columns[0] = columns[0].slice(1);
      }
      if (
        columns[0].length < MIN_ASK_TABLE_COLUMNS ||
        columns[0].length > MAX_ASK_TABLE_COLUMNS
      ) {
        return drop(
          "limit",
          kind,
          `columns must be ${MIN_ASK_TABLE_COLUMNS} to ${MAX_ASK_TABLE_COLUMNS}`,
        );
      }
      const headings = labels(columns[0]);
      if (!headings.ok) return drop(headings.reason, kind, "a column heading");
      if (rowLines.length < 1 || rowLines.length > MAX_ASK_TABLE_ROWS) {
        return drop("limit", kind, `rows must be 1 to ${MAX_ASK_TABLE_ROWS}`);
      }
      const out: AskVisual = {
        kind,
        caption,
        columns: bySurname(headings.labels, columns[0].map(nameIn)),
        rows: [],
      };
      // The player each drawn row is, when its label is a name cell.
      const rowNames: (string | null)[] = [];
      const skipped = rowSkips(kind);
      // Per drawn row: the one result row its cells come from (null when
      // several), and the column each of its cells cites.
      const sources: (number | null)[] = [];
      const citedColumns: (string | null)[][] = [];
      for (const fields of rowLines) {
        // A trailing separator after a full row is dropped; one standing
        // for a cell the model left empty (`ROW: Faced | {{r1.a}} | `) stays,
        // and that cell reads as `ASK_NULL_CELL`.
        if (
          fields.length === headings.labels.length + 2 &&
          fields[fields.length - 1] === ""
        ) {
          fields.pop();
        }
        if (fields.length !== headings.labels.length + 1) {
          skipped.add(
            "malformed",
            "a ROW needs a label and one cell per column",
          );
          continue;
        }
        const rowLabel = labels([fields[0]]);
        if (!rowLabel.ok) {
          if (!skipped.take(rowLabel.reason, "a row label")) {
            return drop(rowLabel.reason, kind, "a row label");
          }
          continue;
        }
        const cells: string[] = [];
        const cellColumns: (string | null)[] = [];
        const citedRows = new Set<number>();
        let bad: "malformed" | "bad_reference" | null = null;
        for (const field of fields.slice(1)) {
          if (field === "") {
            cells.push(ASK_NULL_CELL);
            cellColumns.push(null);
            continue;
          }
          const cell = readCell(field, tokens);
          if (!cell.ok) {
            bad = cell.reason;
            break;
          }
          cells.push(cell.token.text);
          cellColumns.push(cell.token.column);
          citedRows.add(cell.token.row);
        }
        if (bad) {
          skipped.add(bad, "a table cell");
          continue;
        }
        // A row whose cells all come from one result row that is a match
        // (`match_id`) is that match: the row then opens its Video tab.
        const matchId =
          citedRows.size === 1 ? matchIdOf(rows[[...citedRows][0]]) : null;
        out.rows.push({
          label: rowLabel.labels[0],
          cells,
          ...(matchId ? { matchId } : {}),
        });
        sources.push(citedRows.size === 1 ? [...citedRows][0] : null);
        citedColumns.push(cellColumns);
        rowNames.push(nameIn(fields[0]));
      }
      if (out.rows.length === 0) return skipped.block();
      const labelled = distinctRowLabels(
        bySurname(
          out.rows.map((row) => row.label),
          rowNames,
        ),
        sources,
        rows,
      );
      out.rows.forEach((row, index) => {
        row.label = labelled[index];
      });
      out.columns = distinctHeadings(out.columns, citedColumns);
      return { ok: true, visual: out, droppedRows: skipped.count() };
    }

    case "trend": {
      if (plots.length !== 1) {
        return drop("malformed", kind, "exactly one PLOT line is needed");
      }
      // PLOT: <date column> | <value column>, then optionally a baseline
      // column — the same measure over all matches, or a per-match average,
      // drawn as a dashed second line — and a label for it. Without the
      // label the baseline is named by what its column says (all matches,
      // average, team), else by the column's own words.
      const [x, y, namedBaseline, baselineName] = plots[0];
      if (
        plots[0].length < 2 ||
        plots[0].length > 4 ||
        !COLUMN_NAME.test(x) ||
        !COLUMN_NAME.test(y) ||
        (namedBaseline !== undefined && !COLUMN_NAME.test(namedBaseline))
      ) {
        return drop(
          "malformed",
          kind,
          "PLOT needs a date column and a value column",
        );
      }
      // Two measures asked for over time ("first serve and first serve
      // won, charted") come back as two percentage columns: a block that
      // named one of them draws the other as the second line too.
      const baselineColumn = namedBaseline ?? trendCompanion(rows, x, y);
      // A second line that is another measure, not the same one over all
      // matches, names the first line too: "Each match" says nothing then.
      const seriesLabel =
        baselineColumn !== undefined && !sameMeasure(y, baselineColumn)
          ? columnLabel(y)
          : null;
      let baselineLabel: string | null = null;
      if (baselineColumn !== undefined) {
        if (baselineName !== undefined) {
          const named = labels([baselineName]);
          if (!named.ok) return drop(named.reason, kind, "a baseline label");
          baselineLabel = named.labels[0];
        } else {
          const measure = askMeasure(baselineColumn);
          baselineLabel =
            measure && measure.qualifier !== ""
              ? capitalise(measure.qualifier)
              : columnLabel(baselineColumn);
        }
      }
      const raw: {
        x: unknown;
        y: number;
        text: string;
        baseline: AskVisualNumber | null;
        matchId: string | undefined;
      }[] = [];
      for (const row of rows) {
        if (
          !Object.prototype.hasOwnProperty.call(row, x) ||
          !Object.prototype.hasOwnProperty.call(row, y) ||
          (baselineColumn !== undefined &&
            !Object.prototype.hasOwnProperty.call(row, baselineColumn))
        ) {
          return drop(
            "bad_reference",
            kind,
            "a PLOT column the result does not have",
          );
        }
        const value = row[y];
        if (value === null || value === undefined) continue;
        if (typeof value !== "number" || !Number.isFinite(value)) {
          return drop("bad_value", kind, "a value that is not a number");
        }
        const text = formatAskCell(y, value);
        if (text === null)
          return drop("bad_value", kind, "a value with no reading");
        let baseline: AskVisualNumber | null = null;
        if (baselineColumn !== undefined) {
          const other = row[baselineColumn];
          if (other !== null && other !== undefined) {
            if (typeof other !== "number" || !Number.isFinite(other)) {
              return drop("bad_value", kind, "a baseline that is not a number");
            }
            const otherText = formatAskCell(baselineColumn, other);
            if (otherText === null) {
              return drop("bad_value", kind, "a baseline with no reading");
            }
            baseline = { value: other, text: otherText };
          }
        }
        // A point is a match when the row says which: the block then links
        // it to the match's page. The column is the views' own name.
        const matchId = row.match_id;
        raw.push({
          x: row[x],
          y: value,
          text,
          baseline,
          matchId:
            typeof matchId === "string" && matchId.trim() !== ""
              ? matchId
              : undefined,
        });
      }
      if (
        raw.length < MIN_ASK_TREND_POINTS ||
        raw.length > MAX_ASK_TREND_POINTS
      ) {
        return drop(
          "limit",
          kind,
          `points must be ${MIN_ASK_TREND_POINTS} to ${MAX_ASK_TREND_POINTS}`,
        );
      }
      const years = new Set(
        raw.map((point) =>
          typeof point.x === "string"
            ? parseDate(point.x.trim())?.year
            : undefined,
        ),
      );
      const withYear = years.size > 1;
      const points: AskTrendVisual["points"] = [];
      for (const point of raw) {
        const pointLabel = trendLabel(x, point.x, withYear);
        if (pointLabel === null) {
          return drop("bad_value", kind, "a date cell with no reading");
        }
        points.push({
          label: pointLabel,
          value: { value: point.y, text: point.text },
          ...(point.matchId !== undefined ? { matchId: point.matchId } : {}),
        });
      }
      // The second series is drawn only when every drawn point has it: a
      // baseline missing from a row is left out, never a gap in a line.
      const baseline =
        baselineLabel !== null && raw.every((point) => point.baseline !== null)
          ? {
              label: baselineLabel,
              values: raw.map((point) => point.baseline as AskVisualNumber),
            }
          : null;
      return {
        ok: true,
        visual: {
          kind,
          caption,
          ...(baseline && seriesLabel !== null ? { label: seriesLabel } : {}),
          points,
          ...(baseline ? { baseline } : {}),
        },
        droppedRows: 0,
      };
    }

    case "split": {
      if (
        rowLines.length < MIN_ASK_SPLIT_PARTS ||
        rowLines.length > MAX_ASK_SPLIT_PARTS
      ) {
        return drop(
          "limit",
          kind,
          `parts must be ${MIN_ASK_SPLIT_PARTS} to ${MAX_ASK_SPLIT_PARTS}`,
        );
      }
      const parts: SplitPart[] = [];
      for (const fields of rowLines) {
        if (fields.length !== 2) {
          return drop("malformed", kind, "a ROW needs a label and one cell");
        }
        const rowLabel = labels([fields[0]]);
        if (!rowLabel.ok) return drop(rowLabel.reason, kind, "a part label");
        const count = number(fields[1], isCount);
        if (!count.ok) return drop(count.reason, kind, "a count cell");
        parts.push({
          label: rowLabel.labels[0],
          count: count.number,
          token: count.token,
        });
      }
      // The parts must be one whole (`convertSplit()`): shares that do not
      // sum to a hundred, and counts that nest or miss their total, are a
      // table of the parts; a share beside a count is no block at all.
      const verdict = convertSplit(caption, parts, rows);
      if (verdict.kind === "unlike") {
        return drop("bad_value", kind, "a share beside a count");
      }
      if (verdict.kind === "converted") {
        return {
          ok: true,
          visual: verdict.visual,
          droppedRows: 0,
          converted: {
            from: kind,
            to: verdict.visual.kind,
            reason: verdict.reason,
          },
        };
      }
      return {
        ok: true,
        visual: {
          kind,
          caption,
          parts: parts.map(({ label, count }) => ({ label, count })),
        },
        droppedRows: 0,
      };
    }

    case "serve": {
      if (
        rowLines.length < MIN_ASK_SERVE_COURTS ||
        rowLines.length > MAX_ASK_SERVE_COURTS
      ) {
        return drop(
          "limit",
          kind,
          `courts must be ${MIN_ASK_SERVE_COURTS} to ${MAX_ASK_SERVE_COURTS}`,
        );
      }
      const out: AskServeVisual = { kind, caption, courts: [] };
      const cited: string[] = [];
      for (const fields of rowLines) {
        if (fields.length !== 4) {
          return drop(
            "malformed",
            kind,
            "a ROW needs a label and three cells: T, body, wide",
          );
        }
        const rowLabel = labels([fields[0]]);
        if (!rowLabel.ok) return drop(rowLabel.reason, kind, "a court label");
        const t = number(fields[1], isCount);
        if (!t.ok) return drop(t.reason, kind, "the T cell");
        const bodyCount = number(fields[2], isCount);
        if (!bodyCount.ok) return drop(bodyCount.reason, kind, "the body cell");
        const wide = number(fields[3], isCount);
        if (!wide.ok) return drop(wide.reason, kind, "the wide cell");
        const courtLabel = rowLabel.labels[0];
        cited.push(t.token.column, bodyCount.token.column, wide.token.column);
        out.courts.push({
          label: courtLabel,
          t: t.number,
          body: bodyCount.number,
          wide: wide.number,
        });
      }
      // Whose serves, when every cell says: the court's zones can then open
      // the Video tab on that side's serves there.
      const server = serveSide(cited);
      if (server) out.server = server;
      return { ok: true, visual: out, droppedRows: 0 };
    }

    case "form": {
      if (plots.length !== 1) {
        return drop("malformed", kind, "exactly one PLOT line is needed");
      }
      const [column] = plots[0];
      if (plots[0].length !== 1 || !COLUMN_NAME.test(column)) {
        return drop("malformed", kind, "PLOT needs one column");
      }
      const results: boolean[] = [];
      const ticks: AskFormTick[] = [];
      for (const row of rows) {
        if (!Object.prototype.hasOwnProperty.call(row, column)) {
          return drop(
            "bad_reference",
            kind,
            "a PLOT column the result does not have",
          );
        }
        const value = row[column];
        if (value === null || value === undefined) continue;
        if (typeof value !== "boolean") {
          return drop("bad_value", kind, "a result that is not true or false");
        }
        results.push(value);
        ticks.push(formTick(row));
      }
      if (
        results.length < MIN_ASK_FORM_RESULTS ||
        results.length > MAX_ASK_FORM_RESULTS
      ) {
        return drop(
          "limit",
          kind,
          `results must be ${MIN_ASK_FORM_RESULTS} to ${MAX_ASK_FORM_RESULTS}`,
        );
      }
      // Each tick carries what its row said of the match — opponent, score,
      // date, the match to open — when any row said anything.
      const named = ticks.some((tick) => Object.keys(tick).length > 0);
      return {
        ok: true,
        visual: { kind, caption, results, ...(named ? { ticks } : {}) },
        droppedRows: 0,
      };
    }

    case "momentum": {
      if (plots.length !== 1) {
        return drop("malformed", kind, "exactly one PLOT line is needed");
      }
      // PLOT: <point> | <won>, then optionally <set>, <break point>, <set
      // point> and <match point> columns, by position. A row whose winner
      // is unknown is skipped; a flag that is null is simply not set.
      const named = plots[0];
      if (
        named.length < 2 ||
        named.length > 6 ||
        named.some((column) => !COLUMN_NAME.test(column))
      ) {
        return drop(
          "malformed",
          kind,
          "PLOT needs a point column and a won column",
        );
      }
      const [
        pointColumn,
        wonColumn,
        setColumn,
        breakColumn,
        setPointColumn,
        matchPointColumn,
      ] = named;
      for (const row of rows) {
        if (
          named.some(
            (column) => !Object.prototype.hasOwnProperty.call(row, column),
          )
        ) {
          return drop(
            "bad_reference",
            kind,
            "a PLOT column the result does not have",
          );
        }
      }
      const flag = (
        row: AskRow,
        column: string | undefined,
      ): boolean | null => {
        if (column === undefined) return false;
        const value = row[column];
        if (value === null || value === undefined) return false;
        return typeof value === "boolean" ? value : null;
      };
      const raw: {
        point: number;
        won: boolean;
        set: number | undefined;
        mark: AskMomentumVisual["points"][number]["mark"];
        matchId: string | null;
      }[] = [];
      for (const row of rows) {
        const point = row[pointColumn];
        if (typeof point !== "number" || !Number.isFinite(point)) {
          return drop("bad_value", kind, "a point number that is not a number");
        }
        const won = row[wonColumn];
        if (won === null || won === undefined) continue;
        if (typeof won !== "boolean") {
          return drop(
            "bad_value",
            kind,
            "a won cell that is not true or false",
          );
        }
        let set: number | undefined;
        if (setColumn !== undefined) {
          const value = row[setColumn];
          if (value !== null && value !== undefined) {
            if (
              typeof value !== "number" ||
              !Number.isInteger(value) ||
              value < 1
            ) {
              return drop(
                "bad_value",
                kind,
                "a set that is not a whole number",
              );
            }
            set = value;
          }
        }
        const isBreak = flag(row, breakColumn);
        const isSetPoint = flag(row, setPointColumn);
        const isMatchPoint = flag(row, matchPointColumn);
        if (isBreak === null || isSetPoint === null || isMatchPoint === null) {
          return drop(
            "bad_value",
            kind,
            "a pressure flag that is not true or false",
          );
        }
        const matchId = row.match_id;
        raw.push({
          point,
          won,
          set,
          mark: isMatchPoint
            ? "match"
            : isSetPoint
              ? "set"
              : isBreak
                ? "break"
                : undefined,
          matchId:
            typeof matchId === "string" && matchId.trim() !== ""
              ? matchId
              : null,
        });
      }
      if (
        raw.length < MIN_ASK_MOMENTUM_POINTS ||
        raw.length > MAX_ASK_MOMENTUM_POINTS
      ) {
        return drop(
          "limit",
          kind,
          `points must be ${MIN_ASK_MOMENTUM_POINTS} to ${MAX_ASK_MOMENTUM_POINTS}`,
        );
      }
      // Play order, whatever order the query returned.
      raw.sort((a, b) => a.point - b.point);
      // The marks link to the match's Video tab only when every point is
      // that one match's.
      const matchId =
        raw[0].matchId !== null &&
        raw.every((point) => point.matchId === raw[0].matchId)
          ? raw[0].matchId
          : null;
      const visual: AskMomentumVisual = {
        kind,
        caption,
        ...(matchId ? { matchId } : {}),
        points: raw.map((point) => ({
          won: point.won,
          ...(point.set !== undefined ? { set: point.set } : {}),
          ...(point.mark ? { mark: point.mark } : {}),
        })),
      };
      return { ok: true, visual, droppedRows: 0 };
    }

    case "tree": {
      // COLUMNS names the levels, SERIES the count, an optional part and the
      // share, WATCH (at most one) the request the rows answer, and each ROW
      // is one branch: a step per level, then its cells. A row of the wrong
      // shape is left out on its own, as a table's is.
      if (columns.length !== 1) {
        return drop("malformed", kind, "exactly one COLUMNS line is needed");
      }
      if (
        columns[0].length < MIN_ASK_TREE_LEVELS ||
        columns[0].length > MAX_ASK_TREE_LEVELS
      ) {
        return drop(
          "limit",
          kind,
          `levels must be ${MIN_ASK_TREE_LEVELS} to ${MAX_ASK_TREE_LEVELS}`,
        );
      }
      const levels = labels(columns[0]);
      if (!levels.ok) return drop(levels.reason, kind, "a level heading");
      if (series.length !== 1 || series[0].length < 2 || series[0].length > 3) {
        return drop(
          "malformed",
          kind,
          "SERIES needs a count label, an optional part label and a share label",
        );
      }
      const names = labels(series[0]);
      if (!names.ok) return drop(names.reason, kind, "a series label");
      const withPart = names.labels.length === 3;
      if (watches.length > 1) {
        return drop("malformed", kind, "at most one WATCH line");
      }
      const watch: AskTreeWatch | null =
        watches.length === 1 ? parseTreeWatch(watches[0]) : null;
      if (watches.length === 1 && watch === null) {
        return drop("malformed", kind, "a WATCH line the server does not know");
      }
      if (
        rowLines.length < MIN_ASK_TREE_BRANCHES ||
        rowLines.length > MAX_ASK_TREE_BRANCHES
      ) {
        return drop(
          "limit",
          kind,
          `branches must be ${MIN_ASK_TREE_BRANCHES} to ${MAX_ASK_TREE_BRANCHES}`,
        );
      }
      const depth = levels.labels.length;
      const width = depth + (withPart ? 3 : 2);
      const out: AskTreeVisual = {
        kind,
        caption,
        levels: levels.labels,
        countLabel: names.labels[0],
        ...(withPart ? { partLabel: names.labels[1] } : {}),
        shareLabel: names.labels[withPart ? 2 : 1],
        branches: [],
      };
      const skipped = rowSkips(kind);
      for (const fields of rowLines) {
        if (fields.length !== width) {
          skipped.add(
            "malformed",
            "a ROW needs a step per level, then its cells",
          );
          continue;
        }
        const steps = labels(fields.slice(0, depth));
        if (!steps.ok) {
          if (!skipped.take(steps.reason, "a step label")) {
            return drop(steps.reason, kind, "a step label");
          }
          continue;
        }
        const count = number(fields[depth], isCount);
        if (!count.ok) {
          if (!skipped.take(count.reason, "a count cell")) {
            return drop(count.reason, kind, "a count cell");
          }
          continue;
        }
        let part: AskVisualNumber | undefined;
        if (withPart) {
          const read = number(fields[depth + 1], isCount);
          if (!read.ok) {
            if (!skipped.take(read.reason, "a part cell")) {
              return drop(read.reason, kind, "a part cell");
            }
            continue;
          }
          part = read.number;
        }
        const share = number(fields[width - 1], isPercent);
        if (!share.ok) {
          if (!skipped.take(share.reason, "a share cell")) {
            return drop(share.reason, kind, "a share cell");
          }
          continue;
        }
        // The branch's points as the Video filter selects them, read from
        // the row its count was cited from (`tree.ts`).
        const branchWatch = watch
          ? treeBranchWatch(watch, rows[count.token.row])
          : null;
        out.branches.push({
          steps: steps.labels,
          count: count.number,
          ...(part ? { part } : {}),
          share: share.number,
          ...(branchWatch ? { watch: branchWatch } : {}),
        });
      }
      if (out.branches.length === 0) return skipped.block();
      return { ok: true, visual: out, droppedRows: skipped.count() };
    }
  }
}

/** The match a result row is, when it carries one (`match_id`); null otherwise. */
function matchIdOf(row: AskRow | undefined): string | null {
  const matchId = row?.match_id;
  return typeof matchId === "string" && matchId.trim() !== "" ? matchId : null;
}

/** The serve measures a `serve` block's cells may cite for the court to know whose serves they are. */
const SERVE_ZONE_MEASURE = /^serve_(?:t|body|wide)(?:_pct)?$/;

/**
 * Whose serves a serve block counts, from the columns its cells cite: every
 * one a serve-direction measure (`measures.ts`) of the same side — bare for
 * the viewer's, `opp_` for the opponent's. Undefined when the cells are
 * anything else: a count the model named itself says nothing about whose.
 */
function serveSide(columns: readonly string[]): "you" | "opponent" | undefined {
  const sides = new Set<string>();
  for (const column of columns) {
    const measure = askMeasure(column);
    if (!measure || !SERVE_ZONE_MEASURE.test(measure.key)) return undefined;
    if (measure.qualifier === "") sides.add("you");
    else if (measure.qualifier === "opponent") sides.add("opponent");
    else return undefined;
  }
  if (sides.size !== 1) return undefined;
  return sides.has("you") ? "you" : "opponent";
}

/**
 * What a form strip's tick says of its match, from the row's own columns —
 * the views' names, as the trend reads `match_id`. Every field is formatted
 * as the player reads it; a row that names nothing gives an empty tick.
 */
function formTick(row: AskRow): AskFormTick {
  const text = (column: string): string | undefined => {
    const value = row[column];
    if (typeof value !== "string" || value.trim() === "") return undefined;
    return formatAskCell(column, value) ?? undefined;
  };
  const tick: AskFormTick = {};
  const opponent = text("opponent_name");
  const score = text("score_text");
  const date = text("played_on");
  const player = text("player_name");
  const matchId = matchIdOf(row);
  if (opponent) tick.opponent = opponent;
  if (score) tick.score = score;
  if (date) tick.date = date;
  if (player) tick.player = player;
  if (matchId) tick.matchId = matchId;
  return tick;
}

// ── A split that is not one whole ───────────────────────────────────────────

interface SplitPart {
  label: string;
  count: AskVisualNumber;
  token: Extract<Token, { ok: true }>;
}

type SplitVerdict =
  | { kind: "whole" }
  | { kind: "unlike" }
  | { kind: "converted"; visual: AskTableVisual; reason: string };

/**
 * Pairs of measures one of which is part of the other, beyond what the
 * names say by prefix (`first_serves` ⊂ `first_serves_in`): a split of
 * these is a count beside its own subset, never parts of one whole.
 */
const NESTED_MEASURES: readonly (readonly [string, string])[] = [
  ["first_serves", "first_serve_points_won"],
  ["first_serves_in", "first_serve_points_won"],
  ["second_serves", "second_serve_points_won"],
  ["second_serves_in", "second_serve_points_won"],
  ["first_returns", "first_return_points_won"],
  ["first_returns_in", "first_return_points_won"],
  ["second_returns", "second_return_points_won"],
  ["second_returns_in", "second_return_points_won"],
  ["break_points_faced", "break_points_saved"],
  ["break_point_opportunities", "break_points_converted"],
  ["set_points_faced", "set_points_saved"],
  ["set_point_opportunities", "set_points_converted"],
  ["net_points_appearances", "net_points_won"],
  ["short_rally_total", "short_rally_won"],
  ["medium_rally_total", "medium_rally_won"],
  ["long_rally_total", "long_rally_won"],
];

function nestedMeasures(a: string, b: string): boolean {
  if (a === b) return false;
  if (b.startsWith(`${a}_`) || a.startsWith(`${b}_`)) return true;
  return NESTED_MEASURES.some(
    ([x, y]) => (x === a && y === b) || (x === b && y === a),
  );
}

/**
 * Whether a split's parts form one whole, and the block to draw when they
 * do not (roadmap 3.9 — the known wrong-split bug):
 *
 * - shares (every cell a `_pct` column) must sum to a hundred, within what
 *   rounding allows;
 * - counts must not nest — one part a subset of another by its measure's
 *   name — and, when every part is one row's and that row carries a bare
 *   `total`, must sum to it;
 * - a share beside a count is no whole and no block.
 *
 * Parts that are not one whole are listed in a one-column table instead:
 * each figure as it is, and no bar that says they add up. (A bar each on
 * its own track was the first thought; it would need a one-series shape of
 * the bars block, which another module reads as two.) Parts that are all
 * zero are left as they are: an empty split is honest.
 */
function convertSplit(
  caption: string,
  parts: readonly SplitPart[],
  rows: readonly AskRow[],
): SplitVerdict {
  const percent = parts.map((part) => isPercentColumn(part.token.column));
  if (percent.some(Boolean) && !percent.every(Boolean)) {
    return { kind: "unlike" };
  }
  const sum = parts.reduce((total, part) => total + part.count.value, 0);
  if (sum === 0) return { kind: "whole" };
  const table = (reason: string, heading: string): SplitVerdict => ({
    kind: "converted",
    reason,
    visual: {
      kind: "table",
      caption,
      columns: [heading],
      rows: parts.map((part) => ({
        label: part.label,
        cells: [part.count.text],
      })),
    },
  });
  if (percent.every(Boolean)) {
    const tolerance = Math.max(1, 0.5 * parts.length);
    if (Math.abs(sum - 100) <= tolerance) return { kind: "whole" };
    return table("shares that do not sum to one whole", "Share");
  }
  const keys = parts.map(
    (part) => askMeasure(part.token.column)?.key ?? part.token.column,
  );
  for (let i = 0; i < keys.length; i += 1) {
    for (let j = i + 1; j < keys.length; j += 1) {
      if (nestedMeasures(keys[i], keys[j])) {
        return table("counts that nest", "Count");
      }
    }
  }
  const cited = new Set(parts.map((part) => part.token.row));
  if (cited.size === 1) {
    const total = rows[[...cited][0]]?.total;
    if (isNumber(total) && Math.round(total) !== Math.round(sum)) {
      return table("counts that do not sum to the total", "Count");
    }
  }
  return { kind: "whole" };
}

// ── The block the rows themselves fit ───────────────────────────────────────

const DATE_LIKE = /^\d{4}-\d{2}(?:-\d{2})?/;

/**
 * The fewest percentage pairs a one-row comparison needs to be bars rather
 * than a table — `paired.ts`'s `MIN_MATCHUP_BARS`, spelt here because that
 * module imports this one.
 */
const MIN_FALLBACK_BARS = 4;

/**
 * The one measure a trend is of, and the same measure under a qualifier
 * when the rows carry one too (`all_first_serve_pct` beside
 * `first_serve_pct`), as `buildTrendAnswer` reads them; null for any other
 * set of measures.
 */
function trendColumns(
  measures: readonly string[],
): { measure: string; baseline: string | null } | null {
  if (measures.length === 1) return { measure: measures[0], baseline: null };
  if (measures.length !== 2) return null;
  const [a, b] = measures.map((column) => askMeasure(column));
  // Two different shares over the same dates ("first serves in and first
  // serve points won"): both lines, in the order the query gave them.
  if (
    !sameMeasure(measures[0], measures[1]) &&
    isPercentColumn(measures[0]) &&
    isPercentColumn(measures[1])
  ) {
    return { measure: measures[0], baseline: measures[1] };
  }
  if (!a || !b || a.key !== b.key) return null;
  if ((a.qualifier === "") === (b.qualifier === "")) return null;
  return a.qualifier === ""
    ? { measure: measures[0], baseline: measures[1] }
    : { measure: measures[1], baseline: measures[0] };
}

/**
 * Whether two columns are one measure, perhaps under a qualifier
 * (`first_serve_pct` and `all_first_serve_pct`). Columns the dictionary
 * cannot place are the same measure only when they are the same column.
 */
function sameMeasure(a: string, b: string): boolean {
  if (a === b) return true;
  const left = askMeasure(a);
  const right = askMeasure(b);
  return left !== null && right !== null && left.key === right.key;
}

/**
 * The second line a trend block that named one share should also draw:
 * the one other share every row carries, when there is exactly one and it
 * is a different measure. A trend of a count, or rows with several other
 * shares, get none — which of them was meant is not the server's to guess.
 */
export function trendCompanion(
  rows: readonly AskRow[],
  dateColumn: string,
  valueColumn: string,
): string | undefined {
  if (rows.length === 0 || !isPercentColumn(valueColumn)) return undefined;
  const others = Object.keys(rows[0]).filter(
    (column) =>
      column !== dateColumn &&
      column !== valueColumn &&
      column !== SCOPE_TOTAL_COLUMN &&
      !POSITION_COLUMN.test(column) &&
      isPercentColumn(column) &&
      rows.every(
        (row) =>
          Object.prototype.hasOwnProperty.call(row, column) &&
          (row[column] === null || isNumber(row[column])),
      ) &&
      rows.some((row) => isNumber(row[column])),
  );
  return others.length === 1 && !sameMeasure(valueColumn, others[0])
    ? others[0]
    : undefined;
}

/** `played_on` first among date columns, else the first; undefined when no column is a date on every row. */

function dateColumn(rows: readonly AskRow[]): string | undefined {
  const dates = Object.keys(rows[0] ?? {}).filter((column) =>
    rows.every(
      (row) =>
        typeof row[column] === "string" &&
        DATE_LIKE.test(row[column] as string),
    ),
  );
  return dates.includes("played_on") ? "played_on" : dates[0];
}

/** The longest name added to a row label: a full opponent name fits. */
const MAX_ADDED_NAME_LENGTH = 32;

/**
 * A cell that names a row of the result: a short name with a letter in it,
 * not an id, a date or a link. "Court 2" and "1-4 shots" name a row;
 * "6-4 6-3" and "2026-09-14" do not.
 */
function isNameCell(column: string, value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= MAX_ADDED_NAME_LENGTH &&
    /\p{L}/u.test(value) &&
    !/(?:^|_)(?:id|date|on|at)$/.test(column) &&
    !ISO_DATE.test(value) &&
    !/:\/\//.test(value)
  );
}

/** Lower-cased words, space-padded so `includes()` matches whole words only. */
function wordsOf(text: string): string {
  return ` ${labelWords(text).join(" ")} `;
}

/**
 * A table's row labels, each one naming its row. The model labels the rows of
 * a result keyed by two names ("Ad", "T") with one of them, and six rows read
 * "Ad, Ad, Ad, Deuce, Deuce, Deuce" with the serve placement nowhere. Rows
 * that share a label and each draw their cells from one result row get that
 * row's other names added ("Ad · T"). Left as written when the names would
 * still not tell the rows apart.
 */
export function distinctRowLabels(
  labels: readonly string[],
  sources: readonly (number | null)[],
  rows: readonly AskRow[],
): string[] {
  const out = [...labels];
  const groups = new Map<string, number[]>();
  labels.forEach((label, index) => {
    const key = label.trim().toLowerCase();
    const group = groups.get(key);
    if (group) group.push(index);
    else groups.set(key, [index]);
  });
  for (const members of groups.values()) {
    if (members.length < 2) continue;
    const found = members.map((index) => {
      const source = sources[index];
      return source === null || source === undefined ? undefined : rows[source];
    });
    if (found.some((row) => row === undefined)) continue;
    const sourced = found as AskRow[];
    const label = wordsOf(labels[members[0]]);
    // The name columns whose values differ across these rows and are not
    // already in the label — as whole words, so "T" is not in "First Serve".
    const columns = Object.keys(sourced[0]).filter((column) => {
      const values = sourced.map((row) => row[column]);
      if (!values.every((value) => isNameCell(column, value))) return false;
      if (new Set(values).size < 2) return false;
      return !values.some((value) => label.includes(wordsOf(String(value))));
    });
    const nameWith = (names: readonly string[]): string[] | null => {
      const named = members.map((index, i) =>
        [
          labels[index],
          ...names.map(
            (column) =>
              formatAskCell(column, sourced[i][column]) ??
              String(sourced[i][column]),
          ),
        ].join(" · "),
      );
      const distinct = new Set(named.map((name) => name.toLowerCase()));
      return distinct.size === named.length ? named : null;
    };
    // The first column, in the result's own order — its grouping keys lead —
    // that tells the rows apart alone, before all of them together.
    let named: string[] | null = null;
    for (const column of columns) {
      named = nameWith([column]);
      if (named) break;
    }
    if (!named && columns.length > 1) named = nameWith(columns);
    if (!named) continue;
    members.forEach((index, i) => {
      out[index] = named[i];
    });
  }
  return out;
}

/**
 * A table's column headings, each one naming its column. "Points won" over
 * both `points_won` and `points_won_pct` prints two columns under one name;
 * the heading over a share gets a "%" so the two read apart. Left as written
 * otherwise.
 */
export function distinctHeadings(
  headings: readonly string[],
  citedColumns: readonly (readonly (string | null)[])[],
): string[] {
  const columnAt = (position: number): string | null => {
    for (const cells of citedColumns) {
      const column = cells[position];
      if (column) return column;
    }
    return null;
  };
  return headings.map((heading, position) => {
    const key = heading.trim().toLowerCase();
    const repeated = headings.some(
      (other, at) => at !== position && other.trim().toLowerCase() === key,
    );
    const column = columnAt(position);
    if (!repeated || column === null || !isPercentColumn(column)) {
      return heading;
    }
    return /%/.test(heading) ? heading : `${heading} %`;
  });
}

/**
 * The block a result's shape fits, chosen by the server with no model in the
 * loop — what replaces a model's block that could not be drawn (roadmap
 * 3.9). The same shapes the server-written answers recognise, in the same
 * order: one measure over dates is a trend; matches with results and no
 * measure, a form strip; one row of convention pairs, bars when mostly
 * shares and a two-column table otherwise; rows with a label and a few
 * measures, a table. Null when the rows fit none, and the answer stands on
 * its figures and prose.
 *
 * Every number is a cell of the rows, formatted as the renderer formats a
 * cell; the captions carry the scope count and no other figure.
 */
export function visualFromRows(rows: readonly AskRow[]): AskVisual | null {
  if (rows.length === 0) return null;
  const first = rows[0];
  const measures = Object.keys(first).filter(
    (column) =>
      column !== SCOPE_TOTAL_COLUMN &&
      !POSITION_COLUMN.test(column) &&
      rows.some((row) => isNumber(row[column])) &&
      rows.every(
        (row) =>
          row[column] === null ||
          row[column] === undefined ||
          isNumber(row[column]),
      ),
  );
  const scope = first[SCOPE_TOTAL_COLUMN];
  const fromScope = isNumber(scope)
    ? `From ${formatAskCell(SCOPE_TOTAL_COLUMN, scope)} ${scope === 1 ? "match" : "matches"}.`
    : "";
  const cell = (row: AskRow, column: string): AskVisualNumber | null => {
    const value = row[column];
    const text = formatAskCell(column, value);
    return isNumber(value) && text !== null ? { value, text } : null;
  };
  const byDate = (date: string) => (a: AskRow, b: AskRow) =>
    String(a[date]).localeCompare(String(b[date]));

  // One measure over dates — or the measure and the same one under a
  // qualifier, the second drawn as the dashed line — is a trend.
  const date = dateColumn(rows);
  const trended = trendColumns(measures);
  if (date !== undefined && trended !== null) {
    const { measure, baseline } = trended;
    const ordered = rows
      .filter(
        (row) =>
          isNumber(row[measure]) &&
          (baseline === null || isNumber(row[baseline])),
      )
      .sort(byDate(date));
    if (
      ordered.length >= MIN_ASK_TREND_POINTS &&
      ordered.length <= MAX_ASK_TREND_POINTS
    ) {
      const years = new Set(
        ordered.map((row) => parseDate(String(row[date]).trim())?.year),
      );
      const points: AskTrendVisual["points"] = [];
      const values: AskVisualNumber[] = [];
      for (const row of ordered) {
        const label = trendLabel(date, row[date], years.size > 1);
        const value = cell(row, measure);
        const other = baseline === null ? null : cell(row, baseline);
        if (label === null || value === null) return null;
        if (baseline !== null && other === null) return null;
        if (other) values.push(other);
        const matchId = matchIdOf(row);
        points.push({ label, value, ...(matchId ? { matchId } : {}) });
      }
      const qualifier =
        baseline === null ? "" : (askMeasure(baseline)?.qualifier ?? "");
      const twoMeasures = baseline !== null && !sameMeasure(measure, baseline);
      return {
        kind: "trend",
        caption: twoMeasures
          ? `${columnLabel(measure)} and ${columnLabel(baseline).toLowerCase()} over time, oldest first.`
          : `${columnLabel(measure)} over time, oldest first.`,
        ...(twoMeasures ? { label: columnLabel(measure) } : {}),
        points,
        ...(baseline !== null
          ? {
              baseline: {
                label:
                  qualifier === ""
                    ? columnLabel(baseline)
                    : capitalise(qualifier),
                values,
              },
            }
          : {}),
      };
    }
  }

  // Matches with results and nothing measured: a form strip. A match has
  // a date; a point (`point_number`) is not one.
  if (
    measures.length === 0 &&
    date !== undefined &&
    !("point_number" in first) &&
    rows.length >= 2 &&
    rows.length <= MAX_ASK_FORM_RESULTS &&
    rows.every((row) => typeof row.i_won === "boolean" || row.i_won === null)
  ) {
    const ordered = [...rows].sort(byDate(date));
    const decided = ordered.filter((row) => typeof row.i_won === "boolean");
    if (decided.length >= 2) {
      const ticks = decided.map(formTick);
      const named = ticks.some((tick) => Object.keys(tick).length > 0);
      return {
        kind: "form",
        caption: "These matches, oldest first.",
        results: decided.map((row) => row.i_won as boolean),
        ...(named ? { ticks } : {}),
      };
    }
  }

  // One row of convention pairs: bars when mostly shares, else a table.
  if (rows.length === 1) {
    const found = comparedPairs(first).filter(
      (pair) => isNumber(first[pair.subject]) && isNumber(first[pair.other]),
    );
    if (found.length === 0) return null;
    const pairs = found.filter((pair) => pair.kind === found[0].kind);
    const qualifier = askMeasure(pairs[0].other)?.qualifier ?? "";
    const headings =
      found[0].kind === "opponent"
        ? ["You", "Opponent"]
        : [
            "Selected matches",
            qualifier === "" ? "Baseline" : capitalise(qualifier),
          ];
    const label = (measure: string) =>
      askMeasure(measure)?.label ?? columnLabel(measure);
    const shares = pairs.filter(
      (pair) =>
        isPercentColumn(pair.measure) &&
        [first[pair.subject], first[pair.other]].every(
          (value) => isNumber(value) && value >= 0 && value <= 100,
        ),
    );
    if (shares.length >= MIN_FALLBACK_BARS) {
      const out: AskBarsVisual["rows"] = [];
      for (const pair of shares.slice(0, MAX_ASK_BARS_ROWS)) {
        const subject = cell(first, pair.subject);
        const baseline = cell(first, pair.other);
        if (subject && baseline) {
          out.push({ label: label(pair.measure), subject, baseline });
        }
      }
      if (out.length > 0) {
        return {
          kind: "bars",
          caption: fromScope,
          subjectLabel: headings[0],
          baselineLabel: headings[1],
          rows: out,
        };
      }
    }
    return {
      kind: "table",
      caption: fromScope,
      columns: headings,
      rows: pairs.slice(0, MAX_ASK_TABLE_ROWS).map((pair) => ({
        label: label(pair.measure),
        cells: [
          formatAskCell(pair.subject, first[pair.subject]) ?? ASK_NULL_CELL,
          formatAskCell(pair.other, first[pair.other]) ?? ASK_NULL_CELL,
        ],
      })),
    };
  }

  // Rows with a label and a few measures: a table. A match id is no label.
  const labelColumn = rowLabelColumn(rows);
  if (
    labelColumn !== null &&
    labelColumn !== "match_id" &&
    measures.length >= 1 &&
    rows.length <= MAX_ASK_TABLE_ROWS
  ) {
    const shown = measures.slice(0, MAX_ASK_TABLE_COLUMNS);
    const out: AskTableVisual["rows"] = [];
    const sources: number[] = [];
    for (const [index, row] of rows.entries()) {
      const name = formatAskCell(labelColumn, row[labelColumn]);
      if (name === null || name === ASK_NULL_CELL) continue;
      const matchId = matchIdOf(row);
      sources.push(index);
      out.push({
        label: name,
        cells: shown.map(
          (column) => formatAskCell(column, row[column]) ?? ASK_NULL_CELL,
        ),
        ...(matchId ? { matchId } : {}),
      });
    }
    if (out.length === 0) return null;
    const labelled = distinctRowLabels(
      out.map((row) => row.label),
      sources,
      rows,
    );
    return {
      kind: "table",
      caption: fromScope,
      columns: distinctHeadings(shown.map(columnLabel), [shown]),
      rows: out.map((row, index) => ({ ...row, label: labelled[index] })),
    };
  }
  return null;
}

// ── The line stage ───────────────────────────────────────────────────────────

/** Could `start`, the beginning of a line still arriving, turn out to open with `prefix`? */
function couldBe(start: string, prefix: string): boolean {
  return start.startsWith(prefix) || prefix.startsWith(start);
}

/**
 * Splits substituted text into the headline, the figure lines beneath it,
 * the visual block and the body. The headline, each figure and the whole
 * block are held until their lines end; the body streams as it arrives,
 * minus leading and trailing blank space. Nothing of a block ever reaches a
 * `text` delta.
 */
function createLineStage(
  result: AskAnswerResult,
  tokens: readonly Token[],
  rows: readonly AskRow[],
  options: AskAnswerRenderOptions,
) {
  let section: "headline" | "figures" | "block" | "text" = "headline";
  let buffer = "";
  let textStarted = false;
  let heldSpace = "";
  let blockLines: string[] = [];
  let blocksSeen = 0;
  /**
   * Figure lines are held until the block (if any) has resolved, so a figure
   * that repeats one of its cells can be left out: the page would otherwise
   * print the same number twice, once large and once in the table.
   */
  let heldFigures: {
    label: string;
    value: string;
    /** The one column the value was cited from, when it was exactly one cell. */
    column?: string;
    line: string;
  }[] = [];

  function figure(line: string): void {
    const body = line.slice(ASK_FIGURE_LINE_PREFIX.length);
    const cut = body.indexOf(ASK_FIGURE_LINE_SEPARATOR);
    const labelRead = expand(cut === -1 ? body : body.slice(0, cut), tokens);
    const valueRead = expand(
      cut === -1 ? "" : body.slice(cut + ASK_FIGURE_LINE_SEPARATOR.length),
      tokens,
    );
    const failure = labelRead.failure ?? valueRead.failure;
    if (failure) {
      // A figure that names a row or column the result does not have is
      // left out on its own, as a block is: one mistyped column name in a
      // figure line is not worth the whole answer. In the headline or the
      // body the same slip still fails it — there the sentence needs it.
      if (failure.kind === "missing_column" || failure.kind === "missing_row") {
        result.droppedFigures.push(
          `${ASK_FIGURE_LINE_PREFIX} (a reference the result does not have)`,
        );
        return;
      }
      result.failure = failure;
      return;
    }
    const label = labelRead.text.trim();
    const value = valueRead.text.trim();
    if (label === "" || value === "" || heldFigures.length >= MAX_ASK_FIGURES) {
      result.droppedFigures.push(expand(line, tokens).text);
      return;
    }
    // The column the value was cited from, when the value is exactly one
    // cell: what lets the figure open the Video tab on the points it counts
    // (`figure-video.ts`). A value made of words around a cell names none.
    const lone = LONE_TOKEN.exec(
      cut === -1
        ? ""
        : body.slice(cut + ASK_FIGURE_LINE_SEPARATOR.length).trim(),
    );
    const cited = lone ? tokens[Number(lone[1])] : undefined;
    const column = cited?.ok ? cited.column : undefined;
    heldFigures.push({ label, value, line, ...(column ? { column } : {}) });
  }

  /** The held figures as events, minus any that repeat a cell of `visual` under the same label. */
  function flushFigures(visual: AskVisual | null): AskAnswerEvent[] {
    const cells = visual ? blockCells(visual) : [];
    const events: AskAnswerEvent[] = [];
    for (const held of heldFigures) {
      const key = labelKey(held.label);
      if (
        cells.some((cell) => cell.label === key && cell.text === held.value)
      ) {
        result.droppedFigures.push(expand(held.line, tokens).text);
        continue;
      }
      const column = held.column ? { column: held.column } : {};
      result.figures.push({ label: held.label, value: held.value, ...column });
      events.push({
        type: "figure",
        label: held.label,
        value: held.value,
        ...column,
      });
    }
    heldFigures = [];
    return events;
  }

  function openBlock(line: string): void {
    blockLines = [line];
    blocksSeen += 1;
    section = "block";
  }

  function closeBlock(): AskAnswerEvent[] {
    const lines = blockLines;
    blockLines = [];
    if (blocksSeen > MAX_ASK_VISUALS) {
      result.droppedVisuals.push({
        reason: "second_block",
        kind: kindOf(lines[0]),
        detail: `an answer carries at most ${MAX_ASK_VISUALS} block`,
      });
      return flushFigures(result.visual);
    }
    const outcome = parseBlock(lines, tokens, rows);
    let visual: AskVisual | null;
    if (outcome.ok) {
      visual = outcome.visual;
      result.droppedVisualRows += outcome.droppedRows;
      if (outcome.converted) result.convertedVisuals.push(outcome.converted);
    } else {
      // The model's block cannot be drawn. The rows still have a shape, and
      // the block that fits it is drawn instead, the way the server-written
      // answers pick theirs (`visualFromRows()`); the drop is still recorded.
      result.droppedVisuals.push(outcome.drop);
      visual = visualFromRows(rows);
      if (visual) {
        result.convertedVisuals.push({
          from: outcome.drop.kind,
          to: visual.kind,
          reason: "shape",
        });
      }
    }
    if (!visual) return flushFigures(null);
    result.visual = visual;
    // The block leads the answer when the question asked for a chart.
    const lead = options.chartAsked === true;
    result.visualLead = lead;
    return [
      ...flushFigures(visual),
      { type: "visual", visual, ...(lead ? { lead: true as const } : {}) },
    ];
  }

  function text(piece: string): AskAnswerEvent[] {
    const read = expand(piece, tokens);
    if (read.failure) {
      // Nothing of this piece is printed: not a blank where the number
      // should be, and not the words that led up to it.
      result.failure = read.failure;
      return [];
    }
    let incoming = read.text;
    if (!textStarted) {
      incoming = incoming.trimStart();
      if (incoming === "") return [];
      textStarted = true;
    }
    // Blank space is held until something follows it, so the body never ends
    // on a stray newline the route would then append its own sentence after.
    const combined = heldSpace + incoming;
    const delta = combined.trimEnd();
    heldSpace = combined.slice(delta.length);
    if (delta === "") return [];
    result.text += delta;
    return [{ type: "text", delta }];
  }

  function push(piece: string, final: boolean): AskAnswerEvent[] {
    const events: AskAnswerEvent[] = [];
    buffer += piece;
    if (final && section !== "text" && !buffer.endsWith("\n")) buffer += "\n";

    while (section !== "text" && result.failure === null) {
      const newline = buffer.indexOf("\n");

      if (newline === -1) {
        // A line still arriving. Under the headline it is held only while it
        // could still turn out to be a figure line or a block line; once it
        // cannot, it is the body, and the body is not held back.
        const start = buffer.trimStart();
        const candidates =
          section === "figures"
            ? [ASK_FIGURE_LINE_PREFIX, ASK_VISUAL_LINE_PREFIX]
            : section === "block"
              ? [ASK_FIGURE_LINE_PREFIX, ...VISUAL_LINE_PREFIXES]
              : [];
        if (
          section !== "headline" &&
          start !== "" &&
          !candidates.some((prefix) => couldBe(start, prefix))
        ) {
          events.push(
            ...(section === "block" ? closeBlock() : flushFigures(null)),
          );
          section = "text";
        }
        break;
      }

      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);

      if (line === "") continue;

      if (section === "headline") {
        const read = expand(line, tokens);
        if (read.failure) {
          result.failure = read.failure;
          break;
        }
        result.headline = read.text.trim();
        events.push({ type: "headline", text: result.headline });
        section = "figures";
      } else if (line.startsWith(ASK_FIGURE_LINE_PREFIX)) {
        figure(line);
      } else if (line.startsWith(ASK_VISUAL_LINE_PREFIX)) {
        if (section === "block") events.push(...closeBlock());
        openBlock(line);
      } else if (
        section === "block" &&
        VISUAL_LINE_PREFIXES.some((prefix) => line.startsWith(prefix))
      ) {
        blockLines.push(line);
      } else {
        events.push(
          ...(section === "block" ? closeBlock() : flushFigures(null)),
        );
        section = "text";
        buffer = `${line}\n${buffer}`;
      }
    }

    if (result.failure) return events;

    if (final && section !== "text") {
      events.push(...(section === "block" ? closeBlock() : flushFigures(null)));
      section = "text";
    }
    if (section === "text" && buffer !== "") {
      events.push(...text(buffer));
      buffer = "";
    }
    return events;
  }

  return { push };
}

/** A label as it is compared: lowercased, letters and digits only. */
function labelKey(label: string): string {
  return label.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

/**
 * Every labelled number a visual shows, as (label key, printed text) pairs,
 * so a figure that repeats one can be recognised. Trend points and form
 * results have no label a figure could share.
 */
function blockCells(visual: AskVisual): { label: string; text: string }[] {
  switch (visual.kind) {
    case "table":
      return visual.rows.flatMap((row) =>
        row.cells.map((text) => ({ label: labelKey(row.label), text })),
      );
    case "bars":
      return visual.rows.flatMap((row) => [
        { label: labelKey(row.label), text: row.subject.text },
        { label: labelKey(row.label), text: row.baseline.text },
      ]);
    case "split":
      return visual.parts.map((part) => ({
        label: labelKey(part.label),
        text: part.count.text,
      }));
    case "serve":
      return visual.courts.flatMap((court) =>
        [court.t, court.body, court.wide].map((n) => ({
          label: labelKey(court.label),
          text: n.text,
        })),
      );
    default:
      return [];
  }
}

/** The kind a block's header claims, when it is one of the six. */
function kindOf(header: string | undefined): AskVisualKind | null {
  if (!header) return null;
  const body = header.slice(ASK_VISUAL_LINE_PREFIX.length);
  const cut = body.indexOf(ASK_VISUAL_FIELD_SEPARATOR);
  const text = (cut === -1 ? body : body.slice(0, cut)).trim().toLowerCase();
  return (ASK_VISUAL_KINDS as readonly string[]).includes(text)
    ? (text as AskVisualKind)
    : null;
}

// ── Sentences that cite one cell as a range ──────────────────────────────────

/**
 * "from {{r1.x}} … to {{r1.x}}": one cell written as both ends of a change.
 * The model has a single figure and narrates it as a climb or a fall — "from
 * 54.2% at the start of February to 54.2% by late September". Nothing
 * changed; the sentence says something did.
 */
const SAME_CELL_RANGE =
  /\bfrom\b[^]*?\{\{\s*(r\d+\.[A-Za-z_][A-Za-z0-9_]*)\s*\}\}[^]*?\bto\b[^]*?\{\{\s*\1\s*\}\}/i;

/** Whether a sentence of raw answer text cites the identical cell as the start and the end of a range. */
export function citesSameCellAsRange(sentence: string): boolean {
  return SAME_CELL_RANGE.test(sentence);
}

/** One cell cited this many times in a sentence is a list of one figure, not of several. */
export const MAX_SAME_CELL_CITATIONS = 2;

const ANY_REFERENCE = /\{\{\s*(r\d+\.[A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

/**
 * Whether a body sentence cites a cell the result does not have: a row past
 * the last, or a column no row carries (`break_points_converted` where the
 * query returned `break_points_converted_pct`). Such a sentence is left out
 * rather than failing an answer whose other sentences are sound.
 */
export function citesMissingCell(
  sentence: string,
  rows: readonly AskRow[],
): boolean {
  for (const match of sentence.matchAll(ANY_REFERENCE)) {
    const [row, column] = match[1].split(".");
    const index = Number(row.slice(1)) - 1;
    const target = rows[index];
    if (
      target === undefined ||
      !Object.prototype.hasOwnProperty.call(target, column)
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Whether a sentence cites one cell more than {@link MAX_SAME_CELL_CITATIONS}
 * times: "54.2% on Feb 7, 54.2% on Feb 7, 54.2% on Feb 7" — a model reciting
 * a result row by row and writing the first row's reference for each.
 */
export function recitesOneCell(sentence: string): boolean {
  const seen = new Map<string, number>();
  for (const match of sentence.matchAll(ANY_REFERENCE)) {
    const count = (seen.get(match[1]) ?? 0) + 1;
    if (count > MAX_SAME_CELL_CITATIONS) return true;
    seen.set(match[1], count);
  }
  return false;
}

/**
 * The same range inside a headline, which is never dropped: the span from
 * "from" to the second reference, when nothing but plain words lies between.
 * Cutting it leaves "… rose over the season." where the model wrote
 * "… rose over the season from Feb 7 to Feb 7."
 */
const SAME_CELL_SPAN =
  /\s*,?\s*\bfrom\s+(?:[^{}.,;]*?\s)?\{\{\s*(r\d+\.[A-Za-z_][A-Za-z0-9_]*)\s*\}\}[^{}.;]*?\bto\s+(?:[^{}.,;]*?\s)?\{\{\s*\1\s*\}\}/i;

/**
 * Raw answer text cut into sentences, each with the blank space after it. A
 * full stop inside a reference (`{{r1.column}}`) ends nothing. Unless
 * `final`, the last piece — a sentence that may still be arriving — is
 * handed back as `rest`.
 */
function splitSentences(
  text: string,
  final: boolean,
): { sentences: string[]; rest: string } {
  const sentences: string[] = [];
  let start = 0;
  let inReference = false;
  for (let index = 0; index < text.length; index += 1) {
    if (text.startsWith(ASK_CELL_REFERENCE_OPEN, index)) inReference = true;
    else if (text.startsWith(ASK_CELL_REFERENCE_CLOSE, index)) {
      inReference = false;
    }
    if (inReference || !".!?".includes(text[index])) continue;
    let end = index + 1;
    if (end >= text.length || !/\s/.test(text[end])) continue;
    while (end < text.length && /\s/.test(text[end])) end += 1;
    sentences.push(text.slice(start, end));
    start = end;
    index = end - 1;
  }
  const rest = text.slice(start);
  if (final && rest !== "")
    return { sentences: [...sentences, rest], rest: "" };
  return { sentences, rest };
}

// ── The scope total given to each row, and a label that names another row ───

/** The column the server adds to every row. Spelt here because `prompts.ts`, which names it, imports this module. */
const SCOPE_TOTAL_COLUMN = "matches_in_scope";

const SCOPE_TOTAL_REFERENCE = new RegExp(
  String.raw`\{\{\s*r\d+\.${SCOPE_TOTAL_COLUMN}\s*\}\}`,
  "g",
);

/**
 * Whether a sentence or caption cites the scope's match total more than
 * once. Over a result of several rows that is wrong by construction: the
 * total is one number for all of them, so "18 matches on clay and 18 matches
 * on hard courts" has pinned it on each.
 */
export function citesScopeTotalPerRow(text: string): boolean {
  return (text.match(SCOPE_TOTAL_REFERENCE)?.length ?? 0) > 1;
}

/** "… from {{r1.matches_in_scope}} matches": the span cut out of a headline, which is never dropped. */
const SCOPE_TOTAL_SPAN = new RegExp(
  String.raw`\s*(?:\b(?:from|across|over|in|of)\s+)?(?:\b(?:all|the)\s+)?\{\{\s*r\d+\.${SCOPE_TOTAL_COLUMN}\s*\}\}(?:\s+match(?:es)?\b)?`,
  "gi",
);

/** The caption a block falls back to when its own gave the scope total to a row. */
const SCOPE_TOTAL_CAPTION = `From {{r1.${SCOPE_TOTAL_COLUMN}}} matches.`;

const REFERENCE_ROW_AND_COLUMN =
  /\{\{\s*r(\d+)\.([A-Za-z_][A-Za-z0-9_]*)\s*\}\}/g;

function labelWords(label: string): string[] {
  return label
    .replace(REFERENCE_ROW_AND_COLUMN, " ")
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word !== "");
}

/**
 * Whether a label names one row of the result while every cell beside it
 * comes from other rows: "Second-serve points won against left-handers =
 * {{r2.second_serve_won_pct}}" where r2 is the right-handers row.
 *
 * `tokens` is `uniqueRowLabelTokens()`: only a word that identifies exactly
 * one row counts as naming it. Nothing is judged when the label names no
 * row, when the cells cite none, or when a cited column is not a column of
 * every row (the summary cells the server puts on the first row belong to
 * no one row).
 */
export function labelNamesAnotherRow(
  label: string,
  cells: string,
  rows: readonly AskRow[],
  tokens: ReadonlyMap<string, number>,
): boolean {
  if (tokens.size === 0) return false;
  const named = new Set<number>();
  for (const word of labelWords(label)) {
    const row = tokens.get(word);
    if (row !== undefined) named.add(row);
  }
  if (named.size === 0) return false;
  const cited = new Set<number>();
  for (const match of cells.matchAll(REFERENCE_ROW_AND_COLUMN)) {
    const column = match[2];
    if (column === SCOPE_TOTAL_COLUMN) continue;
    if (!rows.every((row) => column in row)) return false;
    cited.add(Number(match[1]) - 1);
  }
  if (cited.size === 0) return false;
  return ![...cited].some((row) => named.has(row));
}

// ── The measure's own name ──────────────────────────────────────────────────

/**
 * The measure every cell beside a label holds, when they all hold the same
 * one and its name is known (`measures.ts`); null otherwise. The scope total
 * is no measure.
 */
function measureOfCells(cells: string): AskResolvedMeasure[] | null {
  const found: AskResolvedMeasure[] = [];
  for (const match of cells.matchAll(REFERENCE_ROW_AND_COLUMN)) {
    if (match[2] === SCOPE_TOTAL_COLUMN) return null;
    const measure = askMeasure(match[2]);
    if (!measure) return null;
    found.push(measure);
  }
  if (found.length === 0) return null;
  return found.every((measure) => measure.key === found[0].key) ? found : null;
}

/**
 * Whether the model named an unforced_errors cell "errors" or "errors counted
 * as unforced" (ASK_ERRORS_RULE) and the result does not show its split was
 * judged. That name stands: "Unforced errors" is the one that could be false.
 * Where forced_errors vouches for the cell, the dictionary's name still wins,
 * since "errors" would then understate what the player made.
 */
function namesUnjudgedErrors(
  label: string,
  cells: string,
  rows: readonly AskRow[],
  measures: readonly AskResolvedMeasure[],
): boolean {
  if (measures[0].key !== "unforced_errors") return false;
  if (!/^errors(?: counted as unforced)?\b/i.test(label.trim())) return false;
  return [...cells.matchAll(REFERENCE_ROW_AND_COLUMN)].some(
    (match) =>
      !isNumber(rows[Number(match[1]) - 1]?.[forcedErrorsColumn(match[2])]),
  );
}

/**
 * The label the server gives a figure, or a table or bars row, in place of
 * the model's — or null to leave the model's alone.
 *
 * The model cites the right cell and then names it wrongly: "Hard court win
 * percentage" over the share of points won. Where the column name says which
 * measure a cell holds, the name is the dictionary's.
 *
 * - A FIGURE: the measure's name, with what its prefix says ("…, opponent",
 *   "…, all matches"). When the model's label named the row its cell comes
 *   from, that row's own label follows as a reference into the result
 *   ("Total points won, Hard Court") — never the model's spelling of it.
 * - A ROW: the measure's bare name, since the column headings say whose.
 *   A row label that names a row of the result ("Rudy Quan", "Left") is a
 *   row label, not a measure, and is left alone.
 *
 * A planner alias the dictionary cannot place keeps the model's label.
 */
export function canonicalLabel(
  kind: "figure" | "row",
  label: string,
  cells: string,
  rows: readonly AskRow[],
  tokens: ReadonlyMap<string, number>,
): string | null {
  const measures = measureOfCells(cells);
  if (!measures) return null;
  if (namesUnjudgedErrors(label, cells, rows, measures)) return null;
  const named = new Set<number>();
  for (const word of labelWords(label)) {
    const row = tokens.get(word);
    if (row !== undefined) named.add(row);
  }
  if (kind === "row") return named.size > 0 ? null : measures[0].label;

  const sameQualifier = measures.every(
    (measure) => measure.qualifier === measures[0].qualifier,
  );
  let text = sameQualifier
    ? askMeasureFullLabel(measures[0])
    : measures[0].label;
  const cited = new Set(
    [...cells.matchAll(REFERENCE_ROW_AND_COLUMN)].map(
      (match) => Number(match[1]) - 1,
    ),
  );
  const column = rowLabelColumn(rows);
  if (cited.size === 1 && column !== null) {
    const [row] = cited;
    if (named.has(row) && typeof rows[row]?.[column] === "string") {
      text += `, ${ASK_CELL_REFERENCE_OPEN}r${row + 1}.${column}${ASK_CELL_REFERENCE_CLOSE}`;
    }
  }
  return text;
}

/**
 * A row's canonical name with its unit, for the second row of a block that
 * the dictionary would name the same as an earlier one: "Serves to the T,
 * share" for a percentage column (`serve_t_pct`), "Serves to the T, count"
 * for any other. Null when the cells are not one known measure.
 */
function unitQualifiedLabel(canonical: string, cells: string): string | null {
  const measures = measureOfCells(cells);
  if (!measures) return null;
  return `${canonical}, ${measures[0].key.endsWith("_pct") ? "share" : "count"}`;
}

// ── A superlative about serve directions or rally lengths ───────────────────

const MOST_WORD = /\b(?:most|highest|largest|biggest|majority)\b/i;
const LEAST_WORD = /\b(?:least|fewest|lowest|smallest)\b/i;

/** A family word as prose writes it: the T is a capital letter, the rest whole words. */
function siblingWord(word: string): RegExp {
  return word === "t" ? /\bT\b/ : new RegExp(`\\b${word}\\b`, "i");
}

/** How a family word reads in a sentence the server writes. */
function siblingName(word: string): string {
  return word === "t" ? "the T" : word === "body" ? "the body" : word;
}

/**
 * The ranking a sentence gets wrong, or null. Deliberately narrow: the
 * sentence must name at least two words of the family (T, body, wide; short,
 * medium, long), and then
 *
 * - a "most"/"highest" with the word that IS highest absent from everything
 *   before the sentence's first "least"/"lowest" — "you serve wide most
 *   often and body least" over T 38.7, wide 34.8 — or
 * - a "least"/"lowest" with the word that is lowest absent from the sentence
 *
 * is a superlative given to the wrong one. A sentence that names the right
 * word anywhere in reach is left alone.
 */
export function misranksSiblings(
  sentence: string,
  rankings: readonly AskSiblingRanking[],
): AskSiblingRanking | null {
  const text = sentence.replace(REFERENCE_ROW_AND_COLUMN, " ");
  for (const ranking of rankings) {
    const named = ranking.words.filter((word) => siblingWord(word).test(text));
    if (named.length < 2) continue;
    const most = MOST_WORD.exec(text);
    const least = LEAST_WORD.exec(text);
    if (most) {
      const reach =
        least && least.index > most.index ? text.slice(0, least.index) : text;
      if (!siblingWord(ranking.highest).test(reach)) return ranking;
    }
    if (least && !siblingWord(ranking.lowest).test(text)) return ranking;
  }
  return null;
}

/** The headline the server writes in place of one that misranked a family. */
export function siblingHeadline(ranking: AskSiblingRanking): string {
  const names = ranking.words.map(siblingName);
  const list =
    names.length <= 1
      ? (names[0] ?? "")
      : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `Of ${list}, the highest figure is ${siblingName(ranking.highest)} and the lowest is ${siblingName(ranking.lowest)}.`;
}

/** The slot of a serve row a direction label belongs in: T, body, wide. -1 for anything else. */
function serveZone(label: string): number {
  const word = label
    .toLowerCase()
    .replace(/\b(?:zone|serves?|the|down|to|out)\b/g, " ")
    .replace(/[^a-z]+/g, " ")
    .trim();
  return ["t", "body", "wide"].indexOf(word);
}

/** The lines the sentence filter never reads: figure lines and block lines. */
const STRUCTURAL_PREFIXES = [ASK_FIGURE_LINE_PREFIX, ...VISUAL_LINE_PREFIXES];

/**
 * The model's chunks, minus every body sentence that cites one cell as both
 * ends of a range (`citesSameCellAsRange()`) or recites one cell three times
 * or more (`recitesOneCell()`). Deliberately narrow: a figure or block line
 * is never touched, the headline — the first line — only loses the range
 * itself, and a sentence is dropped only for the IDENTICAL reference, never
 * for two cells that happen to hold the same value.
 *
 * Two more faults are caught on the same pass, both over a result of several
 * rows. The scope's match total cited more than once in one sentence or
 * caption has been given to each row: the sentence is dropped, a caption
 * falls back to "From N matches.", a headline loses the spans. And a figure
 * or table row whose label names one row while its cells come from another
 * (`labelNamesAnotherRow()`) is left out. A dropped sentence keeps
 * any paragraph break that followed it.
 *
 * The body is passed on a sentence at a time rather than a chunk at a time,
 * since a sentence cannot be judged until it has ended.
 */
async function* dropSameCellRanges(
  chunks: AsyncIterable<string>,
  rows: readonly AskRow[],
  result: AskAnswerResult,
): AsyncGenerator<string, void, undefined> {
  let buffer = "";
  let headlineSeen = false;
  /** Whether anything passed on so far cites a cell other than the match count. */
  let cited = false;
  /** The kind of the block whose lines are arriving, as its `CHART:` line wrote it. */
  let blockKind = "";
  /**
   * The canonical labels already given in the figures and in the block: a
   * second cell of the same measure (the count beside its percentage) keeps
   * the model's own label, so two lines never print under one name. A block
   * row whose own label is those same words is named for its unit instead
   * (`unitQualifiedLabel`).
   */
  const figureNames = new Set<string>();
  let rowNames = new Set<string>();
  const once = (used: Set<string>, named: string | null): string | null => {
    if (named === null || used.has(named)) return null;
    used.add(named);
    return named;
  };
  const severalRows = rows.length > 1;
  const rankings = siblingRankings(rows);
  /**
   * A one-row result that carries its own match count (3 tournament matches
   * of the 10 looked at): its figures come from that many matches. A
   * sentence or caption that cites only the scope total has given the row
   * the wrong count, and the reference is turned to the row's own.
   */
  const ownCount = singleRowOwnCount(rows);
  const ownCounted = (text: string): string => {
    if (ownCount === null || text.includes(`.${ownCount}`)) return text;
    SCOPE_TOTAL_REFERENCE.lastIndex = 0;
    if (!SCOPE_TOTAL_REFERENCE.test(text)) return text;
    SCOPE_TOTAL_REFERENCE.lastIndex = 0;
    result.renamedLabels += 1;
    return text.replace(
      SCOPE_TOTAL_REFERENCE,
      `${ASK_CELL_REFERENCE_OPEN}r1.${ownCount}${ASK_CELL_REFERENCE_CLOSE}`,
    );
  };
  const rowTokens = uniqueRowLabelTokens(rows);
  const ownCounts = perRowCountColumn(rows) !== null;

  /**
   * A figure or block line, checked for the two faults a line of its own can
   * hold: a caption that gives the scope total to a row, and a label that
   * names one row beside another row's cells. Returns "" for a line left out.
   */
  const structural = (text: string): string => {
    const start = text.trimStart();
    const end = /\s*$/.exec(text)?.[0] ?? "";
    if (start.startsWith(ASK_VISUAL_LINE_PREFIX)) {
      const body = start.slice(ASK_VISUAL_LINE_PREFIX.length);
      const cut = body.indexOf(ASK_VISUAL_FIELD_SEPARATOR);
      blockKind = (cut === -1 ? body : body.slice(0, cut)).trim().toLowerCase();
      rowNames = new Set<string>();
      if (cut === -1) return text;
      if (!severalRows) return ownCounted(text);
      const caption = body.slice(cut + 1);
      const namesRow = labelWords(caption).some((word) => rowTokens.has(word));
      SCOPE_TOTAL_REFERENCE.lastIndex = 0;
      const pinned =
        citesScopeTotalPerRow(caption) ||
        (ownCounts && namesRow && SCOPE_TOTAL_REFERENCE.test(caption));
      SCOPE_TOTAL_REFERENCE.lastIndex = 0;
      if (!pinned) return text;
      result.droppedSentences += 1;
      return `${ASK_VISUAL_LINE_PREFIX}${body.slice(0, cut)}${ASK_VISUAL_FIELD_SEPARATOR} ${SCOPE_TOTAL_CAPTION}${end}`;
    }
    if (start.startsWith(ASK_FIGURE_LINE_PREFIX)) {
      const body = start.slice(ASK_FIGURE_LINE_PREFIX.length);
      const cut = body.indexOf(ASK_FIGURE_LINE_SEPARATOR);
      if (cut === -1) return text;
      if (
        !labelNamesAnotherRow(
          body.slice(0, cut),
          body.slice(cut + 1),
          rows,
          rowTokens,
        )
      ) {
        const named = once(
          figureNames,
          canonicalLabel(
            "figure",
            body.slice(0, cut),
            body.slice(cut + 1),
            rows,
            rowTokens,
          ),
        );
        if (named === null || named === body.slice(0, cut).trim()) return text;
        result.renamedLabels += 1;
        return `${text.slice(0, text.length - start.length)}${ASK_FIGURE_LINE_PREFIX} ${named} ${ASK_FIGURE_LINE_SEPARATOR}${body.slice(cut + 1)}`;
      }
      result.droppedFigures.push(start.trimEnd());
      return "";
    }
    if (
      start.startsWith(ASK_VISUAL_ROW_PREFIX) &&
      (blockKind === "table" || blockKind === "bars")
    ) {
      const body = start.slice(ASK_VISUAL_ROW_PREFIX.length);
      // "ROW: Total points won = | …": an equals sign AND a separator after
      // the label. The sign is the slip; left in, it prints in the label.
      const stray = /^([^|=]*?)\s*=\s*\|/.exec(body);
      if (stray) {
        return structural(
          `${text.slice(0, text.length - start.length)}${ASK_VISUAL_ROW_PREFIX}${stray[1]} ${ASK_VISUAL_FIELD_SEPARATOR}${body.slice(stray[0].length)}`,
        );
      }
      const cut = body.search(/[|=]/);
      if (cut === -1) return text;
      if (
        !labelNamesAnotherRow(
          body.slice(0, cut),
          body.slice(cut + 1),
          rows,
          rowTokens,
        )
      ) {
        const own = body.slice(0, cut).trim();
        const canonical = canonicalLabel(
          "row",
          own,
          body.slice(cut + 1),
          rows,
          rowTokens,
        );
        let named = once(rowNames, canonical);
        // The name went to an earlier row — the count beside its share, as
        // "Serves to the T" over 256 and again over 34.6%. The model's own
        // label is kept only while it says something the earlier row's
        // does not; the same words twice read as a duplicated table, so
        // this row is named for its unit instead.
        if (
          named === null &&
          canonical !== null &&
          own.toLowerCase() === canonical.toLowerCase()
        ) {
          named = once(
            rowNames,
            unitQualifiedLabel(canonical, body.slice(cut + 1)),
          );
        }
        if (named === null || named === own) return text;
        result.renamedLabels += 1;
        return `${text.slice(0, text.length - start.length)}${ASK_VISUAL_ROW_PREFIX} ${named} ${body.slice(cut)}`;
      }
      result.droppedVisualRows += 1;
      return "";
    }
    if (start.startsWith(ASK_VISUAL_ROW_PREFIX) && blockKind === "serve") {
      // A serve row's cells are T, body, wide by POSITION. Over a result of
      // one row per direction the model writes them in the result's order —
      // T, Wide, Body — and the body slot prints the wide figure. When each
      // cell cites a row whose label is one of the three, they are put in
      // their own slots.
      const fields = start
        .slice(ASK_VISUAL_ROW_PREFIX.length)
        .trimEnd()
        .split(ASK_VISUAL_FIELD_SEPARATOR);
      const column = rowLabelColumn(rows);
      if (fields.length !== 4 || column === null) return text;
      const slots: (string | undefined)[] = [undefined, undefined, undefined];
      for (const field of fields.slice(1)) {
        const cited = [...field.matchAll(REFERENCE_ROW_AND_COLUMN)];
        if (cited.length !== 1) return text;
        const value = rows[Number(cited[0][1]) - 1]?.[column];
        const zone = typeof value === "string" ? serveZone(value) : -1;
        if (zone === -1 || slots[zone] !== undefined) return text;
        slots[zone] = field.trim();
      }
      return `${text.slice(0, text.length - start.length)}${ASK_VISUAL_ROW_PREFIX}${fields[0]}${ASK_VISUAL_FIELD_SEPARATOR} ${slots.join(` ${ASK_VISUAL_FIELD_SEPARATOR} `)}${end}`;
    }
    if (start.startsWith(ASK_VISUAL_PLOT_PREFIX) && blockKind === "form") {
      // "PLOT: i_van": a form block plots one true-or-false column, and a
      // result that has exactly one can only mean that one.
      const column = start.slice(ASK_VISUAL_PLOT_PREFIX.length).trim();
      const first = rows[0] ?? {};
      if (column in first) return text;
      const booleans = Object.keys(first).filter((name) =>
        rows.some((row) => typeof row[name] === "boolean"),
      );
      if (booleans.length !== 1) return text;
      return `${text.slice(0, text.length - start.length)}${ASK_VISUAL_PLOT_PREFIX} ${booleans[0]}${end}`;
    }
    return text;
  };

  const kept = (sentences: readonly string[]): string =>
    sentences
      .map((sentence) => {
        if (
          !citesSameCellAsRange(sentence) &&
          !recitesOneCell(sentence) &&
          !citesMissingCell(sentence, rows) &&
          !(severalRows && citesScopeTotalPerRow(sentence)) &&
          misranksSiblings(sentence, rankings) === null
        ) {
          return ownCounted(sentence);
        }
        result.droppedSentences += 1;
        const space = /\s*$/.exec(sentence)?.[0] ?? "";
        return space.includes("\n") ? space : "";
      })
      .join("");

  /** One whole line, its newline included, or the last line of the stream. */
  const line = (text: string): string => {
    if (text.trim() === "") return text;
    if (!headlineSeen) {
      headlineSeen = true;
      // The headline is never dropped; a same-cell range in it is cut out,
      // and so is the scope total when it was given to more than one row.
      let headline = text;
      if (SAME_CELL_SPAN.test(headline)) {
        result.droppedSentences += 1;
        headline = headline.replace(SAME_CELL_SPAN, "");
      }
      if (severalRows && citesScopeTotalPerRow(headline)) {
        result.droppedSentences += 1;
        headline = headline.replace(SCOPE_TOTAL_SPAN, "");
      }
      // A superlative given to the wrong serve direction or rally length:
      // the headline cannot be dropped, so the server states the ranking.
      const misranked = misranksSiblings(headline, rankings);
      if (misranked !== null) {
        result.droppedSentences += 1;
        const end = /\s*$/.exec(headline)?.[0] ?? "";
        return `${siblingHeadline(misranked)}${end}`;
      }
      return ownCounted(headline);
    }
    const start = text.trimStart();
    if (STRUCTURAL_PREFIXES.some((prefix) => start.startsWith(prefix))) {
      return structural(text);
    }
    return kept(splitSentences(text, true).sentences);
  };

  for await (const chunk of chunks) {
    buffer += chunk;
    let out = "";
    for (;;) {
      const newline = buffer.indexOf("\n");
      if (newline === -1) break;
      out += line(buffer.slice(0, newline + 1));
      buffer = buffer.slice(newline + 1);
    }
    // A line still arriving: body text goes on sentence by sentence; the
    // headline and anything that may yet be a figure or block line waits.
    const start = buffer.trimStart();
    if (
      headlineSeen &&
      start !== "" &&
      !STRUCTURAL_PREFIXES.some((prefix) => couldBe(start, prefix))
    ) {
      const split = splitSentences(buffer, false);
      out += kept(split.sentences);
      buffer = split.rest;
    }
    if (out !== "") {
      cited = cited || citesAMeasure(out);
      yield out;
    }
  }
  const last = buffer === "" ? "" : line(buffer);
  if (last !== "") {
    cited = cited || citesAMeasure(last);
    yield last;
  }
  // An answer that cites no cell of the result but the match count has told
  // the reader nothing ("Your break points figures are recorded across
  // eighteen matches."). For a one-row result the server adds the figures
  // itself, each under the measure's own name.
  if (!cited && headlineSeen && rows.length === 1) {
    const stated = statedFigures(rows[0]);
    if (stated !== "") {
      result.renamedLabels += 1;
      yield `\n\n${stated}`;
    }
  }
}

/** Whether text cites any cell other than the scope's match count. */
function citesAMeasure(text: string): boolean {
  for (const match of text.matchAll(REFERENCE_ROW_AND_COLUMN)) {
    if (match[2] !== SCOPE_TOTAL_COLUMN) return true;
  }
  return false;
}

/** At most this many figures are stated for an answer that cited none. */
const MAX_STATED_FIGURES = 4;

/**
 * A one-row result's known measures as plain sentences of references:
 * "Break points saved: {{r1.break_points_saved_pct}}." Only columns whose
 * name the dictionary places and whose cell holds a number, one per measure
 * and qualifier; "" when there is none.
 */
export function statedFigures(row: AskRow): string {
  const seen = new Set<string>();
  const sentences: string[] = [];
  for (const [column, value] of Object.entries(row)) {
    if (typeof value !== "number") continue;
    const measure = askMeasure(column);
    if (!measure) continue;
    const label = askMeasureFullLabel(measure);
    const key = `${label}${isPercentColumn(column) ? " %" : ""}`;
    if (seen.has(key)) continue;
    seen.add(key);
    sentences.push(
      `${label}: ${ASK_CELL_REFERENCE_OPEN}r1.${column}${ASK_CELL_REFERENCE_CLOSE}.`,
    );
    if (sentences.length === MAX_STATED_FIGURES) break;
  }
  return sentences.join(" ");
}

/** At most this many rows, and this many figures of each, are stated for an answer that ended with none. */
const MAX_STATED_ROWS = 6;
const MAX_STATED_ROW_FIGURES = 3;

const DIGIT_WORDS = [
  "zero",
  "one",
  "two",
  "three",
  "four",
  "five",
  "six",
  "seven",
  "eight",
  "nine",
  "ten",
];

/** Columns whose number places a row in time or in a match; never a figure to state. */
const POSITION_COLUMN =
  /^(?:year|month|week|quarter|day|set_number|game_number|point_number|shot_number|rn|rank|ord|position)$/;

/**
 * A column's name as a label, for a figure the dictionary cannot place:
 * `set_1_win_pct` → "Set one win". A digit is spelt out, since the renderer
 * deletes typed digits and "Set win" beside "Later sets win" would say less.
 */
export function columnLabel(column: string): string {
  const measure = askMeasure(column);
  if (measure) return askMeasureFullLabel(measure);
  const words = column
    .replace(/_(?:pct|percent|percentage)$/, "")
    .split("_")
    .filter((word) => word !== "")
    .map((word) =>
      /^\d+$/.test(word) ? (DIGIT_WORDS[Number(word)] ?? "") : word,
    )
    .filter((word) => word !== "")
    .join(" ")
    .replace(/\d+/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return words === "" ? "Figure" : capitalise(words);
}

/**
 * A result's figures as plain sentences with the values already printed, for
 * an answer that ended with no figure, no chart and no number in its text —
 * a bare claim ("Rudy records a higher win percentage in the first set").
 * One row: "Set one win: 53.2%. Later sets win: 51.6%." Several rows with a
 * label column: "Hard Court: Wins 6, Losses 2." — each row's own figures
 * under that row's own label. "" when the result holds no figure to state,
 * or more rows than can be read as sentences.
 */
export function statedRows(rows: readonly AskRow[]): string {
  if (rows.length === 0 || rows.length > MAX_STATED_ROWS) return "";
  const columns = Object.keys(rows[0]).filter(
    (column) =>
      column !== SCOPE_TOTAL_COLUMN &&
      !POSITION_COLUMN.test(column) &&
      rows.some((row) => typeof row[column] === "number") &&
      rows.every(
        (row) => row[column] === null || typeof row[column] === "number",
      ),
  );
  if (columns.length === 0) return "";
  const figure = (row: AskRow, column: string): string | null => {
    const value = row[column];
    if (typeof value !== "number") return null;
    return formatAskCell(column, value);
  };
  if (rows.length === 1) {
    return columns
      .slice(0, MAX_STATED_FIGURES)
      .flatMap((column) => {
        const text = figure(rows[0], column);
        return text === null ? [] : [`${columnLabel(column)}: ${text}.`];
      })
      .join(" ");
  }
  const label = rowLabelColumn(rows);
  if (label === null) return "";
  return rows
    .flatMap((row) => {
      const name = formatAskCell(label, row[label]);
      const figures = columns
        .slice(0, MAX_STATED_ROW_FIGURES)
        .flatMap((column) => {
          const text = figure(row, column);
          return text === null ? [] : [`${columnLabel(column)} ${text}`];
        });
      return name === null || name === ASK_NULL_CELL || figures.length === 0
        ? []
        : [`${name}: ${figures.join(", ")}.`];
    })
    .join(" ");
}

function failed(): AskErrorEvent {
  return {
    type: "error",
    code: "answer_failed",
    error: ASK_ANSWER_FAILED_MESSAGE,
  };
}

async function* render(
  chunks: AsyncIterable<string>,
  rows: readonly AskRow[],
  result: AskAnswerResult,
  options: AskAnswerRenderOptions,
): AsyncGenerator<AskAnswerEvent, void, undefined> {
  const tokens: Token[] = [];
  const lines = createLineStage(result, tokens, rows, options);
  let pending = "";

  for await (const chunk of dropSameCellRanges(chunks, rows, result)) {
    const step = substitute(pending + chunk, rows, result, tokens, false);
    pending = step.rest;
    yield* lines.push(step.out, false);
    if (result.failure) {
      // Returning here also closes the model stream: nothing after a bad
      // reference is worth paying for.
      yield failed();
      return;
    }
  }

  const last = substitute(pending, rows, result, tokens, true);
  yield* lines.push(last.out, true);
  if (result.failure) {
    yield failed();
    return;
  }

  if (result.headline === "") {
    result.failure = { kind: "empty_answer" };
    yield failed();
    return;
  }

  // The answer as it ended: no figure line, no chart that survived, and no
  // number in the headline or the body. Whatever was cited was dropped on
  // the way (a chart with a bad value, a sentence that recited one cell), so
  // the reader is left with a bare claim. The server states the figures.
  if (
    result.figures.length === 0 &&
    result.visual === null &&
    !/\d/.test(result.headline) &&
    !/\d/.test(result.text)
  ) {
    const stated = statedRows(rows);
    if (stated !== "") {
      const delta = result.text.trim() === "" ? stated : `\n\n${stated}`;
      result.text += delta;
      result.renamedLabels += 1;
      yield { type: "text", delta };
    }
  }
}

/**
 * Render the model's answer text against the rows its query returned.
 *
 * `events` yields `headline`, then `figure` (at most `MAX_ASK_FIGURES`), then
 * at most one `visual`, then `text` deltas. A reference to a row or column
 * the result does not have ends it with one `error` event instead — never a
 * blank where a number should be — unless the reference sits inside the
 * visual block, which drops the block alone. An error thrown by `chunks`
 * itself (the provider failing) is not caught: it propagates to the
 * consumer, whose failure it is to name.
 *
 * `result` is live: read it after `events` is exhausted. `options.chartAsked`
 * marks the `visual` event as leading the answer (`chart-request.ts`).
 */
export function renderAskAnswer(
  chunks: AsyncIterable<string>,
  rows: readonly AskRow[],
  options: AskAnswerRenderOptions = {},
): AskAnswerRender {
  const result: AskAnswerResult = {
    headline: "",
    figures: [],
    visual: null,
    text: "",
    droppedDigits: [],
    droppedFigures: [],
    droppedVisuals: [],
    droppedVisualRows: 0,
    droppedSentences: 0,
    renamedLabels: 0,
    convertedVisuals: [],
    visualLead: false,
    failure: null,
  };
  return { events: render(chunks, rows, result, options), result };
}
