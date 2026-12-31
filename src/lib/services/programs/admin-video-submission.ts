import { adminUploadCourt } from "@/lib/admin/uploads/court";
import { checkAdmin } from "./admin-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  getAdminPersonalUploadContext,
  getAdminUploadContext,
} from "@/lib/data/admin-upload-server";
import { buildSplitStepJobRequest } from "@/lib/services/splitstep/job-request";
import { UUID_RE as uuid, FINGERPRINT_RE } from "@/lib/admin/validation";
import {
  OPPONENT_TEAM_NOT_SAVED_MESSAGE,
  adminOpponentProgramExists,
  readAdminOpponentTeam,
  saveAdminOpponentTeam,
} from "@/lib/admin/uploads/opponent-team";
const defaults = {
  checkAdmin,
  createAdminClient,
  getAdminUploadContext,
  getAdminPersonalUploadContext,
};

/**
 * A refusal the route answers with its own `status`: 401 with no session, 403
 * for a signed-in non-admin, 400 for everything the request itself got wrong,
 * 500 for a write of ours that did not land.
 */
function refuse(message: string, status: 400 | 401 | 403 | 500 = 400) {
  return { ok: false as const, status, message };
}

/** Trimmed text, null when empty or absent, undefined when not usable. */
function optionalText(value: unknown, max: number): string | null | undefined {
  if (value == null) return null;
  if (typeof value !== "string") return undefined;
  const text = value.trim();
  if (text.length > max) return undefined;
  return text || null;
}

/**
 * Stable operation identity and vendor answers, never an actor or workspace role.
 *
 * The target is a program (`programId`) or a player's personal workspace
 * (`personalUserId` + `billing`), never both. A personal target is a new
 * singles match only: no attachment, no roster, and the athlete is the player.
 */
