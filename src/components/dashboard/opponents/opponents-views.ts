import { normalizedPersonName } from "@/lib/data/person-name";
import type { PersonalOpponent } from "@/lib/data/personal-opponents";
import { opponentBackhandLabel, opponentHandLabel } from "./opponent-style";

/**
 * What the Opponents toolbar does to the list: the view chip, the filter cut
 * and the sort order, as predicates and comparators over the loader's grouped
 * opponents.
 *
 * Pure — no JSX, no React, no client-only import — so a spec can call it
 * (`tests/opponents-views.spec.ts`) and the inert toolbar the skeleton and day
 * zero draw can take its labels from here without pulling client code along.
 *
 * The three steps are independent and applied in one order: chip, then filter,
 * then sort. A chip is a view of the list and a filter is a cut of that view
 * (`reference/tables.md` laws 6 and 7), so the filter's "N of M" reads against
 * the chip's set and never the other way round.
 *
 * ── One row type, two pages ─────────────────────────────────────────────────
 * Every predicate reads a `Pick` of the fields it needs, so the personal
 * page's `PersonalOpponent` and the team page's `TeamOpponent` both pass
 * through the same functions. The two team-only cuts — the program picker and
 * the Faced by facet — read fields a personal row does not carry (`ProgramFields`,
 * `FacedByFields`, all optional): a personal row simply never matches a
 * program or a roster player, and the personal toolbar never offers either.
 */

/* ── View chips ──────────────────────────────────────────────────────────── */

export type OpponentView = "all" | "this-season" | "played-3" | "never-beaten";

/** A meeting count at or above this is "Played 3 or more". */
export const PLAYED_OFTEN_MIN = 3;

/** The fixed view switcher, in the order the frame draws it. "All" rests. */
export const OPPONENT_VIEWS: readonly { value: OpponentView; label: string }[] =
  [
    { value: "all", label: "All" },
    { value: "this-season", label: "This season" },
    { value: "played-3", label: "Played 3 or more" },
    { value: "never-beaten", label: "Never beaten" },
  ];

export const DEFAULT_OPPONENT_VIEW: OpponentView = "all";

type ViewFields = Pick<
  PersonalOpponent,
  "played" | "wins" | "losses" | "playedThisSeason"
>;

/**
 * Whether an opponent belongs to a view.
 *
 * "This season" is at least one meeting in the current `academicSeason()` —
 * the loader counts them into `playedThisSeason`, so the clock stays out of
 * this module. "Never beaten" is no wins and at least one loss:
 * somebody whose only meetings are still undecided (0-0) has not beaten the
 * viewer either, and listing them would read as a losing record.
 */
export function matchesOpponentView(
  opponent: ViewFields,
  view: OpponentView,
): boolean {
  switch (view) {
    case "all":
      return true;
    case "this-season":
      return opponent.playedThisSeason > 0;
    case "played-3":
      return opponent.played >= PLAYED_OFTEN_MIN;
    case "never-beaten":
      return opponent.wins === 0 && opponent.losses > 0;
  }
}

/* ── Filter facets ───────────────────────────────────────────────────────── */

export type OpponentHandFilter = "right" | "left";
export type OpponentBackhandFilter = "one-handed" | "two-handed";
/**
 * Where an opponent is known from: a meeting with the roster ("faced"), or
 * scouting film alone ("scouting"). The two partition the team list, so Any
 * is exactly Faced plus Scouting.
 */
export type OpponentSourceFilter = "faced" | "scouting";

/**
 * `null` is a segmented facet's "Any"; an empty list is a checklist facet's.
 * Within a checklist the ticked values OR; the facets AND with each other.
 */
export interface OpponentFilters {
  hand: OpponentHandFilter | null;
  backhand: OpponentBackhandFilter | null;
  /** Team page only — faced, scouting-only, or either (`null`). */
  source: OpponentSourceFilter | null;
  /** Team page only — roster `playerId`s. */
  facedBy: readonly string[];
}

