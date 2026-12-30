/**
 * The `label_session_submitted` properties: one event per labeller's Publish
 * (a practice copy's Submit) on `/label/[sessionId]`, once the submit has
 * answered, so a held match that left the labeller's hands can be told apart
 * as handed in or not. The session id, an outcome flag and a fixed code only —
 * never the refusal's sentence, a label, a note or a name.
 *
 * The labeller's submit answers a sentence and no code (`submitLabelSession`,
 * submit-session.ts), so both codes are read off the sentence, the way
 * `job-claimed.ts` reads a rejection: `code` its kind, `reason` which
 * sentence it was. `tests/label-session-submitted.spec.ts` runs every
 * sentence that path can answer through it, against the server's own
 * constants, so a sentence reworded there fails the spec rather than
 * reading `unknown` here.
 *
 * No server imports: the console reads this in the browser.
 */

/** The console's own answer when the submit call itself rejected. */
export const CONNECTION_DROPPED = "the connection dropped. Try again.";

/**
 * Why a submit did not land:
 * - `network`: the call never got an answer (`CONNECTION_DROPPED`).
 * - `failed`: the server failed (`SUBMIT_PUBLISH_FAILED`,
 *   `SUBMIT_PRACTICE_FAILED`, both "Something went wrong …").
 * - `not_published`: the publish gate refused it ("Not published: …").
 * - `refused`: any other refusal (no access, already handed in, published,
 *   another publish in flight, a race, an unknown session).
 */
export type LabelSubmitCode =
  "network" | "failed" | "not_published" | "refused";

/**
 * Which sentence a submit that did not land answered, finer than `code`
 * (whose four values dashboards already read, so they stay as they are):
 * - `network`: `CONNECTION_DROPPED` (code `network`).
 * - `publish_failed` / `practice_failed`: `SUBMIT_PUBLISH_FAILED` /
 *   `SUBMIT_PRACTICE_FAILED` (code `failed`).
 * - The publish gate's own refusals (code `not_published`, apply-session.ts):
 *   `score_mismatch` (labelled sets disagree with the match record),
 *   `no_points`, `video_job_gone`, `imported_points`, and `gate_other` for a
 *   "Not published: …" not named here.
 * - The gate and the session's state (code `refused`): `no_access`
 *   (`ACTOR_REQUIRED`), `published` (`FROZEN`), `submitted` (`SUBMITTED`),
 *   `publishing` (`PUBLISHING`, a lease held), `practice`
 *   (`PRACTICE_NEVER_PUBLISHED`), `another_session_open`
 *   (`ANOTHER_SESSION_OPEN`), `raced_session` / `raced_row` (`racedMessage`:
 *   another tab moved it first), `invalid_session`, `session_not_found`.
 * - `unknown`: any sentence not named above.
 */
export type LabelSubmitReason =
  | "network"
  | "publish_failed"
  | "practice_failed"
  | "score_mismatch"
  | "no_points"
  | "video_job_gone"
  | "imported_points"
  | "gate_other"
  | "no_access"
  | "published"
  | "submitted"
  | "publishing"
  | "practice"
  | "another_session_open"
  | "raced_session"
  | "raced_row"
  | "invalid_session"
  | "session_not_found"
  | "unknown";

export interface LabelSessionSubmittedProperties {
  /** The `label_sessions` id, as the page's own URL carries it. */
  session_id: string;
  ok: boolean;
  /** Null when `ok`. */
  code: LabelSubmitCode | null;
  /** Null when `ok`. */
  reason: LabelSubmitReason | null;
}

/**
 * The fixed sentences, exactly as the server writes them (edit-session.ts,
 * submit-session.ts, session-status-session.ts, apply-session.ts). Copied,
 * not imported, because those modules are server-only; the spec holds each
 * against its constant.
 */
const REASON_BY_SENTENCE = new Map<string, LabelSubmitReason>([
  [CONNECTION_DROPPED, "network"],
  [
    "Something went wrong publishing. Your work is saved; try again, or ask an admin.",
    "publish_failed",
  ],
  [
    "Something went wrong submitting. Your work is saved; try again, or ask an admin.",
    "practice_failed",
  ],
  ["Not published: there are no points to write.", "no_points"],
  [
    "Not published: the match's video job is gone, so the backup would have nowhere to be recorded.",
    "video_job_gone",
  ],
  ["You don't have access to this session.", "no_access"],
  [
    "This session is complete, so its labels can no longer change.",
    "published",
  ],
  [
    "This session has been submitted for review, so its labels can no longer change.",
    "submitted",
  ],
  [
    "This session is being published. Wait for it to finish, then reload.",
    "publishing",
  ],
  [
    "This is a practice session. Practice sessions are graded, never published.",
    "practice",
  ],
  [
    "Another labelling session is open for this match. Complete or remove it before reopening this one.",
    "another_session_open",
  ],
  ["This session changed in another tab. Reload to see it.", "raced_session"],
  ["This row changed in another tab. Reload to see it.", "raced_row"],
  ["Invalid session id.", "invalid_session"],
  ["Session not found.", "session_not_found"],
]);

const NOT_PUBLISHED = "Not published: ";
/** The tail of apply-session.ts's score-mismatch refusal. */
const SCORE_MISMATCH_TAIL =
  ". Fix the set, mark the video as ending early, or correct the match record.";
/** apply-session.ts's refusal of a match already holding imported points. */
const IMPORTED_HEAD = "Not published: the match holds ";
const IMPORTED_TAIL = ", and providers are never mixed.";

function reasonFor(sentence: string): LabelSubmitReason {
  const named = REASON_BY_SENTENCE.get(sentence);
  if (named) return named;
  if (!sentence.startsWith(NOT_PUBLISHED)) return "unknown";
  if (sentence.endsWith(SCORE_MISMATCH_TAIL)) return "score_mismatch";
  if (sentence.startsWith(IMPORTED_HEAD) && sentence.endsWith(IMPORTED_TAIL)) {
    return "imported_points";
  }
  return "gate_other";
}

/** `outcome`, the submit's answer as the console holds it, as the event's properties. */
export function labelSessionSubmittedProperties(
  sessionId: string,
  outcome: object,
): LabelSessionSubmittedProperties {
  if (!("error" in outcome) || typeof outcome.error !== "string") {
    return { session_id: sessionId, ok: true, code: null, reason: null };
  }
  const sentence = outcome.error;
  const code: LabelSubmitCode =
    sentence === CONNECTION_DROPPED
      ? "network"
      : sentence.startsWith("Something went wrong")
        ? "failed"
        : sentence.startsWith(NOT_PUBLISHED)
          ? "not_published"
          : "refused";
  return {
    session_id: sessionId,
    ok: false,
    code,
    reason: reasonFor(sentence),
  };
}