export async function submitAdminMatchVideo(
  input: unknown,
  overrides: Partial<typeof defaults> = {},
) {
  const deps = { ...defaults, ...overrides };
  const actor = await deps.checkAdmin();
  if (!actor.ok)
    return refuse("Administrator access is required.", actor.status);
  if (!input || typeof input !== "object" || Array.isArray(input))
    return refuse("Invalid video submission.");
  const body = input as Record<string, unknown>;
  const allowed = [
    "operationId",
    "itemId",
    "programId",
    "personalUserId",
    "billing",
    "matchId",
    "fingerprint",
    "playerId",
    "opponentName",
    "opponentProgramId",
    "opponentSchool",
    "score",
    "date",
    "courtType",
    "bestOf",
    "tournamentName",
    "round",
    "startSeconds",
    "endSeconds",
    "initialTopPlayerIsPlayer1",
    "adScoring",
    "fixedCamera",
  ];
  const id = (key: string) =>
    typeof body[key] === "string" && uuid.test(body[key])
      ? body[key].toLowerCase()
      : null;
  const operationId = id("operationId"),
    itemId = id("itemId"),
    programId = id("programId"),
    personalUserId = id("personalUserId");
  const matchId = id("matchId");
  const billing =
    body.billing === "free" || body.billing === "player" ? body.billing : null;
  if (
    Object.keys(body).some((key) => !allowed.includes(key)) ||
    !operationId ||
    !itemId ||
    // Exactly one target, and billing goes with a personal one only.
    (programId ? personalUserId !== null || body.billing != null : false) ||
    (!programId && (!personalUserId || !billing)) ||
    (body.matchId != null && !matchId) ||
    (matchId &&
      (typeof body.fingerprint !== "string" ||
        !FINGERPRINT_RE.test(body.fingerprint))) ||
    ["initialTopPlayerIsPlayer1", "adScoring", "fixedCamera"].some(
      (key) => typeof body[key] !== "boolean",
    ) ||
    ["startSeconds", "endSeconds"].some(
      (key) => typeof body[key] !== "number" || !Number.isFinite(body[key]),
    )
  )
    return refuse(
      "Provide a valid operation, target, trim window and all three video answers.",
    );
  if (personalUserId && matchId)
    return refuse(
      "A player's personal workspace takes a new match only. Choose New match.",
    );
  if (
    matchId &&
    [
      "playerId",
      "opponentName",
      "opponentProgramId",
      "opponentSchool",
      "score",
      "date",
      "courtType",
      "bestOf",
      "tournamentName",
      "round",
    ].some((key) => body[key] != null)
  )
    return refuse(
      "An attachment uses the recorded players, score and match details. Do not supply replacements.",
    );
  const tournamentName = optionalText(body.tournamentName, 200),
    round = optionalText(body.round, 60);
  if (tournamentName === undefined || round === undefined)
    return refuse("Give the tournament and round as text, or leave them out.");
  const opponentTeam = readAdminOpponentTeam(
    body.opponentProgramId,
    body.opponentSchool,
  );
  if (!opponentTeam.ok)
    return refuse("Choose their team from the directory, or type a school.");
  const resolved = personalUserId
    ? await deps.getAdminPersonalUploadContext(personalUserId, billing!)
    : await deps.getAdminUploadContext(programId!);
  if (!resolved.ok || resolved.context.actorId !== actor.id)
    return refuse(
      personalUserId
        ? "This player is unavailable."
        : "This program is unavailable.",
    );
  const context = resolved.context;
  // Approval is not asked: see `adminCanUploadFor()`, which the context
  // already answered into `canSubmitVideo`.
  if (!context.workspace.canSubmitVideo)
    return refuse(
      "This program is suspended, so video can't be submitted for it.",
    );
  const admin = deps.createAdminClient();
  if (!(await adminOpponentProgramExists(admin, opponentTeam.team)))
    return refuse(
      "That team isn't in the directory. Choose another, or type the school.",
    );
  // A personal match's athlete is the player whose workspace it is — the
  // one choice there is, and the id the RPC checks again.
  const player = personalUserId
    ? id("playerId") === personalUserId
      ? { playerId: personalUserId, name: context.owner?.viewer.name ?? "" }
      : undefined
    : context.roster.find((p) => p.playerId === id("playerId"));
  let player1Name = player?.name ?? "",
    player2Name =
      typeof body.opponentName === "string" ? body.opponentName.trim() : "";
  let score = body.score as
    { player1: (number | null)[]; player2: (number | null)[] } | undefined;
  if (matchId) {
    // Read only; the RPC locks/revalidates T5 before mutating anything.
    const { data: match, error } = await admin
      .from("matches")
      .select("program_id,player1_name,player2_name,score,match_type")
      .eq("id", matchId)
      .maybeSingle();
    if (
      error ||
      !match ||
      match.program_id !== programId ||
      match.match_type !== "Singles"
    )
      return refuse("Choose a singles match in this program.");
    player1Name = match.player1_name;
    player2Name = match.player2_name;
    score = match.score;
  } else if (
    !player ||
    typeof body.date !== "string" ||
    !/^\d{4}-\d{2}-\d{2}$/.test(body.date) ||
    !Number.isFinite(Date.parse(body.date)) ||
    adminUploadCourt(body.courtType) === undefined ||
    ![1, 3, 5].includes(Number(body.bestOf))
  ) {
    return refuse(
      personalUserId
        ? "Choose a match date and format."
        : "Choose a roster athlete, match date and format.",
    );
  }
  if (
    !score ||
    !Array.isArray(score.player1) ||
    !Array.isArray(score.player2) ||
    [...score.player1, ...score.player2].some(
      (n) => n !== null && (!Number.isInteger(n) || Number(n) < 0),
    )
  )
    return refuse("Provide complete numeric set scores.");
  const tieScores = score as typeof score & {
    player1_tiebreaks?: (number | null)[];
    player2_tiebreaks?: (number | null)[];
  };
  if (
    [tieScores.player1_tiebreaks, tieScores.player2_tiebreaks].some(
      (values) =>
        values !== undefined &&
        (!Array.isArray(values) ||
          values.some(
            (n) => n !== null && (!Number.isInteger(n) || Number(n) < 0),
          )),
    )
  )
    return refuse("Tiebreak scores must be nonnegative numbers or null.");
  const built = buildSplitStepJobRequest({
    matchId: matchId ?? operationId,
    videoUrl: "",
    allowEmptyVideoUrl: true,
    webhookUrl: "https://example.invalid/webhook",
    // Validation only: this body is never sent, the submit route builds its own.
    customer: { id: "unsent" },
    player1Name,
    player2Name,
    player1Scores: score.player1,
    player2Scores: score.player2,
    matchType: "Singles",
    startTimeSeconds: body.startSeconds as number,
    endTimeSeconds: body.endSeconds as number,
    initialTopPlayerIsPlayer1: body.initialTopPlayerIsPlayer1 as boolean,
    adScoring: body.adScoring as boolean,
    fixedCamera: body.fixedCamera as boolean,
  });
  if (!built.ok) return refuse(built.errors.join(" "));
  const request = {
    playerId: matchId ? null : player!.playerId,
    opponentName: matchId ? null : player2Name,
    score: matchId
      ? null
      : {
          player1: score.player1,
          player2: score.player2,
          player1_tiebreaks: tieScores.player1_tiebreaks ?? [],
          player2_tiebreaks: tieScores.player2_tiebreaks ?? [],
        },
    date: matchId ? null : body.date,
    courtType: matchId ? null : adminUploadCourt(body.courtType),
    bestOf: matchId ? null : Number(body.bestOf),
    startSeconds: body.startSeconds,
    endSeconds: body.endSeconds,
    initialTopPlayerIsPlayer1: body.initialTopPlayerIsPlayer1,
    adScoring: body.adScoring,
    fixedCamera: body.fixedCamera,
    // Part of the stored identity: a replay that changes the target or how
    // it is billed is a conflict, like any other changed answer.
    ...(personalUserId ? { personalUserId, billing } : {}),
    // Present only when answered, so an operation reserved before they were
    // asked for replays as the request it stored.
    ...(tournamentName ? { tournamentName } : {}),
    ...(round ? { round } : {}),
  };
  const { data, error } = await admin.rpc("admin_submit_match_video", {
    p_actor_id: actor.id,
    p_operation_id: operationId,
    p_item_id: itemId,
    p_program_id: programId,
    p_match_id: matchId,
    p_fingerprint: matchId ? body.fingerprint : null,
    p_request: request,
  });
  if (error) {
    // The RPC's own text can carry a SQLSTATE detail; it goes to the log, and
    // the administrator gets the sentence.
    console.error("[admin-video-submission] reservation refused", {
      operationId,
      itemId,
      message: error.message,
    });
    return refuse("Could not reserve this video.");
  }
  // Their team is not the RPC's to write. When it does not land the job stays
  // reserved and nothing is uploaded yet: the wizard shows the sentence, and
  // the next submit of this operation replays the RPC and tries again.
  if (
    opponentTeam.team &&
    !(await saveAdminOpponentTeam(
      admin,
      data.match_id as string,
      personalUserId ? { userId: personalUserId } : { programId: programId! },
      opponentTeam.team,
    ))
  )
    return refuse(OPPONENT_TEAM_NOT_SAVED_MESSAGE, 500);
  return {
    ok: true as const,
    operationId,
    itemId,
    matchId: data.match_id as string,
    jobId: data.job_id as string,
  };
}
