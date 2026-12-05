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

import {
  recordLabelOpenCounts,
  type LabelOpenCounts,
} from "./open-counts-session";
import { readLabelPlayersSwitched } from "./upload-edits-session";
import {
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

const defaults: ConsoleBeatDependencies = {
  recordWorkBeat: (sessionId) => recordLabelWorkBeat(sessionId),
  recordOpenCounts: (sessionId, counts) =>
    recordLabelOpenCounts(sessionId, counts),
  readPlayersSwitched: (sessionId) => readLabelPlayersSwitched(sessionId),
};

export async function recordLabelConsoleBeat(
  sessionId: string,
  counts?: LabelOpenCounts | null,
  deps: ConsoleBeatDependencies = defaults,
): Promise<LabelConsoleBeatResult> {
  const [beat, playersSwitched] = await Promise.all([
    deps.recordWorkBeat(sessionId),
    deps.readPlayersSwitched(sessionId).catch(() => null),
    counts ? deps.recordOpenCounts(sessionId, counts).catch(() => null) : null,
  ]);
  return { ...beat, playersSwitched };
}
