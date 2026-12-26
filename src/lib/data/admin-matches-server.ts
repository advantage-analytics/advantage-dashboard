import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { requireAdminOrNotFound } from "@/lib/services/programs/admin-guard";
import { isFresh, loadNavSeen, type SeenState } from "@/lib/admin/seen-server";
import { UUID_RE } from "@/lib/admin/validation";
import { readAllPages } from "@/lib/data/admin-range-read";
import {
  DEFAULT_BANDS,
  rowToBandSettings,
  type BandSettings,
  type BandSettingsDbRow,
} from "@/lib/data/viz-bands";
import { BAND_COLUMNS } from "@/lib/data/viz-bands-write";
import { errorSplitJudged } from "@/lib/data/error-split";
import { loadMatchDetail } from "@/lib/data/match-detail-server";
import {
  analysisFor,
  loadMatchAnalysis,
  OWN_JOB_COLUMNS,
  type OwnJobRow,
} from "@/lib/data/match-analysis-server";
import {
  isAnalysisFailed,
  isInFlight,
  matchListGroup,
  withStatsPublished,
  type MatchAnalysis,
} from "@/lib/data/match-analysis";
import { scoreWinner, type MatchScore } from "@/lib/data/match-utils";
import {
  cleanedByFor,
  verificationFor,
  type CleanedBy,
  type MatchVerification,
} from "@/lib/data/match-verification";
import { programDisplayName } from "@/lib/data/programs-server";
import { PROGRAM_CRESTS_BUCKET } from "@/lib/data/teams-server";
import { getMatchViews30d } from "@/lib/services/posthog/match-views-server";
import { playedSets, type ScoreLineSet } from "@/lib/ui/score-format";
import {
  jobVideoSeconds,
  type JobVideoSpan,
} from "@/lib/services/labels/video-seconds";
import {
  adminRowWon,
  labelJobIdFor,
  type AdminLabelState,
  type LabelJobCandidate,
} from "@/lib/data/admin-match-progress";
import {
  ADMIN_TEAM_LATEST_MATCHES,
  adminTeamLatestMatches,
  compareNewestUpload,
  newestUploads,
  type AdminTeamLatestMatch,
  type AdminTeamMatchBucket,
} from "@/lib/data/admin-team-links";

/**
 * Admin › Matches — every match on Advantage, personal and team, through the
 * service-role client. Every export re-runs `requireAdminOrNotFound()` (or is
 * handed an admin id by a caller that did), as every admin loader does.
 *
 * ## When a match was "uploaded"
 *
 * `matches` has no `created_at`. The moment a match arrived is the earliest of
 * what its upload left behind: its first `processing_jobs.created_at` (a
 * video) or its `match_files.uploaded_at` (a SwingVision import). An admin
 * console entry leaves one of those too — its own submission ledger,
 * `admin_upload_submission_items`, is private even to the service role. A match
 * with none of those — a hand-scored one, or a legacy import whose file row
 * is gone — falls back to when its statistics were written
 * (`match_stats.created_at`), which is when the import ran. A match with none
 * of the three has no known moment and prints "—"; it sorts last, by its match
 * day.
 */

/** The newest this many matches are loaded; the page says so past it. */
export const ADMIN_MATCHES_CAP = 2000;

/** The page's filter buckets — the view pills. */
export type AdminMatchBucket = AdminTeamMatchBucket;

export type AdminMatchWorkspace =
  | {
      kind: "team";
      programId: string;
      name: string;
      crestUrl: string | null;
      shortCode: string | null;
    }
  | { kind: "personal" };

