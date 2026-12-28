import { readAllPages } from "@/lib/data/admin-range-read";
import { toSquad, type Squad } from "@/lib/data/squad";
import { cache } from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { requireAdminOrNotFound } from "@/lib/services/programs/admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { displayName } from "@/lib/services/programs/invite-acceptance";
import {
  DIVISION_VALUES,
  divisionLabel,
  programDisplayName,
} from "@/lib/data/programs-server";
import { crestUrl } from "@/lib/data/teams-server";
import { pgQuoteValue } from "@/lib/data/postgrest-filter";
import { USER_AVATARS_BUCKET } from "@/lib/user/avatar";
import { loadNavSeen, type SeenState } from "@/lib/admin/seen-server";
import {
  pilotHoursOf,
  readProgramPlanRefs,
  withPilotHours,
  type PilotHoursEmbed,
} from "@/lib/billing/plan-fields";
import { plansHaveBegun, type ProgramPlanRef } from "@/lib/billing/plans";
import {
  allowanceFor,
  pilotIsRunning,
  type VideoAllowance,
} from "@/lib/services/splitstep/allowance";
import type { ProgramOrgType } from "@/lib/workspace/types";

/**
 * The Admin › Teams list — every program in the directory (~1,940 rows),
 * filtered into the four tabs the console offers, one page at a time.
 *
 * Every read goes through `createAdminClient()` (service role): `programs` is
 * publicly readable so RLS is not the reason, but `program_claims` and
 * `program_requests` are not, and an admin looking at the whole directory is
 * explicitly not scoped to "programs I belong to" the way `user_program_ids()`
 * scopes every other reader of this schema.
 */

// ---------------------------------------------------------------------------
// Public types
// ---------------------------------------------------------------------------

export type AdminTeamsView =
  "on_advantage" | "in_pilot" | "needs_review" | "all";

export type AdminTeamsSort = "name_asc" | "name_desc";

export interface AdminTeamsFilters {
  /**
   * Case-insensitive prefix match on `school_name` — the same shape the
   * directory's own prefix index (`programs_school_name_prefix_idx`) is built
   * for.
   */
  search?: string;
  /**
   * The three column facets the Teams table actually draws, added by T12 when
   * the page grew a filter panel. All three are **raw column values**, not the
   * display labels the row carries: `division` is `'D1'`, never `'D-I'` — the
   * row's `division` field has already been through `divisionLabel()`, and
   * filtering on that string would match nothing.
   *
   * Single-select each (`string`, not `string[]`): the panel offers one choice
   * per facet, and a multi-select would need `.in()` here plus an array-shaped
   * URL param for no benefit the console has asked for. Omitted or empty means
   * "any".
   */
  division?: string;
  conference?: string;
  state?: string;
  /**
   * `programs.conference_id` — the conference page's filter, an equality on
   * the id. Separate from the text `conference` above, which `?conference=`
   * still drives: a club's free-text league has text and no id, and two
   * conferences may one day share a label.
   */
  conferenceId?: string;
}

/** The value sets the filter panel offers, read once from the directory. */
export interface AdminTeamsFacets {
  divisions: string[];
  conferences: string[];
  states: string[];
  /** Programs per raw division value, over the whole directory. */
  divisionCounts: Record<string, number>;
  /** Programs per `programs.conference` text, over the whole directory. */
  conferenceCounts: Record<string, number>;
}

export interface AdminTeamsQuery {
  view: AdminTeamsView;
  sort?: AdminTeamsSort;
  after?: string | null;
  limit?: number;
  filters?: AdminTeamsFilters;
}

export interface PendingClaimSummary {
  id: string;
  claimantName: string;
  claimedEmail: string;
  createdAt: string;
}

