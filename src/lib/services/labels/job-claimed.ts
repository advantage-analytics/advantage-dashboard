/**
 * The `label_job_claimed` properties: one event per press of Claim on the
 * `/label` board, whether the claim landed or not, so a labeller who sat on
 * a board with claimable jobs can be told apart from one who tried and was
 * refused. The job id, an outcome flag and a fixed code only — never the
 * refusal's sentence, a session id or a name.
 *
 * No server imports: the board reads this in the browser.
 */

import { DROPPED_CONNECTION, STALE_PAGE } from "@/lib/ui/action-rejected";

/**
 * Why a claim was refused, as `claimLabelMatch` answers it
 * (`claim-session.ts`):
 * - `labeller_required`: signed out, or not a labeller.
 * - `invalid_job`: the job id is not a UUID.
 * - `holding`: the viewer already holds a match.
 * - `not_next`: the job is not one of the next three due.
 * - `taken`: someone claimed it first.
 * - `not_labeller`: the claim RPC no longer counts the viewer a labeller.
 * - `failed`: anything else on the server (seed, RPC or an unexpected answer).
 */
export type LabelClaimRefusalCode =
  | "labeller_required"
  | "invalid_job"
  | "holding"
  | "not_next"
  | "taken"
  | "not_labeller"
  | "failed";

/**
 * A claim that never got an answer from `claimLabelMatch`: the action call
 * itself rejected (`actionRejected`).
 * - `network`: the connection dropped.
 * - `stale_page`: a deploy retired the action under an open tab.
 * - `server_error`: anything else (reported to error tracking separately).
 */
export type LabelClaimTransportCode = "network" | "stale_page" | "server_error";

export type LabelClaimCode = LabelClaimRefusalCode | LabelClaimTransportCode;

export interface LabelJobClaimedProperties {
  /** The `processing_jobs` id the Claim button was on. */
  job_id: string;
  ok: boolean;
  /** Null when `ok`. */
  code: LabelClaimCode | null;
}

/** What the board holds once the claim call settles. */
export type LabelClaimOutcome =
  | { sessionId: string }
  | { error: string; code: LabelClaimRefusalCode }
  | { ok: false; error: string };

/**
 * `outcome` as the event's properties. A rejection carries no code, only
 * one of `actionRejected`'s three sentences, so it is read off that.
 */
export function labelJobClaimedProperties(
  jobId: string,
  outcome: LabelClaimOutcome,
): LabelJobClaimedProperties {
  if ("sessionId" in outcome) return { job_id: jobId, ok: true, code: null };
  if ("code" in outcome) {
    return { job_id: jobId, ok: false, code: outcome.code };
  }
  const code: LabelClaimTransportCode =
    outcome.error === DROPPED_CONNECTION
      ? "network"
      : outcome.error === STALE_PAGE
        ? "stale_page"
        : "server_error";
  return { job_id: jobId, ok: false, code };
}