export interface AdminMatchRow {
  id: string;
  /** The uploader's side ("Player"), then the other. */
  player: string;
  opponent: string;
  /** From the player's seat; null when the score does not decide it. */
  won: boolean | null;
  /** Played sets, player-first. Empty while there is no score yet. */
  sets: ScoreLineSet[];
  workspace: AdminMatchWorkspace;
  /** `matches.tournament_name`, or null. */
  event: string | null;
  /** ISO moment, or null when nothing recorded one (see the file header). */
  uploadedAt: string | null;
  /** Pageviews over 30 days, admins excluded; null when unmeasured. */
  views: number | null;
  analysis: MatchAnalysis;
  verification: MatchVerification | null;
  /** Its own people checked it, with nothing left (`matches.cleaned_at`). */
  checkedBy: CleanedBy;
  bucket: AdminMatchBucket;
  /** New since this admin last looked. */
  fresh: boolean;
  /** The label console for this match, or the Labels list, or null. */
  labelHref: string | null;
  /**
   * Seconds of match video the analysis job covers — its trimmed span, else
   * what was billed, as the pay report counts it (`jobVideoSeconds`). Null
   * when the match has no video (no processing job).
   */
  videoSeconds: number | null;
  /** The failed job "Resubmit" retries; null outside the `failed` bucket. */
  failedJobId: string | null;
  /**
   * The job "Label this match" seeds a session on: the newest completed
   * Advantage Intelligence job with a results file, else null
   * (`labelJobIdFor`). Not limited by the label queue's cut-off.
   */
  labelJobId: string | null;
  // The moments `matchProgressSteps()` (admin-match-progress.ts) reads, with
  // `uploadedAt` and `analysis` above. All from the analysis job — the one
  // `analysis` describes — and read in the list's batched reads.
  /** `processing_jobs.submitted_at`, or null. */
  sentForAnalysisAt: string | null;
  /** `processing_jobs.completed_at`, or null. */
  resultsLandedAt: string | null;
  /** The match's own label session's status (never a practice copy). */
  labelState: AdminLabelState | null;
  /**
   * When that session was published: its `completed_at` while complete, else
   * its `published_at` (a sent-back session keeps it). Null with no session.
   */
  labelPublishedAt: string | null;
  /** That session's `checked_at`, or null. */
  labelCheckedAt: string | null;
  /** `matches.verified_at` while the match is verified, else null. */
  verifiedAt: string | null;
}

export interface AdminMatchesResult {
  rows: AdminMatchRow[];
  /** Every match on Advantage, which may exceed `rows.length` past the cap. */
  total: number;
  /** False when PostHog is unconfigured or did not answer. */
  viewsMeasured: boolean;
}

interface DbListMatch {
  id: string;
  player1_id: string | null;
  player2_id: string | null;
  player1_name: string | null;
  player2_name: string | null;
  created_by: string | null;
  program_id: string | null;
  tournament_name: string | null;
  date: string | null;
  score: MatchScore | null;
  source_provider: string | null;
  verified: boolean | null;
  verified_at: string | null;
  cleaned_at: string | null;
  cleaned_by: string | null;
  cleaned_by_name: string | null;
}

/** The job columns the list reads beyond `OWN_JOB_COLUMNS`. */
const LIST_JOB_COLUMNS = "start_time_seconds, end_time_seconds, provider";

/** The upload-moment reads, by table (`FileMoment`, `StatsMoment`). */
const FILE_COLUMNS = "match_id, uploaded_at";
const STATS_COLUMNS = "match_id, created_at";

const LIST_COLUMNS =
  "id, player1_id, player2_id, player1_name, player2_name, created_by, program_id, tournament_name, date, score, source_provider, verified, verified_at, cleaned_at, cleaned_by, cleaned_by_name";

/** The seen-store key for one match row. */
export function matchSeenKey(matchId: string): string {
  return `match:${matchId}`;
}

function chunks<T>(items: T[], size = 100): T[][] {
  const out: T[][] = [];
  for (let offset = 0; offset < items.length; offset += size) {
    out.push(items.slice(offset, offset + size));
  }
  return out;
}

/** `select … where key in ids`, chunked so the URL stays short. */
async function readByIds<T>(
  db: SupabaseClient,
  table: string,
  columns: string,
  key: string,
  ids: string[],
): Promise<T[]> {
  const unique = [...new Set(ids)];
  const pages = await Promise.all(
    chunks(unique).map((chunk) =>
      readAllPages<T>(
        db.from(table).select(columns).in(key, chunk).order(key).returns<T[]>(),
        `${table} read failed`,
      ),
    ),
  );
  return pages.flat();
}

function earlier(a: string | null | undefined, b: string | null | undefined) {
  if (!a) return b ?? null;
  if (!b) return a;
  return Date.parse(a) <= Date.parse(b) ? a : b;
}

/** The job columns the list reads beyond the upload moment. */
interface JobFacts extends LabelJobCandidate, JobVideoSpan {
  id: string;
  match_id: string;
  created_at: string;
  submitted_at: string | null;
  completed_at: string | null;
}