/** The two-or-three-option facets, drawn as segmented rows. */
export type OpponentSegmentedFacetKey = "hand" | "backhand" | "source";
/** The open, data-driven facet, drawn as a checklist. */
export type OpponentChecklistFacetKey = "facedBy";
export type OpponentFacetKey =
  OpponentSegmentedFacetKey | OpponentChecklistFacetKey;

export const NO_OPPONENT_FILTERS: OpponentFilters = {
  hand: null,
  backhand: null,
  source: null,
  facedBy: [],
};

interface FacetOption<V extends string> {
  /** `null` is the neutral option — choosing it clears the facet. */
  value: V | null;
  /** The segment's label in the panel. */
  label: string;
}

/** Hand: Any · Right · Left. */
export const OPPONENT_HAND_OPTIONS: readonly FacetOption<OpponentHandFilter>[] =
  [
    { value: null, label: "Any" },
    { value: "right", label: "Right" },
    { value: "left", label: "Left" },
  ];

/** Backhand: Any · One-handed · Two-handed. */
export const OPPONENT_BACKHAND_OPTIONS: readonly FacetOption<OpponentBackhandFilter>[] =
  [
    { value: null, label: "Any" },
    { value: "one-handed", label: "One-handed" },
    { value: "two-handed", label: "Two-handed" },
  ];

/** Source: Any · Faced · Scouting — the team page's only. */
export const OPPONENT_SOURCE_OPTIONS: readonly FacetOption<OpponentSourceFilter>[] =
  [
    { value: null, label: "Any" },
    { value: "faced", label: "Faced" },
    { value: "scouting", label: "Scouting" },
  ];

/** Each facet value as the table's own cell words it — and as the strip does. */
const HAND_PHRASE: Record<OpponentHandFilter, "Right-handed" | "Left-handed"> =
  { right: "Right-handed", left: "Left-handed" };

const BACKHAND_PHRASE: Record<
  OpponentBackhandFilter,
  "One-handed" | "Two-handed"
> = { "one-handed": "One-handed", "two-handed": "Two-handed" };

export function hasOpponentFilters(filters: OpponentFilters): boolean {
  return (
    filters.hand !== null ||
    filters.backhand !== null ||
    filters.source !== null ||
    filters.facedBy.length > 0
  );
}

type StyleFields = Pick<PersonalOpponent, "hand" | "backhand">;

/**
 * Whether an opponent's hand passes the Hand facet. The stored value is raw
 * and unvalidated, so it is read through the same normaliser the Hand cell
 * uses: a row matches "Left" exactly when its cell reads "Left-handed". A hand
 * nobody recorded matches only "Any".
 */
export function matchesHandFilter(
  opponent: StyleFields,
  hand: OpponentHandFilter | null,
): boolean {
  if (hand === null) return true;
  return opponentHandLabel(opponent.hand) === HAND_PHRASE[hand];
}

/** The Backhand facet, on the same terms as `matchesHandFilter`. */
export function matchesBackhandFilter(
  opponent: StyleFields,
  backhand: OpponentBackhandFilter | null,
): boolean {
  if (backhand === null) return true;
  return opponentBackhandLabel(opponent.backhand) === BACKHAND_PHRASE[backhand];
}

/* ── Source — faced, or seen only on scouting film ───────────────────────── */

/** Whether an opponent is known from film alone, as the Source facet reads it. */
interface SourceFields {
  /** Team rows only (`TeamOpponent.scoutingOnly`); absent reads as faced. */
  scoutingOnly?: boolean;
  /** Team rows only: this player's film, faced or not. */
  scoutingMatchIds?: readonly string[];
}

/**
 * The Source phrase in the applied strip, beside the facet's own labels —
 * "Scouting only · 0 of 7" (design frame 2c): the strip names a cut, and
 * "only" is what tells it from the Scouting badge's word.
 */
const SOURCE_PHRASE: Record<OpponentSourceFilter, string> = {
  faced: "Faced only",
  scouting: "Scouting only",
};

/**
 * The divider over the scouting-only group (design frame 2a‴), before its
 * " · N" count. Roster's bench divider in words and in weight.
 */
