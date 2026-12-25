/**
 * Reading a program's schedule.
 *
 * Three round trips, never N: events, then every entry under them, then the
 * matches and non-played outcomes pointing at those entries in parallel. A
 * dual has nine lines and a tournament weekend can have thirty results, so a
 * per-entry query would be a page of round trips for one screen.
 */

import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { loadMatchAnalysis } from "@/lib/data/match-analysis-server";
import {
  cleanedByFor,
  showsVerificationPending,
} from "@/lib/data/match-verification";
import { getAuthUser } from "@/lib/supabase/auth-user-server";
import { loadVerificationPending } from "@/lib/data/match-verification-server";
import { isAnalysisReady, isWorking } from "@/lib/data/match-analysis";
import {
  dualScore,
  entryPlayed,
  lineCoverageFrom,
  matchEndingFrom,
  outcomeForRound,
  outcomeForMatch,
} from "@/lib/schedule/entry-state";
import { roundRank } from "@/lib/schedule/format";
import { formatMatchDuration } from "@/lib/format/duration";
import { compareEntryOrder } from "@/lib/schedule/courts";
import type {
  EntryOutcome,
  EntryMatch,
  EventDetail,
  EventEntry,
  EventSite,
  EventKind,
  ProgramEvent,
  ScheduleRow,
  UploadQueueGroup,
} from "@/lib/schedule/types";

const EVENT_COLUMNS =
  "id, program_id, kind, name, starts_on, ends_on, starts_at_time, site, surface, host, format";

const ENTRY_COLUMNS =
  "id, event_id, discipline, slot, position, draw, seed, player_user_ids, player_labels, opponent_labels, opponent_school, opponent_program_id, forfeit";

const MATCH_COLUMNS =
  "id, event_entry_id, round, date, score, result, player2_name, source_provider, duration, cleaned_at, cleaned_by, cleaned_by_name";

const OUTCOME_COLUMNS =
  "id, entry_id, event_id, program_id, round, kind, side, actor_user_id, recorded_at";

interface DbEvent {
  id: string;
  program_id: string;
  kind: string;
  name: string;
  starts_on: string;
  ends_on: string;
  /** "HH:MM:SS" from Postgres, or null. */
  starts_at_time: string | null;
  site: string;
  surface: string | null;
  host: string | null;
  format: {
    best_of?: number;
    ad_scoring?: boolean | null;
    doubles?: { games_to?: number; ad_scoring?: boolean | null } | null;
  } | null;
}

interface DbEntry {
  id: string;
  event_id: string;
  discipline: string;
  slot: string | null;
  position: number;
  draw: string | null;
  seed: number | null;
  player_user_ids: string[] | null;
  player_labels: string[] | null;
  opponent_labels: string[] | null;
  opponent_school: string | null;
  opponent_program_id: string | null;
  forfeit: string | null;
}

interface DbEntryMatch {
  id: string;
  event_entry_id: string | null;
  round: string | null;
  /** timestamptz — a schedule result writes the event's day at noon. */
  date?: string | null;
  score: EntryMatch["score"];
  result: string | null;
  player2_name: string | null;
  source_provider?: string | null;
  /** Milliseconds, as the matches list reads it. */
  duration?: number | null;
  /** When its people's own check was saved. */
  cleaned_at?: string | null;
  cleaned_by?: string | null;
  cleaned_by_name?: string | null;
}

interface DbEntryOutcome {
  id: string;
  entry_id: string;
  event_id: string;
  program_id: string;
  round: string | null;
  kind: string;
  side: string;
  actor_user_id: string;
  recorded_at: string;
}

type ScheduleClient = Awaited<ReturnType<typeof createClient>>;
type AnalysisLoader = typeof loadMatchAnalysis;
type VerificationPendingLoader = typeof loadVerificationPending;

function toEvent(row: DbEvent): ProgramEvent {
  return {
    id: row.id,
    programId: row.program_id,
    kind: row.kind as EventKind,
    name: row.name,
    startsOn: row.starts_on,
    endsOn: row.ends_on,
    startsAtTime: row.starts_at_time ? row.starts_at_time.slice(0, 5) : null,
    site: row.site as EventSite,
    surface: row.surface,
    host: row.host,
    format: {
      bestOf: row.format?.best_of ?? 3,
      // `?? null`, never `?? false`. The vision pipeline refuses a job without
      // an answer here, and a false default is a wrong answer that looks real.
      adScoring: row.format?.ad_scoring ?? null,
      // Only the two lengths a builder writes; anything else reads as unset.
      doubles:
        row.format?.doubles?.games_to === 6 ||
        row.format?.doubles?.games_to === 8
          ? {
              gamesTo: row.format.doubles.games_to,
              // `?? null`, never `?? false` — see `adScoring` above.
              adScoring: row.format.doubles.ad_scoring ?? null,
            }
          : null,
    },
  };
}

