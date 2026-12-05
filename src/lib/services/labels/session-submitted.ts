/**
 * The `label_session_submitted` properties: one event per labeller's Publish
 * (a practice copy's Submit) on `/label/[sessionId]`, once the submit has
 * answered, so a held match that left the labeller's hands can be told apart
 * as handed in or not. The session id, an outcome flag and a fixed code only —
 * never the refusal's sentence, a label, a note or a name.
 *
 * The labeller's submit answers a sentence and no code (`submitLabelSession`,
 * submit-session.ts), so the code is read off the sentence's kind, the way
 * `job-claimed.ts` reads a rejection. `tests/label-session-submitted.spec.ts`
 * runs every sentence that path can answer through it.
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

export interface LabelSessionSubmittedProperties {
  /** The `label_sessions` id, as the page's own URL carries it. */
  session_id: string;
  ok: boolean;
  /** Null when `ok`. */
  code: LabelSubmitCode | null;
}

/** `outcome`, the submit's answer as the console holds it, as the event's properties. */
export function labelSessionSubmittedProperties(
  sessionId: string,
  outcome: object,
): LabelSessionSubmittedProperties {
  if (!("error" in outcome) || typeof outcome.error !== "string") {
    return { session_id: sessionId, ok: true, code: null };
  }
  const sentence = outcome.error;
  const code: LabelSubmitCode =
    sentence === CONNECTION_DROPPED
      ? "network"
      : sentence.startsWith("Something went wrong")
        ? "failed"
        : sentence.startsWith("Not published: ")
          ? "not_published"
          : "refused";
  return { session_id: sessionId, ok: false, code };
}