export const SCOUTED_GROUP_LABEL = "Scouted, not yet faced";

/**
 * A stable partition: every faced row in its sorted order, then every
 * scouting-only row in its sorted order. Scouted players are grouped last
 * under their own divider whatever the sort, so the profile header's previous/next
 * walks the rows in the order the table draws them. A personal row carries no flag, so
 * the personal list comes back in the order it went in.
 */
export function groupScoutedLast<T extends SourceFields>(
  opponents: readonly T[],
): T[] {
  return [
    ...opponents.filter((o) => o.scoutingOnly !== true),
    ...opponents.filter((o) => o.scoutingOnly === true),
  ];
}

/**
 * Whether the table body should be the Scouting empty state (frame 2c) rather
 * than the generic empty cut: Source is Scouting and the program holds no
 * scouting film at all — not "this cut left none", which the generic sentence
 * already names ("No left-handed scouted opponents").
 */
export function isScoutingFilmEmpty(
  opponents: readonly SourceFields[],
  filters: Pick<OpponentFilters, "source">,
): boolean {
  return (
    filters.source === "scouting" &&
    !opponents.some(
      (o) => o.scoutingOnly === true || (o.scoutingMatchIds?.length ?? 0) > 0,
    )
  );
}

/**
 * The Source facet. "Faced" is anyone the roster has met, however much film
 * there is of them too; "Scouting" is somebody seen only on film. A personal
 * row carries no flag and so is always faced.
 */
export function matchesSourceFilter(
  opponent: SourceFields,
  source: OpponentSourceFilter | null,
): boolean {
  if (source === null) return true;
  const scoutingOnly = opponent.scoutingOnly === true;
  return source === "scouting" ? scoutingOnly : !scoutingOnly;
}

/* ── Program (the toolbar's picker) and Faced by (a checklist) ────────────── */

/** One checklist row: the value the filter stores and the words beside it. */
export interface OpponentFacetChoice {
  value: string;
  label: string;
}

/** One row of the program picker: a place, and the crest that marks it. */
export interface OpponentProgramChoice extends OpponentFacetChoice {
  crestUrl: string | null;
  shortCode: string | null;
}

/** Where an opponent plays, as far as the program picker reads it. */
interface ProgramFields {
  /** The directory program on their matches, when one was chosen. */
  program?: {
    id: string;
    schoolName: string;
    shortCode?: string | null;
    crestUrl?: string | null;
  } | null;
  /** The school as somebody typed it — only ever set when `program` is null. */
  school?: string | null;
  /** No school or club, said on purpose — only when both above are null. */
  unattached?: boolean;
}

/** Who on the roster met them, as far as the Faced-by facet reads it. */
interface FacedByFields {
  facedBy?: readonly { playerId: string; name: string }[];
}

/** The picker's value for an opponent with neither program nor school. */
export const NO_PROGRAM_KEY = "none";
export const NO_PROGRAM_LABEL = "No team";

/** The picker's value for an opponent marked as playing for no one. */
export const UNATTACHED_KEY = "unattached";
export const UNATTACHED_LABEL = "Unattached";

/**
 * The program picker's value for one opponent.
 *
 * A directory program is keyed by id. A school somebody typed, with no
 * directory program behind it, is a place of its own and is keyed by its
 * normalised name — the rule `teamOpponentTotals` counts programs by, so the
 * picker lists exactly as many places as the title row's "P programs" says. It
 * is never folded into "No team": that option means nobody has said where the
 * opponent plays at all.
 */
export function opponentProgramKey(opponent: ProgramFields): string {
  if (opponent.program) return `id:${opponent.program.id}`;
  const school = opponent.school?.trim();
  if (school) return `name:${normalizedPersonName(school)}`;
  if (opponent.unattached) return UNATTACHED_KEY;
  return NO_PROGRAM_KEY;
}

function byLabel(a: OpponentFacetChoice, b: OpponentFacetChoice): number {
  return a.label.localeCompare(b.label, "en", { sensitivity: "base" });
}