export interface AdminTeamRow {
  id: string;
  name: string;
  team: Squad | null;
  orgType: string;
  division: string | null;
  conference: string | null;
  state: string | null;
  status: string;
  crestUrl: string | null;
  memberCount: number;
  ownerName: string | null;
  /** Public URL of the owner's photo, or null for initials. */
  ownerPhotoUrl: string | null;
  /**
   * `programs.claimed_at` — when the program came onto Advantage. Not
   * `created_at`: claimed directory programs were seeded in August, so their
   * `created_at` is the seed date, while `claimed_at` is the claim (or, for a
   * program created already active, equal to `created_at`). Null for a
   * program nobody has claimed.
   */
  claimedAt: string | null;
  /**
   * `'pilot'` — status is `active` (this repo's MVP definition: an active
   * program, whichever route got it there, IS the pilot; see the design note
   * on `plan` below). `'approve'` — no decision yet: the program's latest
   * claim is sitting in `pending_review` or `objected`. `'none'` — neither.
   */
  plan: "pilot" | "approve" | "none";
  /** Present exactly when `plan === 'approve'`. */
  pendingClaim?: PendingClaimSummary;
  /**
   * Open `program_requests` rows naming this program — not part of the T10
   * spec's literal field list, but the batched query that produces it is, and
   * a count sitting unused nowhere would be a wasted round trip. A future
   * "needs review" badge reads it straight off the row instead of re-deriving
   * this same lookup.
   */
  openRequestCount: number;
  /**
   * The video used in the program's current allowance window, in seconds —
   * the same rule the team detail loader's `readUsage` applies (and the
   * reservation, which is what refuses a submission):
   * `sum(coalesce(actual_seconds, reserved_seconds))` over the program's
   * unreleased `processing_usage` rows for the billing month, or from
   * January 1, 2027 for the window its plan or pilot names. Read for the
   * whole page in one batched query; null when that read failed, so the cell
   * prints a dash rather than a confident zero.
   */
  videoUsedSeconds: number | null;
  /**
   * That window's allowance, from `allowanceFor({ kind: 'team', … })` with
   * the inputs the team detail page gives it (org type, the pilot's switch
   * and dates, the season plan). Null together with
   * `videoUsedSeconds`: a cap with no usage beside it is half a fact.
   */
  videoCapSeconds: number | null;
}

export interface AdminTeamsPage {
  rows: AdminTeamRow[];
  nextCursor: string | null;
}

// ---------------------------------------------------------------------------
// Keyset cursor — (school_name, id), matching `programs_directory_keyset_idx`
// ---------------------------------------------------------------------------

export interface DirectoryCursorKey {
  schoolName: string;
  id: string;
}

/**
 * Encode a `(school_name, id)` pair as an opaque page-boundary token.
 *
 * Base64url of a small JSON object rather than a delimited string: a raw
 * `"school_name|id"` string would break the moment a school name contained
 * the delimiter (harmless here, but not worth relying on), and JSON needs no
 * escaping scheme of its own.
 */
export function cursorFor(row: DirectoryCursorKey): string {
  const payload = JSON.stringify({ s: row.schoolName, i: row.id });
  return Buffer.from(payload, "utf8").toString("base64url");
}

/**
 * Decode a cursor produced by `cursorFor`.
 *
 * Throws on anything malformed rather than silently restarting at page one:
 * a corrupted or hand-edited cursor is a bug in whatever built the URL, and
 * treating it as "start over" would make that bug look like missing data
 * instead of an error a caller can catch and surface.
 */
export function parseCursor(cursor: string): DirectoryCursorKey {
  let decoded: string;
  try {
    decoded = Buffer.from(cursor, "base64url").toString("utf8");
  } catch {
    throw new Error("Malformed admin teams cursor: not valid base64url");
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(decoded);
  } catch {
    throw new Error("Malformed admin teams cursor: not valid JSON");
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    typeof (parsed as Record<string, unknown>).s !== "string" ||
    typeof (parsed as Record<string, unknown>).i !== "string"
  ) {
    throw new Error("Malformed admin teams cursor: missing school name or id");
  }

  const { s, i } = parsed as { s: string; i: string };
  return { schoolName: s, id: i };
}

// ---------------------------------------------------------------------------
// Raw row shapes (as PostgREST returns them)
// ---------------------------------------------------------------------------