/**
 * One program's schedule, as everything below reads it.
 *
 * `events` is newest first — the schedule page's own reading order. A surface
 * that asks its questions forwards in time reverses this list rather than
 * ordering `program_events` a second way; two orderings of one table that have
 * to agree are two chances to disagree.
 */
export interface ProgramSchedule {
  events: ProgramEvent[];
  entriesByEvent: Map<string, EventEntry[]>;
}

/**
 * Everything one program's schedule needs, in three reads.
 *
 * Returns events oldest-last, entries keyed to them, and the matches those
 * entries have produced with their analysis state resolved.
 *
 * **Uncached on purpose.** It has two shapes — the whole program, and one
 * event — and each is memoised where it is read: `getProgramSchedule` and
 * `getEventDetail` below. Memoisation used to sit on the exported *derived*
 * functions instead, one `cache()` per wrapper over this one uncached
 * function, which dedupes nothing: React's `cache` keys on the wrapped
 * function's identity, so two wrappers are two caches, and Team Home — reading
 * through both — paid for the whole read twice in one render.
 */
async function readSchedule(
  programId: string,
  eventId?: string,
): Promise<ProgramSchedule> {
  const [supabase, viewer] = await Promise.all([createClient(), getAuthUser()]);
  // The signed-in reader's own client, so "Verification pending" is asked
  // with their rights (`match_label_states`), never the service role's.
  return readScheduleWithClient(
    supabase,
    programId,
    eventId,
    loadMatchAnalysis,
    loadVerificationPending,
    viewer?.id,
  );
}

/**
 * Testable core of the cached server read; callers should use the exports below.
 *
 * `pendingLoader` is passed only where `supabase` is the reader's own client
 * (`readSchedule`): without it every match reads as not pending, which is
 * what the service-role callers get.
 */