/**
 * When each match was uploaded (file header), plus which have statistics —
 * the stats read answers both questions — and every job row by id, for the
 * progress moments and the video's length, and the job each match can be
 * labelled on (`labelJobIdFor`), all from the one job read.
 */
async function uploadMoments(
  db: SupabaseClient,
  ids: string[],
): Promise<UploadMoments> {
  const [jobs, files, stats] = await Promise.all([
    readByIds<JobFacts>(
      db,
      "processing_jobs",
      "id, match_id, created_at, submitted_at, completed_at, start_time_seconds, end_time_seconds, billable_seconds, provider, status, results_object_key",
      "match_id",
      ids,
    ),
    readByIds<FileMoment>(db, "match_files", FILE_COLUMNS, "match_id", ids),
    readByIds<StatsMoment>(db, "match_stats", STATS_COLUMNS, "match_id", ids),
  ]);
  return momentsFrom(jobs, files, stats);
}

interface FileMoment {
  match_id: string;
  uploaded_at: string | null;
}
interface StatsMoment {
  match_id: string;
  created_at: string | null;
}
interface UploadMoments {
  uploadedAt: Map<string, string>;
  withStats: Set<string>;
  jobs: Map<string, JobFacts>;
  newestJob: Map<string, JobFacts>;
  labelJob: Map<string, string>;
}

/** `uploadMoments`, from rows already read. */
function momentsFrom(
  jobs: readonly JobFacts[],
  files: readonly FileMoment[],
  stats: readonly StatsMoment[],
): UploadMoments {
  const primary = new Map<string, string>();
  const note = (id: string, at: string | null | undefined) => {
    const next = earlier(primary.get(id), at);
    if (next) primary.set(id, next);
  };
  for (const row of jobs) note(row.match_id, row.created_at);
  for (const row of files) note(row.match_id, row.uploaded_at);

  const statsAt = new Map<string, string>();
  const withStats = new Set<string>();
  for (const row of stats) {
    withStats.add(row.match_id);
    const next = earlier(statsAt.get(row.match_id), row.created_at);
    if (next) statsAt.set(row.match_id, next);
  }

  const uploadedAt = new Map(primary);
  for (const [id, at] of statsAt) {
    if (!uploadedAt.has(id)) uploadedAt.set(id, at);
  }
  const newestJob = new Map<string, JobFacts>();
  const jobsByMatch = new Map<string, JobFacts[]>();
  for (const job of jobs) {
    const held = newestJob.get(job.match_id);
    if (!held || Date.parse(job.created_at) > Date.parse(held.created_at)) {
      newestJob.set(job.match_id, job);
    }
    const list = jobsByMatch.get(job.match_id);
    if (list) list.push(job);
    else jobsByMatch.set(job.match_id, [job]);
  }
  const labelJob = new Map<string, string>();
  for (const [matchId, matchJobs] of jobsByMatch) {
    const jobId = labelJobIdFor(matchJobs);
    if (jobId) labelJob.set(matchId, jobId);
  }
  return {
    uploadedAt,
    withStats,
    jobs: new Map(jobs.map((job) => [job.id, job])),
    newestJob,
    labelJob,
  };
}

/** Score sets as stored, player1-first. */
function storedSets(score: MatchScore | null): ScoreLineSet[] {
  const p1 = score?.player1 ?? [];
  const p2 = score?.player2 ?? [];
  const t1 = score?.player1_tiebreaks ?? [];
  const t2 = score?.player2_tiebreaks ?? [];
  return p1.map((games, i) => ({
    player1: games,
    player2: p2[i] ?? 0,
    player1Tiebreak: t1[i] ?? null,
    player2Tiebreak: t2[i] ?? null,
  }));
}

/**
 * Which seat is the "Player" on an admin row: the uploader's, when they sit
 * in seat two, else seat one — the seat every upload path writes the athlete
 * into (a personal player's own login, a program's roster player).
 */
function playerSeat(
  row: Pick<DbListMatch, "created_by" | "player2_id">,
): "player1" | "player2" {
  return row.created_by && row.created_by === row.player2_id
    ? "player2"
    : "player1";
}

function bucketFor(analysis: MatchAnalysis): AdminMatchBucket {
  const { status } = analysis;
  if (status === "uploading" || status === "uploaded") return "uploading";
  if (isInFlight(status)) return "analyzing";
  if (matchListGroup(analysis) === "Failed") return "failed";
  return "settled";
}