/**
 * The picker's rows: one per place the listed opponents play, A–Z, then
 * "Unattached" and "No team" last. Those two appear only when somebody is in
 * them: an option no row could ever match is noise.
 */
export function opponentProgramChoices(
  opponents: readonly ProgramFields[],
): OpponentProgramChoice[] {
  const places = new Map<string, OpponentProgramChoice>();
  const keys = new Set<string>();
  for (const opponent of opponents) {
    const key = opponentProgramKey(opponent);
    keys.add(key);
    if (key === NO_PROGRAM_KEY || key === UNATTACHED_KEY || places.has(key)) {
      continue;
    }
    places.set(key, {
      value: key,
      label: opponent.program?.schoolName ?? opponent.school?.trim() ?? "",
      crestUrl: opponent.program?.crestUrl ?? null,
      shortCode: opponent.program?.shortCode ?? null,
    });
  }
  const unnamed = [
    { value: UNATTACHED_KEY, label: UNATTACHED_LABEL },
    { value: NO_PROGRAM_KEY, label: NO_PROGRAM_LABEL },
  ].filter((choice) => keys.has(choice.value));
  return [
    ...[...places.values()].sort(byLabel),
    ...unnamed.map((choice) => ({
      ...choice,
      crestUrl: null,
      shortCode: null,
    })),
  ];
}

/** One place to choose is no choice: the picker is drawn from two up. */
export function showsProgramPicker(
  choices: readonly OpponentProgramChoice[],
): boolean {
  return choices.length > 1;
}

/** The Faced-by checklist: one row per roster player on any listed row, A–Z. */
export function opponentFacedByChoices(
  opponents: readonly FacedByFields[],
): OpponentFacetChoice[] {
  const names = new Map<string, string>();
  for (const opponent of opponents) {
    for (const player of opponent.facedBy ?? []) {
      if (!names.has(player.playerId)) names.set(player.playerId, player.name);
    }
  }
  return [...names].map(([value, label]) => ({ value, label })).sort(byLabel);
}

/** Program: `null` (All programs) keeps everybody; otherwise that place's. */
export function matchesProgram(
  opponent: ProgramFields,
  program: string | null,
): boolean {
  return program === null || opponentProgramKey(opponent) === program;
}

/**
 * Faced by: nothing ticked keeps everybody; otherwise an opponent any ticked
 * roster player has met. A row with no `facedBy` — every personal row —
 * matches nobody.
 */
export function matchesFacedByFilter(
  opponent: FacedByFields,
  facedBy: readonly string[],
): boolean {
  if (facedBy.length === 0) return true;
  return (opponent.facedBy ?? []).some((p) => facedBy.includes(p.playerId));
}

/** A checklist tick flipped: a new list, in the order the ticks were made. */
export function toggleFacetValue(
  values: readonly string[],
  value: string,
): string[] {
  return values.includes(value)
    ? values.filter((v) => v !== value)
    : [...values, value];
}

type FilterFields = StyleFields & SourceFields & FacedByFields;

/** Every facet at once — they AND. */
export function matchesOpponentFilters(
  opponent: FilterFields,
  filters: OpponentFilters,
): boolean {
  return (
    matchesHandFilter(opponent, filters.hand) &&
    matchesBackhandFilter(opponent, filters.backhand) &&
    matchesSourceFilter(opponent, filters.source) &&
    matchesFacedByFilter(opponent, filters.facedBy)
  );
}

/** The ticked values as their labels, in the checklist's own order. */
function chosenLabels(
  values: readonly string[],
  choices: readonly OpponentFacetChoice[] | undefined,
): string[] {
  const known = (choices ?? []).filter((c) => values.includes(c.value));
  return known.map((c) => c.label);
}

/**
 * The cut in words, for the applied strip: "Faced by Ana Ruiz · Left-handed ·
 * Two-handed". Plain phrases joined by middots, each starting
 * with a capital (law 6); empty when no filter is on.
 *
 * The program is not in it: its pill already names it, a row above.
 *
 * `choices` is the checklist the panel drew, so a ticked player is named
 * rather than counted. Several ticks in one facet read as one phrase
 * joined by "or", because that is how they combine.
 */