export async function readScheduleWithClient(
  supabase: ScheduleClient,
  programId: string,
  eventId?: string,
  analysisLoader: AnalysisLoader = loadMatchAnalysis,
  pendingLoader?: VerificationPendingLoader,
  /** Who is reading, so their own check says "you". */
  viewerId?: string,
): Promise<ProgramSchedule> {
  let eventQuery = supabase
    .from("program_events")
    .select(EVENT_COLUMNS)
    .eq("program_id", programId)
    .order("starts_on", { ascending: false });

  if (eventId) eventQuery = eventQuery.eq("id", eventId);

  const { data: eventRows, error: eventError } = await eventQuery;
  if (eventError)
    throw new Error("Could not load schedule", { cause: eventError });
  const events = ((eventRows ?? []) as DbEvent[]).map(toEvent);
  if (events.length === 0) {
    return { events, entriesByEvent: new Map() };
  }

  const { data: entryRows, error: entryError } = await supabase
    .from("program_event_entries")
    .select(ENTRY_COLUMNS)
    .eq("program_id", programId)
    .in(
      "event_id",
      events.map((event) => event.id),
    )
    .order("position", { ascending: true });

  if (entryError)
    throw new Error("Could not load schedule entries", { cause: entryError });
  const entries = (entryRows ?? []) as DbEntry[];

  const entryIds = entries.map((entry) => entry.id);
  const eventIds = events.map((event) => event.id);
  const [
    { data: matchRows, error: matchError },
    { data: outcomeRows, error: outcomeError },
  ] = entries.length
    ? await Promise.all([
        supabase
          .from("matches")
          .select(MATCH_COLUMNS)
          .eq("program_id", programId)
          .in("event_entry_id", entryIds),
        supabase
          .from("program_event_outcomes")
          .select(OUTCOME_COLUMNS)
          .eq("program_id", programId)
          .in("event_id", eventIds)
          .in("entry_id", entryIds),
      ])
    : [
        { data: [] as DbEntryMatch[], error: null },
        { data: [] as DbEntryOutcome[], error: null },
      ];

  if (matchError)
    throw new Error("Could not load schedule results", { cause: matchError });
  if (outcomeError)
    throw new Error("Could not load schedule outcomes", {
      cause: outcomeError,
    });
  const matches = (matchRows ?? []) as DbEntryMatch[];
  const outcomes = (outcomeRows ?? []) as DbEntryOutcome[];

  // `reap: true` is deliberately NOT passed. It is a write, and it belongs to
  // the surfaces that draw a progress bar big enough for a frozen one to
  // mislead — the matches list and match detail. These draw a dot.
  const matchIds = matches.map((match) => match.id);
  const [jobs, pending] = await Promise.all([
    analysisLoader(supabase, matchIds),
    pendingLoader
      ? pendingLoader(supabase, matchIds)
      : Promise.resolve(new Set<string>()),
  ]);

  const matchesByEntry = new Map<string, EntryMatch[]>();
  for (const match of matches) {
    if (!match.event_entry_id) continue;
    const analysis = jobs.get(match.id);
    const entryMatch: EntryMatch = {
      id: match.id,
      round: match.round,
      date: match.date ?? null,
      // No job row means nobody ever sent video: scored by hand, which is what
      // an event line is until somebody uploads one.
      status: analysis?.status ?? "manual",
      score: match.score,
      ending: matchEndingFrom(match.result),
      opponentLabels: match.player2_name ? [match.player2_name] : [],
      hasVideo: analysis !== undefined,
      // The matches list's own formatter, so both drawers print one length.
      duration: formatMatchDuration(match.duration) || null,
      sourceProvider: match.source_provider ?? null,
      jobId: analysis?.jobId ?? null,
      ...(analysis?.uploadedByOther && { uploadedByOther: true }),
      updatedAt: analysis?.updatedAt ?? null,
      jobReference: analysis?.jobReference ?? null,
      uploadPercent: analysis?.uploadPercent ?? null,
      failNote: analysis?.failNote ?? null,
      recovery: analysis?.recovery ?? null,
      note: analysis?.note ?? null,
      errorCode: analysis?.errorCode ?? null,
      attemptsUsed: analysis?.attemptsUsed ?? null,
      // `match_label_states` never answers for a verified match, so a
      // pending id is an unverified one.
      verificationPending: showsVerificationPending({
        verification: null,
        pending: pending.has(match.id),
        analysis,
      }),
      checkedBy: cleanedByFor(match, viewerId),
    };
    const list = matchesByEntry.get(match.event_entry_id);
    if (list) list.push(entryMatch);
    else matchesByEntry.set(match.event_entry_id, [entryMatch]);
  }

  // Keep association at the same event + entry grain as the database's
  // composite foreign key. This also makes a malformed/mock row fail closed.
  const eventByEntryId = new Map(entries.map((e) => [e.id, e.event_id]));
  const outcomesByEntry = new Map<string, EntryOutcome[]>();
  for (const outcome of outcomes) {
    if (
      eventByEntryId.get(outcome.entry_id) !== outcome.event_id ||
      outcome.program_id !== programId
    )
      continue;
    const entryOutcome: EntryOutcome = {
      id: outcome.id,
      round: outcome.round,
      kind: outcome.kind as EntryOutcome["kind"],
      side: outcome.side as EntryOutcome["side"],
      actorUserId: outcome.actor_user_id,
      recordedAt: outcome.recorded_at,
    };
    const list = outcomesByEntry.get(outcome.entry_id);
    if (list) list.push(entryOutcome);
    else outcomesByEntry.set(outcome.entry_id, [entryOutcome]);
  }

  const entriesByEvent = new Map<string, EventEntry[]>();
  for (const row of entries) {
    const entry: EventEntry = {
      id: row.id,
      eventId: row.event_id,
      discipline: row.discipline as EventEntry["discipline"],
      slot: row.slot,
      position: row.position,
      draw: row.draw,
      seed: row.seed,
      playerUserIds: row.player_user_ids ?? [],
      playerLabels: row.player_labels ?? [],
      opponentLabels: row.opponent_labels ?? [],
      opponentSchool: row.opponent_school,
      opponentProgramId: row.opponent_program_id,
      forfeit: (row.forfeit as EventEntry["forfeit"]) ?? null,
      // Sorted by the round ladder: `matches` has no created_at, so without
      // this a tournament run renders in whatever order Postgres returned.
      matches: (matchesByEntry.get(row.id) ?? []).sort(
        (a, b) => roundRank(a.round) - roundRank(b.round),
      ),
      outcomes: (outcomesByEntry.get(row.id) ?? []).sort(
        (a, b) => roundRank(a.round) - roundRank(b.round),
      ),
    };
    const list = entriesByEvent.get(row.event_id);
    if (list) list.push(entry);
    else entriesByEvent.set(row.event_id, [entry]);
  }

  // The `.order("position")` above is the query's own ordering and is not
  // enough on its own: a dual's court order is its slot, and `position` is a
  // stored integer that can disagree with it (see `courts.ts`). Sorting here
  // means every surface that reads these lists — the event page, the rail, the
  // pinned bar — inherits one answer instead of each re-deciding.
  for (const list of entriesByEvent.values()) {
    list.sort(compareEntryOrder);
  }

  return { events, entriesByEvent };
}