interface LabelSessionFacts {
  id: string;
  status: AdminLabelState | null;
  /** `completed_at` while complete, else `published_at` (a sent-back one). */
  publishedAt: string | null;
  /** `checked_at`. */
  checkedAt: string | null;
}

interface LabelSessionRow {
  id: string;
  match_id: string;
  kind: string | null;
  status: string | null;
  created_at: string;
  completed_at: string | null;
  published_at: string | null;
  checked_at: string | null;
}

const SESSION_COLUMNS =
  "id, match_id, kind, status, created_at, completed_at, published_at, checked_at";
/**
 * The publish-check stamps of a session: a `complete` one's latest publish
 * (`completed_at`), else its first (`published_at`, kept while it is sent
 * back), and the admin's check.
 */
function publishCheckOf(row: LabelSessionRow) {
  const complete = row.status === "complete";
  return {
    publishedAt: complete ? row.completed_at : row.published_at,
    checkedAt: row.checked_at,
  };
}

/** Latest label session per match, an analyst's ahead of a player's own. */
async function labelSessions(
  db: SupabaseClient,
  ids: string[],
): Promise<Map<string, LabelSessionFacts>> {
  const rows = await readByIds<LabelSessionRow>(
    db,
    "label_sessions",
    SESSION_COLUMNS,
    "match_id",
    ids,
  );
  return bestLabelSessions(rows);
}

/** `labelSessions`, from rows already read. */
function bestLabelSessions(
  rows: readonly LabelSessionRow[],
): Map<string, LabelSessionFacts> {
  const best = new Map<string, LabelSessionRow>();
  const rank = (kind: string | null) => (kind === "analyst" ? 1 : 0);
  for (const row of rows) {
    // A practice copy is never the match's session ("Open in Labels").
    if (row.kind === "practice") continue;
    const held = best.get(row.match_id);
    if (
      !held ||
      rank(row.kind) > rank(held.kind) ||
      (rank(row.kind) === rank(held.kind) &&
        Date.parse(row.created_at) > Date.parse(held.created_at))
    ) {
      best.set(row.match_id, row);
    }
  }
  return new Map(
    [...best].map(([matchId, row]) => [
      matchId,
      { id: row.id, status: labelStateOf(row.status), ...publishCheckOf(row) },
    ]),
  );
}

function labelStateOf(status: string | null): AdminLabelState | null {
  return status === "labelling" ||
    status === "submitted" ||
    status === "complete"
    ? status
    : null;
}

/**
 * Where "Open in Labels" goes: the match's label session when one exists;
 * the Labels list (where "Start labelling" lives) for an analysed video match
 * with none yet; nowhere for a match there is nothing to label on.
 */
function labelHrefFor(
  sessionId: string | undefined,
  sourceProvider: string | null,
  analysis: MatchAnalysis,
): string | null {
  if (sessionId) return `/admin/labels/${sessionId}`;
  if (
    sourceProvider === "splitstep" &&
    !isInFlight(analysis.status) &&
    !isAnalysisFailed(analysis.status) &&
    analysis.status !== "cancelled"
  ) {
    return "/admin/labels";
  }
  return null;
}

const WORKSPACE_COLUMNS = "id, school_name, school_abbrev, team, crest_path";

interface WorkspaceRow {
  id: string;
  school_name: string | null;
  school_abbrev: string | null;
  team: string | null;
  crest_path: string | null;
}

function workspaceOf(
  db: SupabaseClient,
  program: WorkspaceRow,
): AdminMatchWorkspace {
  return {
    kind: "team",
    programId: program.id,
    name: programDisplayName(program.school_name ?? "Team", program.team),
    crestUrl: program.crest_path
      ? db.storage.from(PROGRAM_CRESTS_BUCKET).getPublicUrl(program.crest_path)
          .data.publicUrl
      : null,
    shortCode: program.school_abbrev,
  };
}

async function workspaces(
  db: SupabaseClient,
  programIds: string[],
): Promise<Map<string, AdminMatchWorkspace>> {
  const programs = await readByIds<WorkspaceRow>(
    db,
    "programs",
    WORKSPACE_COLUMNS,
    "id",
    programIds,
  );
  return new Map(
    programs.map((program) => [program.id, workspaceOf(db, program)]),
  );
}