interface RawClaim {
  id: string;
  status: string;
  claimant_name: string;
  claimed_email: string;
  created_at: string;
}

interface RawOwner {
  first_name: string | null;
  last_name: string | null;
  avatar_path: string | null;
}

interface RawMemberCount {
  count: number;
}

interface RawProgramRow {
  id: string;
  school_name: string;
  team: string | null;
  org_type: string;
  division: string | null;
  conference: string | null;
  state: string | null;
  status: string;
  pilot_eligible: boolean | null;
  pilot_ends_on: string | null;
  pilot_ended_at: string | null;
  program_pilot_hours?: PilotHoursEmbed;
  crest_path: string | null;
  claimed_at: string | null;
  // A to-one embed (the FK lives on `programs`) comes back as an object or
  // null; defensive-coded as possibly-an-array too, since that is how the
  // to-many embeds below come back and a schema change could turn this into
  // one without every caller noticing.
  owner: RawOwner | RawOwner[] | null;
  program_claims: RawClaim[] | null;
  program_members: RawMemberCount[] | RawMemberCount | null;
}

const PROGRAMS_SELECT = `
  id,
  school_name,
  team,
  org_type,
  division,
  conference,
  state,
  status,
  pilot_eligible,
  pilot_ends_on,
  pilot_ended_at,
  crest_path,
  claimed_at,
  owner:users!programs_owner_user_id_fkey(first_name,last_name,avatar_path),
  program_claims(id,status,claimant_name,claimed_email,created_at),
  program_members(count)
`;

const NEEDS_DECISION = new Set(["pending_review", "objected"]);

/**
 * The most recent claim on a program, or null if it has never been claimed.
 *
 * `program_claims_one_open_per_program` allows at most one *non-terminal*
 * claim per program, but terminal ones (`rejected`, `objected`) accumulate —
 * a live check found programs with up to 5 rows (a mix of `rejected` and
 * `objected` from repeated claim attempts). That volume is small enough per
 * program that embedding every claim and reducing to the latest client-side
 * is cheaper than a second round trip, which is the choice this function
 * exists to implement (see the module-level design note below `plan`).
 */
function latestClaim(claims: RawClaim[] | null | undefined): RawClaim | null {
  if (!claims || claims.length === 0) return null;
  return claims.reduce<RawClaim | null>((latest, claim) => {
    if (!latest) return claim;
    return Date.parse(claim.created_at) > Date.parse(latest.created_at)
      ? claim
      : latest;
  }, null);
}

function memberCountOf(raw: RawMemberCount[] | RawMemberCount | null): number {
  if (!raw) return 0;
  const row = Array.isArray(raw) ? raw[0] : raw;
  return row?.count ?? 0;
}

function ownerOf(raw: RawOwner | RawOwner[] | null): RawOwner | null {
  if (!raw) return null;
  return Array.isArray(raw) ? (raw[0] ?? null) : raw;
}

