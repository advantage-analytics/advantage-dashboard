/**
 * Automatic To do (migration `20261202190000_label_auto_todo`).
 *
 * While an admin has the switch on, `autoAddToLabelTodo()` puts a match into
 * the labellers' To do the moment its results land: `deriveAndPublish()` runs
 * it before the player's analysis email, so that email can say a check is
 * coming. It adds only what an admin's Add would (`buildTodoCandidates`: video
 * to label, not a test account, from `PLANS_BEGIN` paid for, not verified,
 * nobody on it yet), and never a match from an excluded workspace. The add
 * row's `added_by` is null: nobody chose it.
 *
 * Every add, automatic or an admin's, then emails each labeller once per job
 * (`notifyLabellersOfTodo`), deduped on `label_todo:<job_id>:<user_id>`.
 *
 * The server-side calls here never throw: they run inside a publish and an
 * admin's Add, and a failed add or email must not fail either.
 */

import { after } from "next/server";
import {
  buildTodoCandidates,
  readTodoSource,
} from "@/lib/data/label-queue-server";
import { labelTodoEmail, sendEmail } from "@/lib/services/email";
import {
  LABEL_TODO_SEND_GAP_MS,
  RATE_LIMIT_ATTEMPTS,
  RATE_LIMIT_RETRY_MS,
} from "@/lib/services/email/config";
import { claimSend } from "@/lib/services/notifications/should-notify";
import { isTestAccountEmail } from "@/lib/services/notifications/test-account";
import { jobVideoSeconds, type JobVideoSpan } from "./video-seconds";
import { labelDueAt } from "./queue";
import { formatHoursMinutes } from "@/lib/format/duration";
import { programDisplayName } from "@/lib/data/programs-server";
import type { AdminClient } from "@/lib/supabase/admin";

const LOG = "[labels:auto-todo]";

/* -------------------------------------------------------------------------
 * Workspaces
 * ---------------------------------------------------------------------- */

/** `program:<id>` for a team's match, `user:<id>` for a personal one. */
export type WorkspaceKey = `program:${string}` | `user:${string}`;

/** The workspace a match belongs to: its program, else its owner. */
export function workspaceKeyOf(match: {
  program_id: string | null;
  created_by: string | null;
}): WorkspaceKey | null {
  if (match.program_id) return `program:${match.program_id}`;
  if (match.created_by) return `user:${match.created_by}`;
  return null;
}