/** Analysis per match, chunked (the loader reads by `in`). Never reaps. */
async function analyses(
  db: SupabaseClient,
  ids: string[],
): Promise<Map<string, MatchAnalysis>> {
  const maps = await Promise.all(
    chunks(ids).map((chunk) =>
      loadMatchAnalysis(db, chunk, { allJobsReadable: true }),
    ),
  );
  return new Map(maps.flatMap((map) => [...map]));
}

/**
 * A match's analysis as every admin surface reads it: the job's, promoted to
 * published once statistics exist. The one status rule — Admin › Matches and
 * the team page's latest matches both come through here.
 */
function resolvedAnalysis(
  jobAnalysis: Map<string, MatchAnalysis>,
  withStats: Set<string>,
  m: Pick<DbListMatch, "id" | "source_provider">,
): MatchAnalysis {
  const base = analysisFor(jobAnalysis, {
    id: m.id,
    sourceProvider: m.source_provider ?? undefined,
  });
  return {
    ...base,
    status: withStatsPublished(base.status, withStats.has(m.id)),
  };
}

/** The row's two names, the "Player" seat first (`playerSeat`). */
function seatNames(
  m: Pick<
    DbListMatch,
    "created_by" | "player2_id" | "player1_name" | "player2_name"
  >,
): { seat: "player1" | "player2"; player: string; opponent: string } {
  const seat = playerSeat(m);
  const p1 = m.player1_name?.trim() || "Unknown player";
  const p2 = m.player2_name?.trim() || "Unknown opponent";
  return {
    seat,
    player: seat === "player1" ? p1 : p2,
    opponent: seat === "player1" ? p2 : p1,
  };
}

/**
 * Every match, newest upload first, with the admin's New marks. `seen` comes
 * from the page's one `lookAtSurface(adminId, "matches")` — taken as a
 * promise, so that look runs alongside the reads instead of before them.
 */
export async function listAdminMatches(
  seenRead: Promise<SeenState>,
): Promise<AdminMatchesResult> {
  const { id: viewerId } = await requireAdminOrNotFound();
  const db = createAdminClient();

  // Every table is read whole, side by side: this list is every match, so
  // reading the rest by its ids would only add a step the page waits for.
  const [seen, matches, jobs, files, stats, sessionRows, views] =
    await Promise.all([
      seenRead,
      readAllPages<DbListMatch & { programs: WorkspaceRow | null }>(
        db
          .from("matches")
          .select(
            `${LIST_COLUMNS}, programs!matches_program_id_fkey(${WORKSPACE_COLUMNS})`,
          )
          .order("id")
          .returns<(DbListMatch & { programs: WorkspaceRow | null })[]>(),
        "matches read failed",
      ),
      readAllPages<JobFacts & OwnJobRow>(
        db
          .from("processing_jobs")
          .select(`${OWN_JOB_COLUMNS}, ${LIST_JOB_COLUMNS}`)
          .order("id")
          .returns<(JobFacts & OwnJobRow)[]>(),
        "processing_jobs read failed",
      ),
      readAllPages<FileMoment>(
        db
          .from("match_files")
          .select(FILE_COLUMNS)
          .order("id")
          .returns<FileMoment[]>(),
        "match_files read failed",
      ),
      readAllPages<StatsMoment>(
        db
          .from("match_stats")
          .select(STATS_COLUMNS)
          .order("id")
          .returns<StatsMoment[]>(),
        "match_stats read failed",
      ),
      readAllPages<LabelSessionRow>(
        db
          .from("label_sessions")
          .select(SESSION_COLUMNS)
          .order("id")
          .returns<LabelSessionRow[]>(),
        "label_sessions read failed",
      ),
      getMatchViews30d(),
    ]);
  const moments = momentsFrom(jobs, files, stats);
  const sessions = bestLabelSessions(sessionRows);
  const jobAnalysis = await loadMatchAnalysis(
    db,
    matches.map((m) => m.id),
    { allJobsReadable: true, jobRows: jobs },
  );

  const ordered = matches
    .map((m) => ({ m, uploadedAt: moments.uploadedAt.get(m.id) ?? null }))
    .sort((a, b) =>
      compareNewestUpload(
        { uploadedAt: a.uploadedAt, date: a.m.date, id: a.m.id },
        { uploadedAt: b.uploadedAt, date: b.m.date, id: b.m.id },
      ),
    )
    .slice(0, ADMIN_MATCHES_CAP);

  const rows = ordered.map(({ m, uploadedAt }): AdminMatchRow => {
    const { seat, player, opponent } = seatNames(m);
    const sets = playedSets(storedSets(m.score)).map((set) =>
      seat === "player1"
        ? set
        : {
            player1: set.player2,
            player2: set.player1,
            player1Tiebreak: set.player2Tiebreak ?? null,
            player2Tiebreak: set.player1Tiebreak ?? null,
          },
    );
    const winner = scoreWinner(m.score);
    const analysis = resolvedAnalysis(jobAnalysis, moments.withStats, m);
    // The job `analysis` describes; else the newest, for its video length.
    const job =
      (analysis.jobId && moments.jobs.get(analysis.jobId)) ||
      moments.newestJob.get(m.id);
    const bucket = bucketFor(analysis);
    const verification = verificationFor(m);
    const session = sessions.get(m.id);
    return {
      id: m.id,
      player,
      opponent,
      won: adminRowWon(winner, seat),
      sets,
      workspace:
        (m.programs && workspaceOf(db, m.programs)) ||
        (m.program_id
          ? {
              kind: "team",
              programId: m.program_id,
              name: "Unavailable team",
              crestUrl: null,
              shortCode: null,
            }
          : { kind: "personal" }),
      event: m.tournament_name?.trim() || null,
      uploadedAt,
      views: views ? (views.get(m.id) ?? 0) : null,
      analysis,
      verification,
      checkedBy: cleanedByFor(m, viewerId),
      bucket,
      fresh: isFresh(seen, matchSeenKey(m.id), uploadedAt),
      labelHref: labelHrefFor(session?.id, m.source_provider, analysis),
      videoSeconds: job ? jobVideoSeconds(job) : null,
      failedJobId: bucket === "failed" ? (analysis.jobId ?? null) : null,
      labelJobId: moments.labelJob.get(m.id) ?? null,
      sentForAnalysisAt: job?.submitted_at ?? null,
      resultsLandedAt: job?.completed_at ?? null,
      labelState: session?.status ?? null,
      labelPublishedAt: session?.publishedAt ?? null,
      labelCheckedAt: session?.checkedAt ?? null,
      verifiedAt: verification?.verifiedAt ?? null,
    };
  });

  return { rows, total: matches.length, viewsMeasured: views !== null };
}