export function describeOpponentFilters(
  filters: OpponentFilters,
  choices: {
    facedBy?: readonly OpponentFacetChoice[];
  } = {},
): string {
  const phrases: string[] = [];
  if (filters.source) phrases.push(SOURCE_PHRASE[filters.source]);
  if (filters.facedBy.length > 0) {
    const names = chosenLabels(filters.facedBy, choices.facedBy);
    phrases.push(
      names.length > 0
        ? `Faced by ${names.join(" or ")}`
        : `Faced by ${filters.facedBy.length} of the roster`,
    );
  }
  if (filters.hand) phrases.push(HAND_PHRASE[filters.hand]);
  if (filters.backhand) phrases.push(BACKHAND_PHRASE[filters.backhand]);
  return phrases.join(" · ");
}

/* ── Sort ────────────────────────────────────────────────────────────────── */

export type OpponentSort = "last-played" | "name" | "most-played";

/**
 * The sort menu, in order. `label` is the menu row; `trigger` is what the
 * toolbar's sort trigger reads while that order is on.
 */
export const OPPONENT_SORTS: readonly {
  value: OpponentSort;
  label: string;
  trigger: string;
}[] = [
  {
    value: "last-played",
    label: "Last played (newest first)",
    trigger: "Last played",
  },
  { value: "name", label: "Name (A–Z)", trigger: "Name (A–Z)" },
  { value: "most-played", label: "Most played", trigger: "Most played" },
];

export const DEFAULT_OPPONENT_SORT: OpponentSort = "last-played";

/** What the sort trigger reads for an order. */
export function opponentSortTriggerLabel(sort: OpponentSort): string {
  return (
    OPPONENT_SORTS.find((option) => option.value === sort) ?? OPPONENT_SORTS[0]
  ).trigger;
}

type SortFields = Pick<PersonalOpponent, "name" | "played"> & {
  lastMatch: Pick<PersonalOpponent["lastMatch"], "date">;
};

/** Newest first; undated last, so a missing date never reads as "most recent". */
function byLastPlayed(a: SortFields, b: SortFields): number {
  const x = a.lastMatch.date;
  const y = b.lastMatch.date;
  if (x === y) return 0;
  if (x === null) return 1;
  if (y === null) return -1;
  return x < y ? 1 : -1;
}

function byName(a: SortFields, b: SortFields): number {
  return a.name.localeCompare(b.name, "en", { sensitivity: "base" });
}

/**
 * A new array in the chosen order; the input is never mutated.
 *
 * Every order falls back to last-played, so two opponents level on the chosen
 * measure — the same name, the same number of meetings — still land in one
 * predictable place rather than wherever the loader left them.
 */
export function sortOpponents<T extends SortFields>(
  opponents: readonly T[],
  sort: OpponentSort,
): T[] {
  const sorted = [...opponents];
  switch (sort) {
    case "last-played":
      return sorted.sort(byLastPlayed);
    case "name":
      return sorted.sort((a, b) => byName(a, b) || byLastPlayed(a, b));
    case "most-played":
      return sorted.sort((a, b) => b.played - a.played || byLastPlayed(a, b));
  }
}

/* ── All together ──────────────────────────────────────────────────── */

export interface OpponentCut {
  view: OpponentView;
  /** Team page only — the picker's `opponentProgramKey`, `null` for all. */
  program: string | null;
  filters: OpponentFilters;
  sort: OpponentSort;
}

export const RESTING_OPPONENT_CUT: OpponentCut = {
  view: DEFAULT_OPPONENT_VIEW,
  program: null,
  filters: NO_OPPONENT_FILTERS,
  sort: DEFAULT_OPPONENT_SORT,
};