/** A to-one embed, which PostgREST types as an object or a one-item array. */
function one<T>(value: T | T[] | null): T | null {
  return Array.isArray(value) ? (value[0] ?? null) : value;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A key a page sent, checked: which column it names and its id. */
export function parseWorkspaceKey(
  key: unknown,
): { column: "program_id" | "user_id"; id: string } | null {
  if (typeof key !== "string") return null;
  const [kind, id, ...rest] = key.split(":");
  if (rest.length > 0 || !id || !UUID.test(id)) return null;
  if (kind === "program") return { column: "program_id", id: id.toLowerCase() };
  if (kind === "user") return { column: "user_id", id: id.toLowerCase() };
  return null;
}

/* -------------------------------------------------------------------------
 * Settings
 * ---------------------------------------------------------------------- */

export interface AutoTodoSettingsState {
  enabled: boolean;
  /** Keys of the workspaces never added automatically. */
  excluded: Set<WorkspaceKey>;
}

interface ExclusionRow {
  program_id: string | null;
  user_id: string | null;
}

/** The switch and the exclusions. Throws on a failed read. */
export async function readAutoTodoSettings(
  db: AdminClient,
): Promise<AutoTodoSettingsState> {
  const [setting, exclusions] = await Promise.all([
    db
      .from("label_auto_todo")
      .select("enabled")
      .eq("id", true)
      .maybeSingle<{ enabled: boolean }>(),
    db
      .from("label_auto_todo_exclusions")
      .select("program_id, user_id")
      .returns<ExclusionRow[]>(),
  ]);
  if (setting.error) {
    throw new Error(`Could not read Automatic To do: ${setting.error.message}`);
  }
  if (exclusions.error) {
    throw new Error(
      `Could not read Automatic To do exclusions: ${exclusions.error.message}`,
    );
  }
  const excluded = new Set<WorkspaceKey>();
  for (const row of exclusions.data ?? []) {
    const key = workspaceKeyOf({
      program_id: row.program_id,
      created_by: row.user_id,
    });
    if (key) excluded.add(key);
  }
  return { enabled: setting.data?.enabled === true, excluded };
}

/* -------------------------------------------------------------------------
 * The automatic add
 * ---------------------------------------------------------------------- */

export interface AutoAddDependencies {
  readSettings?: (db: AdminClient) => Promise<AutoTodoSettingsState>;
  readSource?: typeof readTodoSource;
}

/**
 * Put one job that just completed into To do, when the switch is on, its
 * workspace is not excluded and an admin's Add would offer it. A job sent to
 * be verified (`processing_jobs.verify`) is added with the switch off too: a
 * person checking it is what the player chose, and often paid for. Answers
 * whether it was added. Never throws.
 *
 * It sends nothing: the caller emails the labellers (`notifyLabellersOfTodo`)
 * only after the player's own analysis email, so the labellers' sends can
 * never use up the time that email needs.
 */
export async function autoAddToLabelTodo(
  db: AdminClient,
  jobId: string,
  deps: AutoAddDependencies = {},
): Promise<boolean> {
  try {
    const settings = await (deps.readSettings ?? readAutoTodoSettings)(db);

    const { data: job, error: jobError } = await db
      .from("processing_jobs")
      .select("match_id, verify, matches(program_id, created_by)")
      .eq("id", jobId)
      .maybeSingle<{
        match_id: string;
        verify: boolean | null;
        matches:
          | { program_id: string | null; created_by: string | null }
          | { program_id: string | null; created_by: string | null }[]
          | null;
      }>();
    if (jobError || !job) {
      console.warn(`${LOG} job not readable, not added`, {
        jobId,
        error: jobError?.message,
      });
      return false;
    }
    if (!settings.enabled && job.verify !== true) return false;
    const match = one(job.matches);
    const key = match ? workspaceKeyOf(match) : null;
    if (key && settings.excluded.has(key)) {
      console.log(`${LOG} workspace excluded, not added`, { jobId });
      return false;
    }

    const source = await (deps.readSource ?? readTodoSource)(db);
    const candidate = buildTodoCandidates(source).find(
      (row) => row.jobId === jobId,
    );
    if (!candidate) return false;

    const { data, error } = await db
      .from("label_todo")
      .upsert(
        {
          job_id: candidate.jobId,
          match_id: candidate.matchId,
          added_by: null,
        },
        { onConflict: "job_id", ignoreDuplicates: true },
      )
      .select("job_id");
    if (error) {
      console.error(`${LOG} add failed`, { jobId, error: error.message });
      return false;
    }
    const added = (data?.length ?? 0) > 0;
    if (added) console.log(`${LOG} added`, { jobId });
    return added;
  } catch (error) {
    console.error(`${LOG} threw`, {
      jobId,
      reason: error instanceof Error ? error.message : String(error),
    });
    return false;
  }
}

/* -------------------------------------------------------------------------
 * The labellers' email
 * ---------------------------------------------------------------------- */

/** Undo a `claimSend` whose email did not go out. Logged, never thrown. */
async function releaseSend(db: AdminClient, dedupeKey: string): Promise<void> {
  const { error } = await db
    .from("notification_sends")
    .delete()
    .eq("dedupe_key", dedupeKey);
  if (error) {
    console.warn(`${LOG} could not release a failed send`, {
      dedupeKey,
      error: error.message,
    });
  }
}

/**
 * `notifyLabellersOfTodo`, sent once the response has gone out (`after()`),
 * for an admin's Add: emailing every labeller about every chosen match would
 * otherwise hold the action open for each send in turn. Outside a request
 * (a script, a test) it sends in place.
 */
export async function notifyLabellersAfterResponse(
  db: AdminClient,
  jobIds: string[],
): Promise<void> {
  if (jobIds.length === 0) return;
  try {
    after(() => notifyLabellersOfTodo(db, jobIds));
  } catch {
    await notifyLabellersOfTodo(db, jobIds);
  }
}

/**
 * The due moment as the email prints it: "Thu, Dec 3 at 9:40 PM ET". In
 * Eastern time, where the team works; a real moment, not a match day.
 */
export function labelTodoDueText(dueAt: Date): string {
  const zone = "America/New_York";
  const day = dueAt.toLocaleDateString("en-US", {
    timeZone: zone,
    weekday: "short",
    month: "short",
    day: "numeric",
  });
  const time = dueAt.toLocaleTimeString("en-US", {
    timeZone: zone,
    hour: "numeric",
    minute: "2-digit",
  });
  return `${day} at ${time} ET`;
}

interface TodoJobRow extends JobVideoSpan {
  id: string;
  matches: TodoMatch | TodoMatch[] | null;
}
interface TodoMatch {
  player1_name: string | null;
  player2_name: string | null;
  programs: TodoProgram | TodoProgram[] | null;
}
interface TodoProgram {
  school_name: string | null;
  team: string | null;
}

export interface NotifyLabellersDependencies {
  claim?: typeof claimSend;
  send?: typeof sendEmail;
  wait?: (ms: number) => Promise<void>;
}

/**
 * Email every labeller about each job now in To do, once per labeller per
 * job. Never throws; a failed send is logged and the rest still go.
 *
 * Sends are spaced to stay under Resend's rate limit, and one refused for
 * going too fast (other mail shares the limit) is tried again under the claim
 * it already holds.
 */
export async function notifyLabellersOfTodo(
  db: AdminClient,
  jobIds: string[],
  deps: NotifyLabellersDependencies = {},
): Promise<void> {
  if (jobIds.length === 0) return;
  const claim = deps.claim ?? claimSend;
  const send = deps.send ?? sendEmail;
  const wait =
    deps.wait ??
    ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  try {
    const [todo, jobs, labellers] = await Promise.all([
      db
        .from("label_todo")
        .select("job_id, added_at")
        .in("job_id", jobIds)
        .returns<{ job_id: string; added_at: string }[]>(),
      db
        .from("processing_jobs")
        .select(
          "id, start_time_seconds, end_time_seconds, billable_seconds, matches(player1_name, player2_name, programs!matches_program_id_fkey(school_name, team))",
        )
        .in("id", jobIds)
        .returns<TodoJobRow[]>(),
      db
        .from("users")
        .select("id, email, first_name")
        .eq("is_labeller", true)
        .returns<
          { id: string; email: string | null; first_name: string | null }[]
        >(),
    ]);
    const failed = todo.error ?? jobs.error ?? labellers.error;
    if (failed) {
      console.error(`${LOG} labeller email reads failed`, {
        error: failed.message,
      });
      return;
    }
    const addedAt = new Map(
      (todo.data ?? []).map((row) => [row.job_id, row.added_at]),
    );
    const recipients = (labellers.data ?? []).filter(
      (user) => user.email && !isTestAccountEmail(user.email),
    );

    let first = true;
    for (const job of jobs.data ?? []) {
      const added = addedAt.get(job.id);
      if (!added) continue;
      const match = one(job.matches);
      const program = one(match?.programs ?? null);
      const matchTitle = `${match?.player1_name ?? "Player 1"} vs ${match?.player2_name ?? "Player 2"}`;
      const workspace = program?.school_name
        ? programDisplayName(program.school_name, program.team)
        : "Personal";
      for (const user of recipients) {
        const dedupeKey = `label_todo:${job.id}:${user.id}`;
        // Before the claim, so a run killed while waiting spends no key.
        if (!first) await wait(LABEL_TODO_SEND_GAP_MS);
        if (!(await claim(dedupeKey))) continue;
        first = false;
        const message = {
          ...labelTodoEmail({
            to: user.email as string,
            labellerFirstName: user.first_name?.trim() || null,
            matchTitle,
            workspace,
            videoLength: formatHoursMinutes(jobVideoSeconds(job)),
            dueText: labelTodoDueText(labelDueAt(added)),
          }),
          idempotencyKey: dedupeKey,
        };
        let sent = await send(message);
        for (
          let attempt = 1;
          !sent.ok && sent.rateLimited && attempt < RATE_LIMIT_ATTEMPTS;
          attempt++
        ) {
          await wait(RATE_LIMIT_RETRY_MS);
          sent = await send(message);
        }
        if (!sent.ok) {
          console.warn(`${LOG} labeller email not delivered`, {
            jobId: job.id,
            error: sent.error,
          });
          // Give the key back, so the next add or re-run can try again.
          await releaseSend(db, dedupeKey);
        }
      }
    }
  } catch (error) {
    console.error(`${LOG} labeller email threw`, {
      reason: error instanceof Error ? error.message : String(error),
    });
  }
}