/** What the latest-matches lists read off a `matches` row. */
type DbProgramMatch = Pick<
  DbListMatch,
  | "id"
  | "program_id"
  | "player2_id"
  | "player1_name"
  | "player2_name"
  | "created_by"
  | "date"
  | "source_provider"
  | "verified"
  | "verified_at"
  | "cleaned_at"
  | "cleaned_by"
  | "cleaned_by_name"
>;

/**
 * The newest matches across a set of programs and how many those programs have
 * in all — the team page's "latest matches" block (one program) and the
 * conference page's (every team in the conference). Same upload moment, seat
 * rule, analysis resolution and bucket as `listAdminMatches`, by calling the
 * same helpers; nothing here decides a status of its own.
 *
 * Every match of the programs is read for its upload moment (`matches` has no
 * `created_at`, so "newest" cannot be an `order by`), but the analysis is
 * resolved only for the few that are kept. The order is newest upload first
 * across all the programs together, and each match carries its `programId`.
 * No ids means no query. Throws when a read fails — the caller decides how the
 * page degrades.
 */
export async function latestMatchesForPrograms(
  programIds: readonly string[],
  limit: number = ADMIN_TEAM_LATEST_MATCHES,
): Promise<{ matches: AdminTeamLatestMatch[]; total: number }> {
  const { id: viewerId } = await requireAdminOrNotFound();
  const ids = [...new Set(programIds)];
  if (ids.length === 0) return { matches: [], total: 0 };
  const db = createAdminClient();

  // Chunked like `readByIds`, so a large conference keeps the URL short.
  const pages = await Promise.all(
    chunks(ids).map((chunk) =>
      readAllPages<DbProgramMatch>(
        db
          .from("matches")
          .select(
            "id, program_id, player2_id, player1_name, player2_name, created_by, date, source_provider, verified, verified_at, cleaned_at, cleaned_by, cleaned_by_name",
          )
          .in("program_id", chunk)
          .order("id")
          .returns<DbProgramMatch[]>(),
        "program matches read failed",
      ),
    ),
  );
  const matches = pages.flat();
  if (matches.length === 0) return { matches: [], total: 0 };

  const moments = await uploadMoments(
    db,
    matches.map((m) => m.id),
  );
  const newest = newestUploads(
    matches.map((m) => ({
      m,
      id: m.id,
      date: m.date,
      uploadedAt: moments.uploadedAt.get(m.id) ?? null,
    })),
    limit,
  );
  const jobAnalysis = await analyses(
    db,
    newest.map((row) => row.id),
  );

  return {
    total: matches.length,
    matches: adminTeamLatestMatches(
      newest.flatMap(({ m, id, date, uploadedAt }) => {
        // The filter is `program_id in (…)`, so this is never null; the guard
        // is for the type, not for a row.
        if (!m.program_id) return [];
        const analysis = resolvedAnalysis(jobAnalysis, moments.withStats, m);
        const { player, opponent } = seatNames(m);
        return [
          {
            id,
            programId: m.program_id,
            date,
            uploadedAt,
            player,
            opponent,
            analysis,
            bucket: bucketFor(analysis),
            verification: verificationFor(m),
            checkedBy: cleanedByFor(m, viewerId),
          },
        ];
      }),
      limit,
    ),
  };
}