/**
 * The cut a page lands on, from its URL: `?facedBy=<playerId>` (once or
 * repeated) ticks those roster players in the Faced-by checklist, the way a
 * player profile's "N opponents" link opens the page already cut to them.
 *
 * Only an id the checklist offers survives — `facedByChoices` is
 * `opponentFacedByChoices` over the rows the loader sent, so a stale link, a
 * player who has met nobody yet or a hand-typed id never ticks a box the panel
 * cannot show (and could not untick). With none left this is the resting cut,
 * so a bad link lands on the plain page rather than an empty filter.
 */
export function initialOpponentCut(
  params: { facedBy?: string | readonly string[] | null },
  facedByChoices: readonly OpponentFacetChoice[],
): OpponentCut {
  const raw = params.facedBy;
  const requested =
    raw == null ? [] : typeof raw === "string" ? [raw] : [...raw];
  const offered = new Set(facedByChoices.map((choice) => choice.value));
  const facedBy = [...new Set(requested)].filter((id) => offered.has(id));
  if (facedBy.length === 0) return RESTING_OPPONENT_CUT;
  return {
    ...RESTING_OPPONENT_CUT,
    filters: { ...NO_OPPONENT_FILTERS, facedBy },
  };
}

type CutFields = ViewFields & ProgramFields & FilterFields & SortFields;

/**
 * The list a cut leaves, in the order the table draws it (sorted, then the
 * scouting-only rows grouped last — `groupScoutedLast`), plus the size of the
 * set the chip and the program leave — the "M" the filter's "N of M" reads
 * against — and how many rows each program would leave, for the picker.
 */
export function applyOpponentCut<T extends CutFields>(
  opponents: readonly T[],
  cut: OpponentCut,
): {
  visible: T[];
  inView: number;
  /** Rows under the chip and the filter, whatever program is picked. */
  acrossPrograms: number;
  /** The same, per `opponentProgramKey`; a place with none is absent. */
  byProgram: ReadonlyMap<string, number>;
} {
  const viewed = opponents.filter((opponent) =>
    matchesOpponentView(opponent, cut.view),
  );
  const filtered = viewed.filter((opponent) =>
    matchesOpponentFilters(opponent, cut.filters),
  );
  const byProgram = new Map<string, number>();
  for (const opponent of filtered) {
    const key = opponentProgramKey(opponent);
    byProgram.set(key, (byProgram.get(key) ?? 0) + 1);
  }
  const inProgram = (opponent: T) => matchesProgram(opponent, cut.program);
  return {
    visible: groupScoutedLast(
      sortOpponents(filtered.filter(inProgram), cut.sort),
    ),
    inView: viewed.filter(inProgram).length,
    acrossPrograms: filtered.length,
    byProgram,
  };
}

/* ── Pages ───────────────────────────────────────────────────────────────── */

/** Rows on a page of either table, as on Matches (`MATCHES_PAGE_SIZE`). */
export const OPPONENTS_PAGE_SIZE = 10;

/**
 * One page of the listed rows: the one asked for, or the nearest that exists.
 * `shortBy` is how many rows a last page lacks, 0 when everything fits one page.
 */
export function opponentsPage<T>(
  rows: readonly T[],
  asked: number,
): { page: number; pageRows: T[]; shortBy: number } {
  const pageCount = Math.max(1, Math.ceil(rows.length / OPPONENTS_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.floor(asked) || 1), pageCount);
  const from = (page - 1) * OPPONENTS_PAGE_SIZE;
  const pageRows = rows.slice(from, from + OPPONENTS_PAGE_SIZE);
  return {
    page,
    pageRows,
    shortBy: pageCount > 1 ? OPPONENTS_PAGE_SIZE - pageRows.length : 0,
  };
}

/* ── When a cut leaves nothing ───────────────────────────────────────────── */

const VIEW_CLAUSE: Record<OpponentView, string> = {
  all: "",
  "this-season": " this season",
  "played-3": " played 3 or more times",
  "never-beaten": " you have never beaten",
};

/**
 * The one sentence the table body shows when a chip or filter leaves no rows,
 * naming what emptied it ("No left-handed opponents with a two-handed backhand
 * this season"), and the single way back out: drop the narrowest cut that is
 * on — the filter, then the program, then the chip.
 *
 * `programLabel` names the picked program; without it the sentence leaves the
 * program out.
 */