function toAdminTeamRow(
  row: RawProgramRow,
  crestUrlValue: string | null,
  openRequestCount: number,
  avatarUrl: (path: string) => string,
  usedSeconds: Map<string, number> | null,
  allowance: VideoAllowance,
): AdminTeamRow {
  const owner = ownerOf(row.owner);
  const claim = latestClaim(row.program_claims);
  const needsDecision = claim !== null && NEEDS_DECISION.has(claim.status);
  const onPilot =
    row.status === "active" &&
    (!plansHaveBegun() ||
      pilotIsRunning(
        {
          pilotEligible: row.pilot_eligible === true,
          pilotEndsOn: row.pilot_ends_on,
          pilotEndedAt: row.pilot_ended_at,
        },
        new Date(),
      ));

  return {
    id: row.id,
    name: programDisplayName(row.school_name, row.team),
    team: toSquad(row.team),
    orgType: row.org_type,
    division: divisionLabel(row.division),
    conference: row.conference,
    state: row.state,
    status: row.status,
    crestUrl: crestUrlValue,
    memberCount: memberCountOf(row.program_members),
    ownerName: owner ? displayName(owner.first_name, owner.last_name) : null,
    ownerPhotoUrl: owner?.avatar_path ? avatarUrl(owner.avatar_path) : null,
    claimedAt: row.claimed_at,
    // "pilot" wins over "approve": once a program is active, the claim that
    // got it there is settled history, not a decision still pending. See
    // `programStatusFor` in claim-state.ts — `active` only ever comes from
    // `objection_window` or `approved`, both already-decided claim states, so
    // the two conditions here cannot both be true for a real row.
    // From January 1, 2027 "pilot" is a fact about the program, not about
    // being active: an admin put it on the pilot and its end date has not
    // passed (`pilotIsRunning`). Until then every active program is on it.
    plan: onPilot ? "pilot" : needsDecision ? "approve" : "none",
    pendingClaim:
      needsDecision && claim
        ? {
            id: claim.id,
            claimantName: claim.claimant_name,
            claimedEmail: claim.claimed_email,
            createdAt: claim.created_at,
          }
        : undefined,
    openRequestCount,
    // A program not on Advantage (`active` / `claim_pending`) has no
    // allowance to spend, so it shows "—" rather than an empty "0 of 75 h".
    videoUsedSeconds:
      usedSeconds && onAdvantageStatus(row.status)
        ? (usedSeconds.get(row.id) ?? 0)
        : null,
    videoCapSeconds:
      usedSeconds && onAdvantageStatus(row.status)
        ? allowance.capSeconds
        : null,
  };
}

/** On Advantage, as the `on_advantage` view counts it: claimed or being claimed. */
export function onAdvantageStatus(status: string): boolean {
  return status === "active" || status === "claim_pending";
}

// ---------------------------------------------------------------------------
// The "needs review" id set
// ---------------------------------------------------------------------------

/**
 * Program ids whose *latest* claim needs a human decision.
 *
 * Reads every `program_claims` row rather than filtering by status in SQL:
 * a program's newest claim can be `rejected` while an older one on the same
 * program was `objected` (or vice versa via the admin `reopen` transition —
 * see `claim-state.ts`), and only the newest one describes the program's
 * current state. The table is small (tens of rows in production today, and
 * bounded by claim volume rather than program count), so one full read here
 * costs less than trying to express "latest per group" as a PostgREST filter.
 */
async function reviewClaimProgramIds(
  admin: SupabaseClient,
): Promise<Set<string>> {
  const { data, error } = await admin
    .from("program_claims")
    .select("program_id, status, created_at");

  if (error) {
    console.error("[admin teams] could not read program_claims", {
      error: error.message,
    });
    return new Set();
  }

  const latestByProgram = new Map<
    string,
    { status: string; createdAt: string }
  >();
  for (const row of (data ?? []) as {
    program_id: string;
    status: string;
    created_at: string;
  }[]) {
    const existing = latestByProgram.get(row.program_id);
    if (
      !existing ||
      Date.parse(row.created_at) > Date.parse(existing.createdAt)
    ) {
      latestByProgram.set(row.program_id, {
        status: row.status,
        createdAt: row.created_at,
      });
    }
  }

  const ids = new Set<string>();
  for (const [programId, latest] of latestByProgram) {
    if (NEEDS_DECISION.has(latest.status)) ids.add(programId);
  }
  return ids;
}

/** Program ids with at least one open `program_requests` row. */
async function openRequestProgramIds(
  admin: SupabaseClient,
): Promise<Set<string>> {
  const { data, error } = await admin
    .from("program_requests")
    .select("program_id")
    .eq("status", "open");

  if (error) {
    console.error("[admin teams] could not read open program_requests", {
      error: error.message,
    });
    return new Set();
  }

  const ids = new Set<string>();
  for (const row of (data ?? []) as { program_id: string | null }[]) {
    if (row.program_id) ids.add(row.program_id);
  }
  return ids;
}

/**
 * Open `program_requests`, grouped by `program_id`, for exactly the ids on
 * one page — the batched query that keeps `openRequestCount` off the N+1
 * path. Scoped with `.in()` rather than read once for the whole table: the
 * "needs review" view already reads every open request to build its id set
 * (see `openRequestProgramIds`), but the other three views never do, and
 * this is the query that gives them the count without adding a per-row read.
 */