/**
 * One program's newest matches and how many it has in all — the team page's
 * "latest matches" block. `latestMatchesForPrograms` with a single id.
 */
export async function latestMatchesForProgram(
  programId: string,
  limit: number = ADMIN_TEAM_LATEST_MATCHES,
): Promise<{ matches: AdminTeamLatestMatch[]; total: number }> {
  return latestMatchesForPrograms([programId], limit);
}

/**
 * The Matches tab's nav count: matches uploaded since this admin last opened
 * the page and not opened since. Read-only; never moves a watermark.
 */
export async function countNewMatchesForNav(adminId: string): Promise<number> {
  const seen = (await loadNavSeen(adminId)).matches;
  const db = createAdminClient();
  const since = seen.since;

  try {
    // Paged, so PostgREST's row cap can't truncate a long absence silently.
    type Row = { match_id: string | null };
    const [jobs, files, stats] = await Promise.all([
      readAllPages<Row>(
        db
          .from("processing_jobs")
          .select("match_id")
          .gt("created_at", since)
          .order("id")
          .returns<Row[]>(),
        "processing_jobs nav read failed",
      ),
      readAllPages<Row>(
        db
          .from("match_files")
          .select("match_id")
          .gt("uploaded_at", since)
          .order("id")
          .returns<Row[]>(),
        "match_files nav read failed",
      ),
      readAllPages<Row>(
        db
          .from("match_stats")
          .select("match_id")
          .gt("created_at", since)
          .order("match_id")
          .returns<Row[]>(),
        "match_stats nav read failed",
      ),
    ]);
    const candidates = [
      ...new Set(
        [...jobs, ...files, ...stats].flatMap((row) =>
          row.match_id ? [row.match_id] : [],
        ),
      ),
    ];
    if (!candidates.length) return 0;

    // A candidate counts only if its FIRST upload is new — a resubmitted job
    // on an old match is not a new match — and the match still exists.
    const [{ uploadedAt }, existing] = await Promise.all([
      uploadMoments(db, candidates),
      readByIds<{ id: string }>(db, "matches", "id", "id", candidates),
    ]);
    return existing.filter((row) =>
      isFresh(seen, matchSeenKey(row.id), uploadedAt.get(row.id) ?? null),
    ).length;
  } catch (cause) {
    console.error("[admin matches] nav count failed", {
      error: cause instanceof Error ? cause.message : String(cause),
    });
    return 0;
  }
}

// ── The admin report (/admin/matches/[matchId]) ──────────────────────────────

export interface AdminMatchReport {
  detail: NonNullable<Awaited<ReturnType<typeof loadMatchDetail>>>;
  /** The latest job's analysis, stats-published applied. */
  analysis: MatchAnalysis;
  workspace: AdminMatchWorkspace;
  labelHref: string | null;
  /**
   * The match's own visualization bands — its program's, or its owner's for
   * a personal match — so the admin sees the buckets the player sees.
   */
  bands: BandSettings;
}

