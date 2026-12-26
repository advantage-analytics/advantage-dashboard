/**
 * The console's once-a-minute request, carrying everything it used to ask for
 * separately: the minute worked (work-beats-session.ts), the open counts when
 * they changed since the last beat (open-counts-session.ts), and which way
 * round the players are now (upload-edits-session.ts), so a console open
 * since before a switch notices on its next beat.
 *
 * One request rather than three because each is a billed function run with a
 * session refresh in front of it, and the console is open for hours: the
 * 20-second switch check and the per-change counts write were over half of
 * what a working labeller sent.
 *
 * Each part is still gated and answered by its own service. The beat's answer
 * is the result; the counts are a cache whose failure is only logged there;
 * `playersSwitched` is null when the caller may not ask or the read failed.
 */

import type { LabelActor } from "@/lib/services/programs/admin-guard";
import { defaultLabelWriteDependencies } from "./edit-session";
import { requireLabelActorFor } from "./label-actor";
import {
  defaultOpenCountsDependencies,
  recordLabelOpenCounts,
  type LabelOpenCounts,
} from "./open-counts-session";
import { readLabelPlayersSwitched } from "./upload-edits-session";
import {
  defaultWorkBeatDependencies,
  recordLabelWorkBeat,
  type LabelWorkBeatResult,
} from "./work-beats-session";

export type LabelConsoleBeatResult =
  | { ok: true; playersSwitched: boolean | null }
  | { error: string; playersSwitched: boolean | null };

export interface ConsoleBeatDependencies {
  recordWorkBeat: (sessionId: string) => Promise<LabelWorkBeatResult>;
  recordOpenCounts: (
    sessionId: string,
    counts: LabelOpenCounts,
  ) => Promise<unknown>;
  readPlayersSwitched: (sessionId: string) => Promise<boolean | null>;
}

/**
 * The three parts of a beat, sharing one answer to "may this person write to
 * this session". Each part asks the same question of the same session
 * (`requireLabelActor`: an admin, or the labeller it is assigned to while it
 * is `labelling`), and a server action has no per-request cache, so asked
 * separately it cost three sets of auth and gate reads every minute. Asked
 * once here; each part still refuses on a `null` exactly as it did.
 */
function sharedActorDependencies(): ConsoleBeatDependencies {
  let asked: Promise<LabelActor | null> | undefined;
  const actor = (sessionId: string) =>
    (asked ??= requireLabelActorFor({ sessionId }));
  return {
    recordWorkBeat: (sessionId) =>
      recordLabelWorkBeat(sessionId, {
        ...defaultWorkBeatDependencies,
        requireLabelActor: actor,
      }),
    recordOpenCounts: (sessionId, counts) =>
      recordLabelOpenCounts(sessionId, counts, {
        ...defaultOpenCountsDependencies,
        requireLabelActor: () => actor(sessionId),
      }),
    readPlayersSwitched: (sessionId) =>
      readLabelPlayersSwitched(sessionId, {
        ...defaultLabelWriteDependencies,
        requireLabelActor: () => actor(sessionId),
      }),
  };
}

export async function recordLabelConsoleBeat(
  sessionId: string,
  counts?: LabelOpenCounts | null,
  deps: ConsoleBeatDependencies = sharedActorDependencies(),
): Promise<LabelConsoleBeatResult> {
  const [beat, playersSwitched] = await Promise.all([
    deps.recordWorkBeat(sessionId),
    deps.readPlayersSwitched(sessionId).catch(() => null),
    counts ? deps.recordOpenCounts(sessionId, counts).catch(() => null) : null,
  ]);
  return { ...beat, playersSwitched };
}