async function openRequestCountsFor(
  admin: SupabaseClient,
  programIds: string[],
): Promise<Map<string, number>> {
  const counts = new Map<string, number>();
  if (programIds.length === 0) return counts;

  const { data, error } = await admin
    .from("program_requests")
    .select("program_id")
    .eq("status", "open")
    .in("program_id", programIds);

  if (error) {
    console.error("[admin teams] could not read open request counts", {
      error: error.message,
    });
    return counts;
  }

  for (const row of (data ?? []) as { program_id: string | null }[]) {
    if (!row.program_id) continue;
    counts.set(row.program_id, (counts.get(row.program_id) ?? 0) + 1);
  }
  return counts;
}

/**
 * One program's video allowance, from the resolver its own page and the
 * reservation read (`allowanceFor()`), fed everything that page feeds it: the
 * org type, the pilot's switch and dates, and the season plan. Fewer inputs
 * and the list would print the beta's figure beside a team page that says
 * something else.
 */
function teamAllowance(
  row: RawProgramRow,
  programPlan: ProgramPlanRef | null,
): VideoAllowance {
  return allowanceFor({
    kind: "team",
    orgType: (row.org_type as ProgramOrgType | null) ?? null,
    pilotEligible: row.pilot_eligible === true,
    pilotEndsOn: row.pilot_ends_on,
    pilotEndedAt: row.pilot_ended_at,
    pilotMonthlyHours: pilotHoursOf(row.program_pilot_hours),
    programPlan,
  });
}

/**
 * Video seconds per program over each program's OWN allowance window, for
 * exactly the ids on one page — one paged query, not one per row: a season's
 * rows for fifty teams pass PostgREST's 1,000-row cap, and a capped read is a
 * total that is quietly too small.
 *
 * The filter is `readUsage`'s in `admin-team-server.ts`, widened from one
 * `account_id` to the page's: `account_type = 'program'`, `not released`,
 * each row counted as `actual_seconds ?? reserved_seconds`, and scoped the
 * way the allowance says — the calendar `billing_month` until January 1,
 * 2027, and after it the rows created inside the program's window (a pilot
 * month, a whole season). Windows differ by program, so the read spans the
 * widest and each row is kept only inside its own program's. A list that
 * showed a different total from the program's own page would be worse than
 * no total. A program with no rows is 0; a failed read is null for the whole
 * page, never a page of zeroes.
 */
export async function videoUsedSecondsFor(
  admin: SupabaseClient,
  allowances: ReadonlyMap<string, VideoAllowance>,
): Promise<Map<string, number> | null> {
  const used = new Map<string, number>();
  const programIds = [...allowances.keys()];
  if (programIds.length === 0) return used;

  const all = [...allowances.values()];
  const windowed = all.some((allowance) => allowance.windowed);
  let query = admin
    .from("processing_usage")
    .select("account_id, reserved_seconds, actual_seconds, created_at")
    .eq("account_type", "program")
    .eq("released", false)
    .in("account_id", programIds);
  if (windowed) {
    const from = Math.min(...all.map((a) => a.windowStart.getTime()));
    const to = Math.max(...all.map((a) => a.windowEnd.getTime()));
    query = query
      .gte("created_at", new Date(from).toISOString())
      .lt("created_at", new Date(to).toISOString());
  } else {
    query = query.eq("billing_month", all[0].billingMonth);
  }

  let rows: {
    account_id: string;
    reserved_seconds: number | null;
    actual_seconds: number | null;
    created_at: string;
  }[];
  try {
    rows = await readAllPages(query.order("id"), "program usage read failed");
  } catch (error) {
    const cause = (error as { cause?: { message?: string } | null }).cause;
    console.error("[admin teams] could not read program usage", {
      error: cause?.message ?? String(error),
    });
    return null;
  }

  for (const row of rows) {
    const allowance = allowances.get(row.account_id);
    if (!allowance) continue;
    if (allowance.windowed) {
      const at = Date.parse(row.created_at);
      if (
        at < allowance.windowStart.getTime() ||
        at >= allowance.windowEnd.getTime()
      ) {
        continue;
      }
    }
    const seconds = row.actual_seconds ?? row.reserved_seconds ?? 0;
    used.set(row.account_id, (used.get(row.account_id) ?? 0) + seconds);
  }
  return used;
}