/** `viz_band_settings` for one account; any miss or failure is the default. */
async function bandsFor(
  db: SupabaseClient,
  accountId: string | null,
): Promise<BandSettings> {
  if (!accountId) return DEFAULT_BANDS;
  const { data, error } = await db
    .from("viz_band_settings")
    .select(BAND_COLUMNS)
    .eq("account_id", accountId)
    .maybeSingle();
  if (error) {
    console.error("[admin matches] band settings read failed", {
      error: error.message,
    });
    return DEFAULT_BANDS;
  }
  return rowToBandSettings((data as BandSettingsDbRow | null) ?? null);
}

/** The match's own row, read once for the hint and the report. */
const adminReportRow = cache(async function adminReportRow(matchId: string) {
  await requireAdminOrNotFound();
  if (!UUID_RE.test(matchId)) return null;
  const { data, error } = await createAdminClient()
    .from("matches")
    .select(
      "created_by, program_id, source_provider, verified, verified_at, errors_judged_at, summary1:insights->player1->>summary, summary2:insights->player2->>summary",
    )
    .eq("id", matchId)
    .maybeSingle();
  if (error) throw error;
  return data as {
    created_by: string | null;
    program_id: string | null;
    source_provider: string | null;
    verified: boolean | null;
    verified_at: string | null;
    errors_judged_at: string | null;
    summary1: string | null;
    summary2: string | null;
  } | null;
});

/** What the report's placeholder draws by, before the match is here. */
export interface AdminReportHint {
  judged: boolean;
  flight: boolean;
  summary: boolean;
}

/**
 * The hint for `matchId`, by the rules `getMatchPageHint` has for the match's
 * own readers, or null for an id that is not a match. The report needs the
 * same row, so it costs no read of its own.
 */
export async function getAdminReportHint(
  matchId: string,
): Promise<AdminReportHint | null> {
  const row = await adminReportRow(matchId);
  if (!row) return null;
  return {
    judged: errorSplitJudged({
      sourceProvider: row.source_provider,
      verified: verificationFor(row) !== null,
      errorsJudgedAt: row.errors_judged_at,
    }),
    flight: row.source_provider === "splitstep",
    summary: Boolean(row.summary1?.trim() || row.summary2?.trim()),
  };
}

/**
 * The match report's data through the SERVICE-ROLE client, for an admin who
 * is in neither seat nor the program. Same loader as the dashboard
 * (`loadMatchDetail`, the seam `getMatchDetailData` wraps with the cookie
 * client), so the report cannot drift from what the player sees — oriented
 * from the uploader's seat, as the player's own view is, and without the KPI
 * history (that read is the viewer's own, through the cookie client).
 *
 * Read-only: no reap, no vendor reconcile. Null for an id that is not a
 * match. `cache()`d so the page and its metadata share one read.
 */
export const getAdminMatchReport = cache(async function getAdminMatchReport(
  matchId: string,
): Promise<AdminMatchReport | null> {
  // Behind the admin gate, which it asks first.
  const row = await adminReportRow(matchId);
  if (!row) return null;
  const db = createAdminClient();

  const [detail, jobs, programMap, sessions, bands] = await Promise.all([
    loadMatchDetail(db, matchId, {
      myPlayerIds: async () => (row.created_by ? [row.created_by] : []),
      kpiHistory: false,
    }),
    loadMatchAnalysis(db, [matchId], { allJobsReadable: true }),
    workspaces(db, row.program_id ? [row.program_id] : []),
    labelSessions(db, [matchId]),
    bandsFor(db, row.program_id ?? row.created_by),
  ]);
  if (!detail) return null;

  const base = analysisFor(jobs, {
    id: matchId,
    sourceProvider: detail.match.sourceProvider,
  });
  const statsPublished = Boolean(
    detail.statsResult?.statistics?.player1Stats &&
    detail.statsResult?.statistics?.player2Stats,
  );
  const analysis = {
    ...base,
    status: withStatsPublished(base.status, statsPublished),
  };

  return {
    detail,
    analysis,
    workspace:
      (row.program_id && programMap.get(row.program_id)) ||
      (row.program_id
        ? {
            kind: "team",
            programId: row.program_id,
            name: "Unavailable team",
            crestUrl: null,
            shortCode: null,
          }
        : { kind: "personal" }),
    labelHref: labelHrefFor(
      sessions.get(matchId)?.id,
      row.source_provider,
      analysis,
    ),
    bands,
  };
});
