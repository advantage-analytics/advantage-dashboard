/**
 * Whose question it was, and whether there is another: the shape
 * `ask_reserve_question()` and `ask_quota()` answer
 * (`20261129180000_ask_plan_limits.sql`), and the sentences for running out.
 *
 * Three readers of one rule. A Free account has a count; a team on a season
 * plan shares one; a paid personal plan is sold as Unlimited, so its `cap` is
 * null and only `limitReached` says its fair use is spent. No fair-use figure
 * is in this file or any other outside the database and `plans.ts`.
 *
 * No Supabase and no React: the route, the connector and the page share it.
 */

import type { AskScope } from "@/lib/services/ask/scope";

/** Who pays for a question: the asker, or the team it was asked in. */
export type AskPayer = "personal" | "team";

export interface AskAllowance {
  used: number;
  /** Null where no limit is shown: a platform admin, or a paid personal plan. */
  cap: number | null;
  payer: AskPayer;
  /** The next question would be refused. */
  limitReached: boolean;
}

/**
 * The function's answer, or null when it is not one. `scope` and
 * `limit_reached` are absent from a database without the migration, which
 * counts the asker's own questions against the cap it returns.
 */
export function readAskAllowance(value: unknown): AskAllowance | null {
  if (typeof value !== "object" || value === null) return null;
  const row = value as Record<string, unknown>;
  const { used, cap } = row;
  if (typeof used !== "number") return null;
  if (typeof cap !== "number" && cap !== null) return null;
  return {
    used,
    cap,
    payer: row.scope === "team" ? "team" : "personal",
    limitReached:
      typeof row.limit_reached === "boolean"
        ? row.limit_reached
        : cap !== null && used >= cap,
  };
}

/** The allowance a `done` event carries, or null when it carries none. */
export function askAllowanceOf(event: {
  used?: unknown;
  cap?: unknown;
  payer?: unknown;
  limitReached?: unknown;
}): AskAllowance | null {
  return readAskAllowance({
    used: event.used,
    cap: event.cap,
    scope: event.payer,
    limit_reached: event.limitReached,
  });
}

/** What a refusal says about the month that ran out. */
export interface AskLimitDetail {
  payer: AskPayer;
  /** Null for fair use: the figure is not shown. */
  cap: number | null;
  /** `YYYY-MM-DD`. */
  resetsOn: string;
}

/** `ask_limit_reached: team, 1000 questions this month, resets on 2026-12-01` */
export function readAskLimitMessage(message: string): AskLimitDetail | null {
  const match =
    /^ask_limit_reached: (?:(team), )?(?:(\d+) questions this month|fair use), resets on (\d{4}-\d{2}-\d{2})/.exec(
      message,
    );
  if (!match) return null;
  return {
    payer: match[1] ? "team" : "personal",
    cap: match[2] ? Number(match[2]) : null,
    resetsOn: match[3],
  };
}

/** The refusal's sentence. Contact us, never a paywall (pricing decision 9). */
export function askLimitSentence(
  limit: Pick<AskLimitDetail, "payer" | "cap"> | null,
): string {
  if (!limit) return "You have used all of this month's questions.";
  if (limit.payer === "team" && limit.cap !== null) {
    return `Your team has used all ${limit.cap.toLocaleString("en-US")} questions for this month. Contact us if you need more.`;
  }
  if (limit.cap === null) {
    return "You've reached this month's fair-use limit. Contact us if you need more.";
  }
  return `You have used all ${limit.cap} questions for this month.`;
}

/** The argument both counting functions take, absent for a personal question. */
export function askProgramArgs(
  scope: AskScope,
): { p_program_id: string } | undefined {
  return scope.kind === "team" ? { p_program_id: scope.programId } : undefined;
}