/**
 * One program's whole schedule, read once per request.
 *
 * **The memoisation lives here, on the read, and nowhere above it.** Every
 * surface that wants the schedule — the schedule page's rows, the upload
 * queue, Team Home's KPI strip and weekend dual — derives from this one call,
 * so React's per-request `cache` has a single key to hit and two readers on one
 * render cost one set of round trips rather than two. Wrapping the derived
 * functions below instead is what made a Team Home render with a dual in range
 * cost 19 round trips where it now costs 14.
 *
 * `getUploadQueue` is therefore a plain async function —
 * pure mapping over this one await. A second `cache()` layer over a shared one
 * only invites the question of which is doing the work.
 */
export const getProgramSchedule = cache(async function getProgramSchedule(
  programId: string,
): Promise<ProgramSchedule> {
  return readSchedule(programId);
});

/**
 * The schedule page's rows, newest event first.
 *
 * Pure, over a schedule already read, so a caller holding one can have the rows
 * without a second trip — and so this mapping can be tested without a database.
 */
export function scheduleRowsFrom({
  events,
  entriesByEvent,
}: ProgramSchedule): ScheduleRow[] {
  return events.map((event) => {
    const entries = entriesByEvent.get(event.id) ?? [];
    const played = entries.filter(entryPlayed).length;
    const working = entries.reduce(
      (count, entry) =>
        count + entry.matches.filter((match) => isWorking(match.status)).length,
      0,
    );

    const score = event.kind === "dual" ? dualScore(entries) : null;

    return {
      id: event.id,
      kind: event.kind,
      name: event.name,
      startsOn: event.startsOn,
      endsOn: event.endsOn,
      site: event.site,
      entryCount: entries.length,
      playedCount: played,
      workingCount: working,
      // Only once every line is in. A partial dual score printed as final is a
      // result the page invented.
      teamScore: score?.decided ? { us: score.us, them: score.them } : null,
    };
  });
}

/** How one decided dual went. There is no third mark, and no third glyph. */
export type DualResult = "won" | "lost";

/**
 * The three figures the schedule page's season block draws.
 *
 * Structured, never pre-formatted. The block's en dash, its `·` separators and
 * its `tabularNumerals()` treatment are the component's business; this side
 * owes it numbers it can render without parsing anything back out —
 * "3–1 in duals · 31 of 36 lines analyzed" is `dualRecord` and `lines`, in
 * that order, with the component's own punctuation between them.
 */
export interface SeasonSummary {
  /**
   * One mark per decided dual, OLDEST FIRST.
   *
   * Reversed out of `events`, which arrives newest-first — the reversal
   * `ProgramSchedule`'s own doc comment asks a forwards-in-time surface to do,
   * rather than ordering `program_events` a second way. A form strip reads
   * left to right through the season, so the first mark is the first dual.
   *
   * Only DECIDED duals appear. An undecided one has no mark at all rather than
   * a third state: the same gate `scheduleRowsFrom` puts on `teamScore` and
   * `opponentDualHistory` puts on its tally, for the same reason — a partial
   * dual has no result yet, and a mark is a claim that it does.
   */
  form: DualResult[];
  /**
   * Duals won and lost. Counted OFF `form`, so the marks and the record are
   * one fact counted once and cannot disagree on screen.
   *
   * `won + lost` can therefore be less than the decided duals played: a dual
   * whose lines split level is decided and has no winner, so it takes neither
   * a mark nor a column — exactly how `opponentDualHistory` lets `played`
   * exceed `us + them`. Seven points make that unreachable on a full ITA card;
   * a short card (four singles, no doubles) reaches it.
   */
  dualRecord: { won: number; lost: number };
  /** Lines with a report, over lines that could have one. */
  lines: { analyzed: number; total: number };
}