// ---------------------------------------------------------------------------
// The loader
// ---------------------------------------------------------------------------

/**
 * One page of the admin teams directory.
 *
 * View mapping:
 *  - `on_advantage` — `status in ('active', 'claim_pending')`
 *  - `in_pilot`      — `status = 'active'`
 *  - `needs_review`  — a non-terminal-needing-decision claim (latest status
 *    `pending_review`/`objected`) OR an open `program_requests` row
 *  - `all`           — the whole directory, no status filter
 *
 * `needs_review` cannot be expressed as a single SQL filter on `programs`
 * (it depends on two other tables' current state, one of which needs a
 * "latest per group" reduction PostgREST has no operator for), so it first
 * resolves a candidate id set with two small, index-backed reads
 * (`reviewClaimProgramIds`, `openRequestProgramIds`) and then runs the same
 * paginated `programs` query as every other view, narrowed with `.in()`.
 * Every other view issues exactly one query against `programs`.
 */
export async function listAdminTeams({
  view,
  sort = "name_asc",
  after = null,
  limit = 50,
  filters,
}: AdminTeamsQuery): Promise<AdminTeamsPage> {
  await requireAdminOrNotFound();
  const admin = createAdminClient();

  const cursor = after ? parseCursor(after) : null;
  const ascending = sort === "name_asc";

  let reviewIds: string[] | null = null;
  if (view === "needs_review") {
    const [claimIds, requestIds] = await Promise.all([
      reviewClaimProgramIds(admin),
      openRequestProgramIds(admin),
    ]);
    reviewIds = [...new Set([...claimIds, ...requestIds])];
    if (reviewIds.length === 0) return { rows: [], nextCursor: null };
  }

  const { data, error } = await withPilotHours((embed) => {
    let query = admin.from("programs").select(`${PROGRAMS_SELECT}${embed}`);

    if (view === "on_advantage") {
      query = query.in("status", ["active", "claim_pending"]);
    } else if (view === "in_pilot") {
      query = query.eq("status", "active");
    } else if (view === "needs_review") {
      query = query.in("id", reviewIds!);
    }
    // "all" — no status filter.

    const search = filters?.search?.trim();
    if (search) {
      query = query.ilike("school_name", `${search}%`);
    }

    // Raw column values (see `AdminTeamsFilters`). Each is a plain equality, so
    // a cursor page and its first page narrow identically.
    if (filters?.division) query = query.eq("division", filters.division);
    if (filters?.conference) query = query.eq("conference", filters.conference);
    if (filters?.state) query = query.eq("state", filters.state);
    if (filters?.conferenceId) {
      query = query.eq("conference_id", filters.conferenceId);
    }

    if (cursor) {
      const name = pgQuoteValue(cursor.schoolName);
      query = ascending
        ? query.or(
            `school_name.gt.${name},and(school_name.eq.${name},id.gt.${cursor.id})`,
          )
        : query.or(
            `school_name.lt.${name},and(school_name.eq.${name},id.lt.${cursor.id})`,
          );
    }

    return query
      .order("school_name", { ascending })
      .order("id", { ascending })
      .limit(limit + 1);
  });
  if (error) {
    console.error("[admin teams] could not list programs", {
      view,
      error: error.message,
    });
    return { rows: [], nextCursor: null };
  }

  const allRows = (data ?? []) as unknown as RawProgramRow[];
  const hasMore = allRows.length > limit;
  const page = hasMore ? allRows.slice(0, limit) : allRows;

  const pageIds = page.map((row) => row.id);
  // The season plans first: they decide each row's cap and the window its
  // usage is read over.
  const programPlans = await readProgramPlanRefs(admin, pageIds);
  const allowances = new Map(
    page.map((row) => [
      row.id,
      teamAllowance(row, programPlans.get(row.id) ?? null),
    ]),
  );
  const [crestUrls, openRequestCounts, usedSeconds] = await Promise.all([
    Promise.all(page.map((row) => crestUrl(row.crest_path))),
    openRequestCountsFor(admin, pageIds),
    videoUsedSecondsFor(admin, allowances),
  ]);

  const avatars = admin.storage.from(USER_AVATARS_BUCKET);
  const avatarUrl = (path: string) => avatars.getPublicUrl(path).data.publicUrl;
  const rows = page.map((row, index) =>
    toAdminTeamRow(
      row,
      crestUrls[index],
      openRequestCounts.get(row.id) ?? 0,
      avatarUrl,
      usedSeconds,
      allowances.get(row.id)!,
    ),
  );

  const last = page[page.length - 1];
  const nextCursor =
    hasMore && last
      ? cursorFor({ schoolName: last.school_name, id: last.id })
      : null;

  return { rows, nextCursor };
}

