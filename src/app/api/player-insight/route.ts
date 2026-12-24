import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import { getOpponentProfile } from "@/lib/data/opponent-profile-server";
import { getPersonalOpponentProfile } from "@/lib/data/personal-opponent-profile-server";
import {
  loadScoutedSeason,
  loadSidesSeason,
} from "@/lib/data/scouted-player-server";
import { seasonInsightVoice } from "@/lib/data/insight-voice";
import {
  loadPersonalSeason,
  readPersonalMatchSides,
} from "@/lib/data/personal-season-server";
import { getMyPlayerIdsOrThrow } from "@/lib/data/player-identity-server";
import { rosterPlayerName } from "@/lib/data/player-profile";
import { getPlayerMatchSides } from "@/lib/data/player-profile-server";
import {
  isKeepableInsight,
  playerInsightCache,
  playerInsightCacheKey,
} from "@/lib/data/player-insight-cache";
import type { SeasonPointsCaching } from "@/lib/data/season-points-cache";
import {
  buildPlayerInsightPrompt,
  resolvePlayerInsight,
  seasonFigures,
  seasonInsightSignature,
} from "@/lib/data/player-insight";
import {
  loadPlayerSeason,
  type PlayerSeason,
  type PlayerSeasonDeps,
  requestCaching,
  requestPersonalCaching,
} from "@/lib/data/player-season-server";
import {
  readTeamMatchSides,
  sidesPlayersMaySee,
} from "@/lib/data/team-season-server";
import type { ProgramRole } from "@/lib/workspace/types";
import {
  createLLMObservabilityContext,
  getLLMStream,
  INSIGHT_MODEL,
} from "@/lib/llm/adapter";
import { isUuid } from "@/lib/services/match-video/access";
import {
  errorResponse,
  isPlainObject,
  jsonResponse,
  readBoundedJson,
  transportError,
  type HttpResult,
  type MatchVideoHttpError,
} from "@/lib/services/match-video/http";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * The season claim on a team player's profile — the Statistics tab's
 * Advantage Intelligence card (design Q), the profile's counterpart to
 * `/api/team-insight`.
 *
 * The answer is the match report's two parts: a claim (one sentence, no
 * digits) and a description that cites season figures by key. The model's
 * text is read whole, not streamed, because the keys are filled in and
 * checked before anything reaches the card (`resolvePlayerInsight`): the
 * body is JSON `{ claim, description }`, where `description` is the line's
 * parts (figures tabular) or `null` when it failed a check. 204 when there
 * is nothing analyzed, or no usable claim came back. Refusals are JSON
 * through `errorResponse()` (`{ error, code, detail? }`).
 *
 * ── Who may ask about whom ──────────────────────────────────────────────────
 * The program is the ACTIVE team workspace, read from the workspace cookie by
 * `getWorkspaceContext()`, which already proved the viewer's membership — a
 * program id in the body would be a claim nobody checked, so none is read. The
 * player is resolved on that program's roster through `program_roster_full`
 * as the viewer (`getPlayerMatchSides`, the read the profile page itself
 * makes), or on its Opponents list (`getOpponentProfile`, likewise the
 * opponent page's own read); an id that names nobody there is a 404, whatever
 * else it names. A
 * personal workspace has no roster, so a roster player is a 404 too — the
 * viewer is signed in, there is simply no such resource for them here. It does
 * have opponents: there an opponent is resolved among the viewer's own matches
 * (`getPersonalOpponentProfile`), which reads no program.
 *
 * The third subject is the viewer themself: `{ "self": true }`, the card on
 * their own Statistics tab. It reads NO id — the season is the personal one
 * (`personal-season-server.ts`: `created_by = me`, no program, the seat
 * `viewerSide()` gives) for the `auth.getUser()` viewer `getWorkspaceContext()`
 * resolved, so there is nobody else it could be asked about and it is answered
 * in any workspace, a personal one included. It is also the only subject
 * written in the player voice (`seasonInsightVoice`): the route knows the
 * reader IS the subject, which a roster id can never tell it.
 *
 * The fourth is the team itself: `{ "team": true }`, the card on the team
 * Statistics page. It reads no id either — the program is the active team
 * workspace, the same one the roster subjects are resolved against, so a
 * personal workspace gets the same `not_a_program` refusal. The season is
 * every counted singles match the program played, each from the team's seat
 * (`readTeamMatchSides`, `team-season-server.ts`), read as the viewer: a
 * member sees the claim over the matches RLS lets them see. It is written in
 * the observer voice, about the program by name — one text for everybody in
 * it. `/api/team-insight` is Team Home's Focus card, a different contract.
 *
 * ── No service role ─────────────────────────────────────────────────────────
 * Every read runs as the viewer under RLS. The one service-role read the
 * page's season loader makes — the ball-paths file behind the Lob rows — is
 * not made here: `NO_BALL_PATHS` answers "no file" for every match, so those
 * two rows are unknown in the prompt and simply left out of it. The claim
 * loses nothing it should have had (a lob count is not a season's headline),
 * and the route touches nothing a signed-in member could not read themself.
 *
 * ── Who writes the figures ──────────────────────────────────────────────────
 * The model writes words and figure keys, never figures. Every number in the
 * description is the fold's own display text, swapped in here; a description
 * that typed a digit is dropped, and the card prints the line the page
 * composed from the same fold (`buildSeasonEvidence`) instead.
 */

/** The codes this route adds to the transport ones in `http.ts`. */
type PlayerInsightRefusalCode =
  "unauthenticated" | "not_a_program" | "player_not_found";

/**
 * `errorResponse()`'s input is typed to the match-video union; the Ask route
 * casts for its own codes the same way. The body shape is the helper's, and
 * that is identical.
 */
function refusal(
  code: PlayerInsightRefusalCode,
  status: number,
  message: string,
  detail: string,
): MatchVideoHttpError {
  return { code, status, message, detail } as unknown as MatchVideoHttpError;
}

function invalid(detail: string): HttpResult<never> {
  return { ok: false, error: transportError("invalid_request", detail) };
}

type PlayerInsightBody =
  | {
      /** A roster player, or an opponent of the active team. */
      subject: "player" | "opponent";
      /** A `program_roster_full.player_id`, lower-cased, or an opponent profile's id. */
      id: string;
    }
  /** The viewer's own season. No id: the session says who. */
  | { subject: "self" }
  /** The active team's season. No id: the workspace says which program. */
  | { subject: "team" };

/** The ids `opponentProfileId` makes: a hash, or a `scouted_players` uuid. */
const OPPONENT_ID = /^[a-z0-9-]{3,64}$/;

/**
 * `{ playerId }`, `{ opponentId }`, `{ self: true }` or `{ team: true }`,
 * exactly one, and nothing else. An unknown key is refused by name rather
 * than ignored, as every body here is, so a client that starts sending one
 * learns on its first request that it has no effect. A `playerId` that is not
 * a UUID is refused before the roster is read: a roster id is one, and the
 * RPC has nothing to say about anything else. `self` carries no id and is
 * only ever `true`: `false` would be a subject that names nobody. `team` is
 * the same: no id (the program is the workspace's), and only ever `true`.
 */
function parseBody(value: unknown): HttpResult<PlayerInsightBody> {
  if (!isPlainObject(value)) return invalid("body_type");
  for (const key of Object.keys(value)) {
    if (
      key !== "playerId" &&
      key !== "opponentId" &&
      key !== "self" &&
      key !== "team"
    )
      return invalid(`unexpected_field:${key}`);
  }
  const { playerId, opponentId, self, team } = value;
  if (team !== undefined) {
    if (
      playerId !== undefined ||
      opponentId !== undefined ||
      self !== undefined
    )
      return invalid("two_subjects");
    if (team !== true) return invalid("team_type");
    return { ok: true, value: { subject: "team" } };
  }
  if (self !== undefined) {
    if (playerId !== undefined || opponentId !== undefined)
      return invalid("two_subjects");
    if (self !== true) return invalid("self_type");
    return { ok: true, value: { subject: "self" } };
  }
  if (opponentId !== undefined) {
    if (playerId !== undefined) return invalid("two_subjects");
    if (typeof opponentId !== "string") return invalid("opponent_id_type");
    const id = opponentId.toLowerCase();
    if (!OPPONENT_ID.test(id)) return invalid("opponent_id_shape");
    return { ok: true, value: { subject: "opponent", id } };
  }
  if (typeof playerId !== "string") return invalid("player_id_type");
  if (!isUuid(playerId)) return invalid("player_id_not_uuid");
  return {
    ok: true,
    value: { subject: "player", id: playerId.toLowerCase() },
  };
}

/**
 * The season loader's one service-role dependency, answered without one: no
 * ball-paths file for any match, so the fold reads every match's lobs as
 * unknown (`lobKeys: null`) — never as "no lobs".
 */
const NO_BALL_PATHS: PlayerSeasonDeps = {
  loadBallPathsBody: async () => ({ ok: true, value: null }),
};

/**
 * Whether a body names a subject a personal workspace has (the viewer, or one
 * of their opponents), before it is validated — the one question the workspace
 * check below needs answered first.
 */
function namesPersonalSubject(raw: HttpResult<unknown>): boolean {
  return (
    raw.ok &&
    isPlainObject(raw.value) &&
    (Object.hasOwn(raw.value, "self") || Object.hasOwn(raw.value, "opponentId"))
  );
}

/**
 * The page's points cache, for the season this route reads again: the same
 * viewer, scope and points version, so a match the page just read is not
 * read twice. Without the lob keys: those come from the ball-paths file, the
 * page's one service-role read, and this route folds without it.
 */
function pointsOnly(
  caching: SeasonPointsCaching | null,
): SeasonPointsCaching | null {
  if (!caching) return null;
  const { lobs: _lobs, ...points } = caching;
  return points;
}

/** Who the claim is about, and their season read on demand. */
interface Subject {
  name: string;
  firstName: string;
  season: () => Promise<PlayerSeason>;
}

/** A player on the active program's roster, or null. */
async function rosterSubject(
  programId: string,
  playerId: string,
  /** The viewer's role: a player's claim leaves out what staff withhold. */
  role: ProgramRole | null,
): Promise<Subject | null> {
  const sides = await getPlayerMatchSides(programId, playerId);
  if (!sides) return null;
  return {
    ...rosterPlayerName(sides.roster),
    season: async () => {
      const supabase = await createClient();
      // The profile page's own rule (`getPlayerSeason`).
      const own = await sidesPlayersMaySee(
        supabase,
        programId,
        role,
        "statistics",
        sides.own,
      );
      return loadPlayerSeason(
        supabase,
        own,
        NO_BALL_PATHS,
        pointsOnly(await requestCaching(programId)),
      );
    },
  };
}

/**
 * An opponent of the active program as its profile page reads them, or null:
 * the viewer's own rows under RLS, so a player on the team gets a claim over
 * the meetings alone and nothing for somebody seen only on film.
 */
async function opponentSubject(
  programId: string,
  viewerId: string,
  profileId: string,
): Promise<Subject | null> {
  const profile = await getOpponentProfile(programId, viewerId, profileId);
  if (!profile) return null;
  return {
    name: profile.name,
    firstName: profile.firstName,
    season: async () =>
      loadScoutedSeason(await createClient(), profile.sides, null),
  };
}

/** An opponent of the viewer's own, in their personal workspace, or null. */
async function personalOpponentSubject(
  viewerId: string,
  profileId: string,
): Promise<Subject | null> {
  const profile = await getPersonalOpponentProfile(viewerId, profileId);
  if (!profile) return null;
  return {
    name: profile.name,
    firstName: profile.firstName,
    season: async () => ({
      ...(await loadSidesSeason(
        await createClient(),
        profile.sides,
        pointsOnly(await requestPersonalCaching()),
      )),
      opponentsCount: profile.opponentsCount,
    }),
  };
}

/**
 * The viewer themself. Never null: a signed-in viewer always has a personal
 * season, if an empty one (the 204 below). The name is unread — the player
 * voice's prompt and labels say "You" (`buildPlayerInsightPrompt`).
 *
 * `readPersonalMatchSides` + `loadPersonalSeason` rather than the request
 * wrapper `getPersonalSeason()`: that one hands the season the service-role
 * ball-paths reader, and this route reads nothing as the service role.
 */
function selfSubject(viewerId: string): Subject {
  return {
    name: "",
    firstName: "",
    season: async () => {
      const [supabase, myPlayerIds] = await Promise.all([
        createClient(),
        getMyPlayerIdsOrThrow(),
      ]);
      const sides = await readPersonalMatchSides(
        supabase,
        viewerId,
        myPlayerIds,
      );
      return loadPersonalSeason(
        supabase,
        sides,
        NO_BALL_PATHS,
        pointsOnly(await requestPersonalCaching()),
      );
    },
  };
}

/**
 * The active program itself. Never null: the workspace already resolved the
 * program and proved the viewer's membership, and a team with no counted
 * match is the 204 below. Both names are the program's — the team prompt
 * and the figure labels call it by that one name.
 *
 * `readTeamMatchSides` + `loadPlayerSeason` rather than the request wrapper
 * `getTeamSeason()`: that one hands the season the service-role ball-paths
 * reader, and this route reads nothing as the service role.
 */
function teamSubject(
  programId: string,
  programName: string,
  /** The viewer's role: a player's claim leaves out what staff withhold. */
  role: ProgramRole | null,
): Subject {
  return {
    name: programName,
    firstName: programName,
    season: async () => {
      const supabase = await createClient();
      const read = await readTeamMatchSides(supabase, programId);
      // The page's own rule (`getTeamSeason`): the same matches, or the
      // claim would quote figures the page does not show this viewer.
      const sides = await sidesPlayersMaySee(
        supabase,
        programId,
        role,
        "statistics",
        read.sides,
      );
      return loadPlayerSeason(
        supabase,
        sides,
        NO_BALL_PATHS,
        pointsOnly(await requestCaching(programId)),
      );
    },
  };
}

export async function POST(request: Request): Promise<Response> {
  const workspace = await getWorkspaceContext();
  if (!workspace) {
    return errorResponse(
      refusal("unauthenticated", 401, "Sign in to continue.", "no_session"),
    );
  }

  // Read before the workspace check, because a personal workspace answers two
  // subjects: the viewer and their own opponents. Any other body is refused
  // there as `not_a_program`, whatever it holds, valid or not.
  const raw = await readBoundedJson(request);

  // `team` is not: in a personal workspace there is no program for it to be
  // about, so it is refused here with the roster subjects.
  const { active } = workspace;
  if (active.kind !== "team" && !namesPersonalSubject(raw)) {
    return errorResponse(
      refusal(
        "not_a_program",
        404,
        "Switch to a team workspace to read a player's season.",
        "personal_workspace",
      ),
    );
  }

  if (!raw.ok) return errorResponse(raw.error);
  const parsed = parseBody(raw.value);
  if (!parsed.ok) return errorResponse(parsed.error);

  // The player, as the viewer, for the WORKSPACE's program — the id the
  // cookie resolved to, never one from the body.
  // Inside a try: the reads fail closed (they throw), and a throw answers
  // through `errorResponse` like every other refusal here.
  const body = parsed.value;
  const { subject } = body;
  let found: Subject | null;
  try {
    found =
      body.subject === "self"
        ? selfSubject(workspace.viewer.id)
        : body.subject === "team"
          ? teamSubject(active.id, active.name, active.role)
          : body.subject === "opponent"
            ? active.kind === "team"
              ? await opponentSubject(active.id, workspace.viewer.id, body.id)
              : await personalOpponentSubject(workspace.viewer.id, body.id)
            : await rosterSubject(active.id, body.id, active.role);
  } catch (err) {
    console.error("[player-insight] could not read the player's matches", err);
    return errorResponse(transportError("internal_error", "matches_read"));
  }
  if (!found) {
    return errorResponse(
      subject === "opponent"
        ? refusal(
            "player_not_found",
            404,
            "This player is not one of your opponents.",
            "not_an_opponent",
          )
        : refusal(
            "player_not_found",
            404,
            "This player is not on the roster.",
            "not_on_roster",
          ),
    );
  }

  // The season, folded as the page folds it, minus the file read above. The
  // loader fails closed — a points read that fails throws rather than
  // dropping the match — and a season short one match is not a season to
  // write a claim about, so the throw is the 500 here.
  //
  // This is a second read of the season the page just folded: `cache()` does
  // not span requests. The card's cache is the viewer's `sessionStorage`,
  // keyed on the season signature, so a visit in the same tab that changes
  // nothing never POSTs here at all. What keeps a POST cheap is the loader's
  // own bounds (matches the report would not draw are never read, and the
  // per-match points reads run a few at a time, `SEASON_READ_CONCURRENCY`),
  // the page's points cache (`pointsOnly`), and the claim kept below.
  let season: PlayerSeason;
  try {
    season = await found.season();
  } catch (err) {
    console.error("[player-insight] could not read the season", err);
    return errorResponse(transportError("internal_error", "season_read"));
  }

  // Nothing analyzed, no claim — the same 204 the Focus-card routes answer
  // with, and for the same reason: this only refuses to invent a judgement.
  // The card never asks for a player with nothing analyzed, so this is a
  // race (a match un-analyzed between the page and the request) or a client
  // asking on its own.
  if (season.analyzed === 0) return new Response(null, { status: 204 });

  const { name, firstName } = found;

  // A claim already written for this viewer about this season is answered
  // again as it was (`player-insight-cache.ts`): a new tab must not spend a
  // model call, or read differently, for figures that have not moved.
  const cacheKey = playerInsightCacheKey({
    viewerId: workspace.viewer.id,
    workspace: active.kind === "team" ? active.id : "personal",
    subject: "id" in body ? `${body.subject}:${body.id}` : body.subject,
    name,
    signature: seasonInsightSignature(season),
  });
  const kept = playerInsightCache.get(cacheKey);
  if (kept) return jsonResponse(kept);

  let iterable: AsyncIterable<string>;
  try {
    iterable = await getLLMStream(
      buildPlayerInsightPrompt({
        name,
        firstName,
        matchesPlayed: season.matchesPlayed,
        analyzed: season.analyzed,
        groups: season.groups,
        tallies: season.tallies,
        subject,
        personal: active.kind !== "team",
      }),
      [
        {
          role: "user",
          content:
            subject === "team"
              ? "Generate this team's season insight."
              : "Generate this player's season insight.",
        },
      ],
      createLLMObservabilityContext(workspace.viewer.id),
      { span: "player.insight", model: INSIGHT_MODEL },
    );
  } catch (err) {
    console.error("LLM adapter error:", err);
    return errorResponse(transportError("internal_error", "stream_open"));
  }

  let answer = "";
  try {
    for await (const chunk of iterable) answer += chunk;
  } catch (err) {
    console.error("[player-insight] the model's stream failed", err);
    return errorResponse(transportError("internal_error", "stream_read"));
  }

  const insight = resolvePlayerInsight(
    answer,
    seasonFigures(
      season.analyzed,
      season.groups,
      firstName,
      seasonInsightVoice(subject),
    ),
  );
  if (!insight) return new Response(null, { status: 204 });
  if (isKeepableInsight(insight)) playerInsightCache.set(cacheKey, insight);
  return jsonResponse(insight);
}