/**
 * The season block's figures, over a schedule already read.
 *
 * Pure, and exported beside `scheduleRowsFrom` for that function's own stated
 * reason — so this mapping can be tested without a database.
 *
 * ── What counts where ───────────────────────────────────────────────────────
 * **Tournaments are out of the record and the form, and in the lines count.**
 * The figure says "in duals", and a bracket has no team-vs-team result to fold
 * into a dual tally — the same skip `opponentDualHistory` makes, in the same
 * words. Its lines are still lines: coverage is about video work done against
 * video work owed, and a tournament weekend is most of a season's of both.
 *
 * **A line is a match, with a floor of one.** Deliberately the arithmetic
 * `getUploadQueue` below already uses — `Math.max(1, entry.matches.length)`
 * over non-forfeited entries. On a dual the two readings agree (one match per
 * line); on a tournament an entry is a whole run, and counting the run as one
 * line would call a five-round entry analyzed off a single round's report. The
 * queue's total and this total are about the same set of lines because they are
 * the same expression; two spellings are two chances for the page to say a
 * coach has nothing left to upload and 24 of 30 lines analyzed at once.
 *
 * **Forfeits are out of both halves**, again as the queue has it: a forfeited
 * line has no match to film, so leaving it in the denominator would hold a
 * fully covered dual at 8 of 9 forever, describing completed work as
 * outstanding.
 *
 * **Analyzed means `isAnalysisReady`** — "there is a report to read".
 * Explicitly none of the in-flight family: `isInFlight`, `isWorking` and
 * `isLiveUpdating` all answer "is this row still going to change", which is a
 * different question with a different answer on every unfinished line, and
 * every one of them would count a job still queued as analyzed. Nor
 * `matchState`'s `ready`, which adds `&& hasVideo` because it is deciding what
 * a line is waiting for in the VIDEO pipeline; a match imported complete from
 * a file has statistics and no job, and is analyzed by any honest reading.
 */
export function seasonSummaryFrom({
  events,
  entriesByEvent,
}: ProgramSchedule): SeasonSummary {
  const form: DualResult[] = [];
  let analyzed = 0;
  let total = 0;

  for (const event of [...events].reverse()) {
    const entries = entriesByEvent.get(event.id) ?? [];

    if (event.kind === "dual") {
      const score = dualScore(entries);
      // Level and decided is a real outcome and not a mark — see `dualRecord`.
      if (score.decided && score.us > score.them) form.push("won");
      else if (score.decided && score.them > score.us) form.push("lost");
    }

    const coverage = lineCoverageFrom(entries);
    total += coverage.total;
    analyzed += coverage.analyzed;
  }

  return {
    form,
    dualRecord: {
      won: form.filter((result) => result === "won").length,
      lost: form.filter((result) => result === "lost").length,
    },
    lines: { analyzed, total },
  };
}

/** Did this entry produce any match at all? Distinguishes "unplayed" from "filmed". */
function hasAnyMatch(all: EventEntry[], entryId: string): boolean {
  return (all.find((entry) => entry.id === entryId)?.matches.length ?? 0) > 0;
}

/**
 * One event off a schedule already read, or null when it is not in it.
 *
 * The `programId` check the query does is done by the read that produced
 * `schedule`: an event that is not this program's is not in this list.
 */
export function eventDetailFrom(
  { events, entriesByEvent }: ProgramSchedule,
  eventId: string,
): EventDetail | null {
  const event = events.find((candidate) => candidate.id === eventId);
  if (!event) return null;
  return { event, entries: entriesByEvent.get(event.id) ?? [] };
}

/**
 * One event and its entries, or null when it is not this program's.
 *
 * Reads the one event rather than the season, and stays that way: the event
 * page is the only caller, and making a single event's page pull every entry
 * and every match the program has ever recorded would pay Team Home's
 * economies with the event page's rows. A caller that already holds a
 * `ProgramSchedule` should use `eventDetailFrom` above and add no read at all.
 *
 * `cache()` sits directly on its read for the same reason
 * `getProgramSchedule`'s does — the memo has to be on the thing that costs
 * round trips, not on a wrapper over it.
 */