export function emptyOpponentCut(
  cut: Pick<OpponentCut, "view" | "program" | "filters">,
  programLabel: string | null = null,
): {
  title: string;
  action: { label: string; undo: Partial<OpponentCut> };
} {
  const { view, program, filters } = cut;
  const noun =
    filters.source === "scouting"
      ? "scouted opponents"
      : filters.source === "faced"
        ? "faced opponents"
        : "opponents";
  const subject = filters.hand
    ? `${HAND_PHRASE[filters.hand].toLowerCase()} ${noun}`
    : noun;
  const backhand = filters.backhand
    ? ` with a ${BACKHAND_PHRASE[filters.backhand].toLowerCase()} backhand`
    : "";
  const from =
    program === null || programLabel === null
      ? ""
      : program === NO_PROGRAM_KEY
        ? " without a team"
        : program === UNATTACHED_KEY
          ? " who are unattached"
          : ` from ${programLabel}`;
  // A roster player is named in the strip above the table, not repeated here:
  // the sentence would run past the card on three ticks.
  const checklist = filters.facedBy.length > 0 ? " in this filter" : "";
  const title = `No ${subject}${backhand}${from}${VIEW_CLAUSE[view]}${checklist}`;

  if (hasOpponentFilters(filters)) {
    return {
      title,
      action: {
        label: "Clear filter",
        undo: { filters: NO_OPPONENT_FILTERS },
      },
    };
  }
  if (program !== null) {
    return {
      title,
      action: { label: "Show all programs", undo: { program: null } },
    };
  }
  return {
    title,
    action: {
      label: "Show all opponents",
      undo: { view: DEFAULT_OPPONENT_VIEW },
    },
  };
}

/* ── The count lines ─────────────────────────────────────────────────────── */

function count(n: number, singular: string, plural: string): string {
  return `${n} ${n === 1 ? singular : plural}`;
}

/** The personal title row's subline: "10 opponents · 31 matches · 18 won". */
export function personalOpponentsSubline(totals: {
  opponents: number;
  matches: number;
  won: number;
}): string {
  return [
    count(totals.opponents, "opponent", "opponents"),
    count(totals.matches, "match", "matches"),
    `${totals.won} won`,
  ].join(" · ");
}

/** The team title row's subline: "7 opponents · 4 programs · 23 matches". */
export function teamOpponentsSubline(totals: {
  opponents: number;
  programs: number;
  matches: number;
}): string {
  return [
    count(totals.opponents, "opponent", "opponents"),
    count(totals.programs, "program", "programs"),
    count(totals.matches, "match", "matches"),
  ].join(" · ");
}

/**
 * Either page's footer on one page of rows: "7 of 7 opponents · 18 of 23
 * matches analyzed", the second half being the analyzed line below.
 */
export function opponentsFooter(
  shown: number,
  totalOpponents: number,
  analyzedLine: string,
): string {
  return `${shown} of ${count(totalOpponents, "opponent", "opponents")} · ${analyzedLine}`;
}

/**
 * The team footer after its count, which the pager's "1–10 of 73 opponents"
 * keeps: the analyzed share, plus the matches nobody on the roster is recorded
 * as playing, when there are any — they are in none of the figures before it.
 */
export function teamAnalyzedLine(totals: {
  matches: number;
  analyzed: number;
  unattributed: number;
}): string {
  const line = `${totals.analyzed} of ${count(totals.matches, "match", "matches")} analyzed`;
  return totals.unattributed > 0
    ? `${line} · ${count(totals.unattributed, "more match", "more matches")} with no roster player`
    : line;
}

/** The personal footer after its count. */
export function personalAnalyzedLine(totals: {
  matches: number;
  analyzed: number;
  unnamed: number;
}): string {
  const line = `${totals.analyzed} of ${count(totals.matches, "match", "matches")} analyzed`;
  return totals.unnamed > 0
    ? `${line} · ${totals.unnamed} more ${totals.unnamed === 1 ? "match names" : "matches name"} no opponent`
    : line;
}
