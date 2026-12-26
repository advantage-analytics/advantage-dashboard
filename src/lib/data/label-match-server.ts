import {
  getLabelUploadInfo,
  labellerUploadInfo,
  uploadInfoDefaults,
  type LabelUploadInfo,
} from "@/lib/data/label-overview-server";
import { getLabelSession, sessionDefaults } from "@/lib/data/labels-server";
import { labellerSession } from "@/lib/services/labels/labeller-view";
import {
  labelMatchSummary,
  type LabelMatchSummary,
} from "@/lib/services/labels/match-summary";
import { labelScores } from "@/lib/services/labels/score";
import type {
  LabelGameType,
  LabelSession,
  LabelSide,
  LabelStartScore,
  LabelVideo,
} from "@/lib/services/labels/session";
import {
  requireAdmin,
  requireLabelReader,
} from "@/lib/services/programs/admin-guard";

/**
 * What the match dialog on the two label boards reads when a card is opened:
 * the summary, and the upload's details for "Match details". One gated read
 * per audience, and it writes nothing: the console's open counts stay as the
 * console left them.
 */

export interface LabelMatch {
  sessionId: string;
  status: LabelSession["status"];
  names: Record<LabelSide, string>;
  adScoring: boolean;
  startScore: LabelStartScore | null;
  firstGameType: LabelGameType;
  videoEndsEarly: boolean | null;
  video: LabelVideo | null;
  /** Null when the upload's inputs could not be read. */
  upload: LabelUploadInfo | null;
  summary: LabelMatchSummary;
}

export type LabelMatchResult =
  { ok: true; match: LabelMatch } | { error: string };

export const MATCH_UNREADABLE = "This match could not be read.";

export interface LabelMatchDependencies {
  requireAdmin: () => Promise<{ id: string } | null>;
  requireLabelReader: (sessionId: string) => Promise<{ id: string } | null>;
  getLabelSession: typeof getLabelSession;
  getLabelUploadInfo: typeof getLabelUploadInfo;
}

const defaults: LabelMatchDependencies = {
  requireAdmin,
  requireLabelReader,
  getLabelSession,
  getLabelUploadInfo,
};

/**
 * One match, for `audience`. An admin reads any; a labeller only the one
 * assigned to them while it is open (`requireLabelReader`), with the players
 * as Player 1 and Player 2 and nothing else that names the match. Never throws.
 */
export async function readLabelMatch(
  sessionId: unknown,
  audience: "admin" | "labeller",
  deps: LabelMatchDependencies = defaults,
): Promise<LabelMatchResult> {
  if (typeof sessionId !== "string") return { error: MATCH_UNREADABLE };
  try {
    const actor =
      audience === "admin"
        ? await deps.requireAdmin()
        : await deps.requireLabelReader(sessionId);
    if (!actor) return { error: MATCH_UNREADABLE };
    const gate = async () => actor;
    const [result, upload] = await Promise.all([
      deps.getLabelSession(sessionId, {
        ...sessionDefaults,
        requireAdmin: gate,
      }),
      // Allowed to fail: the details view says the inputs could not be read.
      deps
        .getLabelUploadInfo(sessionId, {
          ...uploadInfoDefaults,
          requireAdmin: gate,
        })
        .catch(() => null),
    ]);
    if (!result.ok) return { error: MATCH_UNREADABLE };
    const labeller = audience === "labeller";
    const session = labeller ? labellerSession(result.session) : result.session;
    return {
      ok: true,
      match: {
        sessionId: session.id,
        status: session.status,
        names: { p1: session.player1Name, p2: session.player2Name },
        adScoring: session.adScoring,
        startScore: session.startScore,
        firstGameType:
          labelScores(session.points, session.adScoring, session.startScore)
            .games[0]?.gameType ?? "game",
        videoEndsEarly: session.videoEndsEarly,
        video: result.video,
        upload: labeller ? labellerUploadInfo(upload, session.kind) : upload,
        summary: labelMatchSummary(session, result.marks),
      },
    };
  } catch (cause) {
    console.error("[labels:match] could not read the match", {
      sessionId,
      message: (cause as Error)?.message,
    });
    return { error: MATCH_UNREADABLE };
  }
}