// ---------------------------------------------------------------------------
// Facet values for the filter panel (T12)
// ---------------------------------------------------------------------------

/**
 * The division / conference / state values the filter panel offers, sorted.
 *
 * - **Divisions** are the fixed set the check constraints allow, not a scan of
 *   the directory.
 * - **Conferences** come from the `conferences` table's `label`, which
 *   `programs.conference` mirrors exactly — so each one still round-trips as
 *   `?conference=` against the column (see `listAdminTeams`). A conference
 *   with no programs is still offered. They are unioned with the distinct
 *   `programs.conference` text of programs that have no `conference_id` — a
 *   club or high school's free-text league, which no `conferences` row names.
 *   `?conference=` filters on the text column, so it still matches those
 *   programs, and a value it matches has to be one the panel offers or those
 *   teams can only be reached by hand-editing the URL.
 * - **States** have no table of their own, so they are still read off
 *   `programs` and deduplicated here: PostgREST has no `distinct` operator,
 *   and an RPC to populate one popover is not a trade worth making at ~1,940
 *   rows.
 *
 * `cache()` collapses the repeat calls a single render makes (page body + any
 * component that asks again) into one set of round trips.
 *
 * Raw values, deliberately — `divisionLabel()` is applied at the point of
 * display, because these strings go back out as `?division=` and have to match
 * the column (see `AdminTeamsFilters`).
 */
export const listAdminTeamFacets = cache(
  async (): Promise<AdminTeamsFacets> => {
    await requireAdminOrNotFound();
    const admin = createAdminClient();

    const [programsResult, conferencesResult, unlinkedResult] =
      await Promise.all([
        admin.from("programs").select("state, division, conference"),
        admin.from("conferences").select("label"),
        // Conference text on programs with no `conference_id` — see the doc
        // comment's Conferences bullet. A handful of rows, so no paging.
        admin
          .from("programs")
          .select("conference")
          .is("conference_id", null)
          .not("conference", "is", null),
      ]);

    // Divisions sort by their display label so the panel reads
    // D-I · D-II · D-III · NAIA · JUCO rather than by raw code, which is the
    // same order here but would not be if a code were ever renamed.
    const byLabel = (a: string, b: string) =>
      (divisionLabel(a) ?? a).localeCompare(divisionLabel(b) ?? b);
    const divisions = [...DIVISION_VALUES].sort(byLabel);

    const facetError =
      programsResult.error ?? conferencesResult.error ?? unlinkedResult.error;
    if (facetError) {
      console.error("[admin teams] could not read facet values", {
        error: facetError.message,
      });
      return {
        divisions: [],
        conferences: [],
        states: [],
        divisionCounts: {},
        conferenceCounts: {},
      };
    }

    const states = new Set<string>();
    const divisionCounts: Record<string, number> = {};
    const conferenceCounts: Record<string, number> = {};
    for (const row of (programsResult.data ?? []) as {
      state: string | null;
      division: string | null;
      conference: string | null;
    }[]) {
      if (row.state) states.add(row.state);
      if (row.division) {
        divisionCounts[row.division] = (divisionCounts[row.division] ?? 0) + 1;
      }
      if (row.conference) {
        conferenceCounts[row.conference] =
          (conferenceCounts[row.conference] ?? 0) + 1;
      }
    }

    // The query already excludes null conference text.
    const conferences = new Set<string>([
      ...((conferencesResult.data ?? []) as { label: string }[]).map(
        ({ label }) => label,
      ),
      ...((unlinkedResult.data ?? []) as { conference: string }[]).map(
        ({ conference }) => conference,
      ),
    ]);

    return {
      divisions,
      conferences: [...conferences].sort((a, b) => a.localeCompare(b)),
      states: [...states].sort((a, b) => a.localeCompare(b)),
      divisionCounts,
      conferenceCounts,
    };
  },
);