export const getEventDetail = cache(async function getEventDetail(
  programId: string,
  eventId: string,
): Promise<EventDetail | null> {
  return eventDetailFrom(await readSchedule(programId, eventId), eventId);
});

/**
 * Every line in the program that has no video yet, grouped by event.
 *
 * This is the whole answer to "what needs me": the upload wizard's first step
 * is this list and nothing else.
 */
export async function getUploadQueue(
  programId: string,
): Promise<UploadQueueGroup[]> {
  return uploadQueueFrom(await getProgramSchedule(programId));
}

/** Pure upload-queue projection over the shared, workspace-scoped read. */
export function uploadQueueFrom({
  events,
  entriesByEvent,
}: ProgramSchedule): UploadQueueGroup[] {
  return events
    .map((event) => {
      const all = entriesByEvent.get(event.id) ?? [];

      // Filtered per MATCH, not per entry. A tournament entry is a whole run,
      // so dropping the entry as soon as any one round had video hid the other
      // rounds entirely — a coach who filmed R32 could no longer reach Q1.
      // A forfeited line has no match to film, so it is out of the queue and
      // out of both counts. Filtered once, up here, rather than twice: the
      // waiting list and the totals have to be about the same set of lines,
      // and two filters are two chances for them to stop being.
      const nonForfeited = all.filter(
        (entry) => outcomeForRound(entry, null) === null,
      );

      const waiting = nonForfeited
        .map((entry) => ({
          ...entry,
          matches: entry.matches.filter(
            (match) =>
              !match.hasVideo && outcomeForMatch(entry, match) === null,
          ),
        }))
        .filter(
          (entry) =>
            entry.matches.length > 0 ||
            (!hasAnyMatch(all, entry.id) && !entry.outcomes?.length),
        );

      const withVideo = nonForfeited.reduce(
        (count, entry) =>
          count +
          entry.matches.filter(
            (match) => match.hasVideo && outcomeForMatch(entry, match) === null,
          ).length,
        0,
      );
      const total = lineCoverageFrom(nonForfeited).total;

      return { event, entries: waiting, withVideo, total };
    })
    .filter((group) => group.entries.length > 0);
}

/**
 * What the schedule's drawer prints under an opponent's name — the program
 * record behind a dual, where the event resolved one (design `Tc2`: "program
 * mark + conference").
 *
 * Read off `programs`, which any signed-in reader can select for college rows
 * (the public directory) and only members can for a custom org. An opponent
 * the policy withholds simply has no line — which is also what an unlisted
 * school typed by hand gets, since it has no `opponent_program_id` at all.
 * Keyed by program id so a caller can look one up off an entry's
 * `opponentProgramId` without a second walk.
 *
 * A plain function, and deliberately NOT folded into `readSchedule`: the
 * schedule page is the only surface that prints the conference, and Team Home
 * reads the same `getProgramSchedule` — a fourth round trip in there would be
 * paid on every render of a page that never shows the result.
 */
export interface OpponentProgram {
  id: string;
  conference: string | null;
  division: string | null;
}

export async function getOpponentPrograms(
  programIds: readonly (string | null | undefined)[],
): Promise<Record<string, OpponentProgram>> {
  const ids = [
    ...new Set(programIds.filter((id): id is string => Boolean(id))),
  ];
  if (ids.length === 0) return {};

  const supabase = await createClient();
  const { data } = await supabase
    .from("programs")
    .select("id, conference, division")
    .in("id", ids);

  const programs: Record<string, OpponentProgram> = {};
  for (const row of (data ?? []) as OpponentProgram[]) {
    programs[row.id] = {
      id: row.id,
      conference: row.conference,
      division: row.division,
    };
  }
  return programs;
}

/** `programs.program_key` and school name, by id, for a dual's opponents. */
export async function programNamesFor(
  ids: string[],
): Promise<Map<string, { key: string; school: string }>> {
  const map = new Map<string, { key: string; school: string }>();
  const unique = [...new Set(ids)];
  if (unique.length === 0) return map;
  const supabase = await createClient();
  const { data } = await supabase
    .from("programs")
    .select("id, program_key, school_name")
    .in("id", unique);
  for (const row of (data ?? []) as {
    id: string;
    program_key: string;
    school_name: string;
  }[]) {
    map.set(row.id, { key: row.program_key, school: row.school_name });
  }
  return map;
}