// ---------------------------------------------------------------------------
// View counts (Teams2's "On Advantage · 4" pills)
// ---------------------------------------------------------------------------

/**
 * How many programs each view holds under the current division / conference /
 * state cut — the number printed in each view pill, so a pill says what
 * pressing it would show. Head counts only; `needs_review` resolves its id set
 * the way `listAdminTeams` does. A failed count is null, which the pill prints
 * as no number rather than a wrong one.
 */
export async function countAdminTeamViews(
  filters: AdminTeamsFilters = {},
): Promise<Record<AdminTeamsView, number | null>> {
  await requireAdminOrNotFound();
  const admin = createAdminClient();

  const base = () => {
    let query = admin
      .from("programs")
      .select("id", { count: "exact", head: true });
    if (filters.division) query = query.eq("division", filters.division);
    if (filters.conference) query = query.eq("conference", filters.conference);
    if (filters.state) query = query.eq("state", filters.state);
    if (filters.conferenceId) {
      query = query.eq("conference_id", filters.conferenceId);
    }
    return query;
  };
  const counted = async (
    query: PromiseLike<{ count: number | null; error: unknown }>,
  ): Promise<number | null> => {
    const { count, error } = await query;
    return error ? null : (count ?? 0);
  };

  const [claimIds, requestIds] = await Promise.all([
    reviewClaimProgramIds(admin),
    openRequestProgramIds(admin),
  ]);
  const reviewIds = [...new Set([...claimIds, ...requestIds])];

  const [onAdvantage, inPilot, all, needsReview] = await Promise.all([
    counted(base().in("status", ["active", "claim_pending"])),
    counted(base().eq("status", "active")),
    counted(base()),
    reviewIds.length === 0
      ? Promise.resolve(0)
      : counted(base().in("id", reviewIds)),
  ]);

  return {
    on_advantage: onAdvantage,
    in_pilot: inPilot,
    needs_review: needsReview,
    all,
  };
}

// ---------------------------------------------------------------------------
// New since you last looked
// ---------------------------------------------------------------------------

/**
 * Programs that came onto Advantage (`claimed_at`) after `seen.since` and that
 * this admin has not opened since — the Teams page's "N joined since you last
 * looked". Service role; callers sit behind the admin gate already. A failed
 * read counts 0: never fail a page over a dot.
 */
export async function countTeamsJoinedSince(seen: SeenState): Promise<number> {
  const { data, error } = await createAdminClient()
    .from("programs")
    .select("id")
    .gt("claimed_at", seen.since);
  if (error) {
    console.error("[admin teams] could not count new teams", {
      error: error.message,
    });
    return 0;
  }
  return ((data ?? []) as { id: string }[]).filter(
    (row) => !seen.opened.has(row.id),
  ).length;
}

/**
 * The nav's Teams count: programs that joined since this admin's latest look
 * at the Teams page, minus the ones they have opened. Keyed on program id —
 * the same key the Teams page marks seen when a row is opened.
 */
export async function countNewTeamsForNav(adminId: string): Promise<number> {
  const seen = await loadNavSeen(adminId);
  return countTeamsJoinedSince(seen.teams);
}
