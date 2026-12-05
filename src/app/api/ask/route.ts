/**
 * `POST /api/ask` — one question about the signed-in player's own matches,
 * or, with `programId`, about the matches of a program they are a member of,
 * answered as a stream (design "Route", "Error handling"; plan step 7).
 *
 * The HTTP shell around `src/lib/services/ask/ask.ts`. Everything that can be
 * refused is refused here, as JSON through `errorResponse()`, BEFORE the
 * stream opens; once it is open the answer is `200 application/x-ndjson` and
 * a failure is an `error` event inside it (`events.ts`).
 *
 * The ladder, in order — each rung answers before the next one reads anything:
 *
 *   403 cross_origin            not a request from a page this app served
 *   401 unauthenticated         no session
 *   413 request_too_large       a body over 4096 bytes
 *   400 invalid_request         not a JSON object, an unknown key, an empty or
 *                               over-long question, malformed or too many
 *                               tags, a `programId` that is not a uuid, a tag
 *                               that is not in scope
 *   403 not_a_member            `programId` is not a program the viewer
 *                               belongs to (before anything of it is read)
 *   404 conversation_not_found  `conversationId` is not the viewer's, or was
 *                               asked in the other workspace
 *   409 no_matches              the scope has no match
 *   429 ask_limit_reached       `ask_reserve_question()` refused
 *   500 internal_error          the matches or the conversation could not be
 *                               read, the service
 *                               key is not configured, the reservation
 *                               failed, the stream did not open
 *
 * Same origin before the session, as every other mutation here does it
 * (`uploads.ts`, the cancel route): a cross-site caller learns nothing about
 * whether a session exists.
 *
 * Nothing from the browser is trusted beyond the question's own words. A tag
 * is `{ kind, id }` and is re-resolved against the viewer's matches
 * (`resolveAskTags()`); the conversation is re-read through RLS; and the 429
 * is `ask_reserve_question()`'s own refusal — no count is read and compared
 * here.
 *
 * Every database call rides the cookie-authenticated client but four:
 * `ask_run_query`, `ask_run_team_query` and `ask_release_question` are
 * executable by `service_role` only, so that a signed-in user cannot run
 * SQL of their own through them from the browser. `createAskDatabase()`
 * (`src/lib/services/ask/database.ts`) sends exactly those three to the
 * service-role client, with this request's `auth.getUser()` id as the viewer
 * — never anything from the body. The fourth, `ask_similar_examples`, is
 * read here before the orchestrator runs, through `retrieveAskExamples()`
 * (`src/lib/services/ask/examples.ts`) with the same viewer pinned the same
 * way; that file says why it is not on `database.ts`'s list. This route
 * reads no table through the service role. A deployment without the service
 * key refuses with a 500 before a question is reserved.
 *
 * Coach mode (`src/lib/services/ask/coach.ts`): with `ASK_COACH_MODE` on, a
 * team question from the program's owner or coach is answered by the prompt
 * variant that may recommend. The role is the workspace read's, decided
 * here, and such an answer is never cached — the cache is keyed by question,
 * tags and scope, and a coach's answer replayed to a player of the same
 * program would recommend to someone Ask promised not to.
 *
 * A team question (`programId`) is the same ladder over the program's rows.
 * Membership is `getWorkspaceContext()`'s answer — the id must be one of the
 * viewer's team workspaces — and it is asked here even though the database
 * asks again (`ask.my_match_ids()` returns a non-member nothing): the route
 * says 403 rather than "no matches". Any member may ask, whatever their role.
 * Whose monthly questions it spends — the team's pool or the asker's own — is
 * `ask_reserve_question()`'s to say (`allowance.ts`).
 *
 * `no_matches` is decided from `getAskTagOptions()` — the scope's matches,
 * the rows `ask.matches` holds and the same emptiness the page reads as day
 * zero. Whether a match has statistics yet is not asked here: a
 * question about one that has none ends as a `no_data` event, which costs
 * nothing.
 */

import {
  flushPostHogAfterResponse,
  getPostHogServerClient,
  isLLMConfigured,
} from "@/lib/llm/adapter";
import { embedText } from "@/lib/llm/embeddings";
import { ndjsonStreamResponse } from "@/lib/llm/stream-response";
import { isUuid } from "@/lib/admin/validation";
import {
  getAskConversation,
  getAskPageSeats,
  getAskQuota,
  getAskTagOptions,
  type AskTagOptions,
} from "@/lib/data/ask-server";
import {
  askLimitSentence,
  type AskLimitDetail,
} from "@/lib/services/ask/allowance";
import {
  conversationTurnsFromMessages,
  previousPlanFromMessages,
  reserveAskQuestion,
  type AskDatabase,
  type AskModel,
  type AskQuestionInput,
} from "@/lib/services/ask/ask";
import {
  askCacheKey,
  captureAskAnswer,
  readAskCache,
  readAskDataVersion,
  replayCachedAnswer,
} from "@/lib/services/ask/cache";
import { isAskAgentEnabled } from "@/lib/services/ask/agent";
import { askCoachMode, isAskCoachModeEnabled } from "@/lib/services/ask/coach";
import { askUploadAccess, readAppHelp } from "@/lib/services/ask/app-help";
import { retrieveAskExamples } from "@/lib/services/ask/examples";
import { askAdapterModel, askStageModels } from "@/lib/services/ask/model";
import {
  askRunProperties,
  askRunRow,
  recordAskRun,
  type AskRunRecord,
} from "@/lib/services/ask/runs";
import {
  createAskDatabase,
  type AskRpcClient,
} from "@/lib/services/ask/database";
import {
  MAX_ASK_QUESTION_LENGTH,
  type AskEvent,
} from "@/lib/services/ask/events";
import { PERSONAL_ASK_SCOPE, type AskScope } from "@/lib/services/ask/scope";
import {
  ASK_TAG_KINDS,
  MAX_ASK_TAGS,
  resolveAskTags,
  type AskTagKind,
  type AskTagRequest,
} from "@/lib/services/ask/tags";
import {
  checkSameOrigin,
  errorResponse,
  isPlainObject,
  readBoundedJson,
  transportError,
  type HttpResult,
  type MatchVideoHttpError,
} from "@/lib/services/match-video/http";
import { siteUrl } from "@/lib/site-url";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import type { Workspace } from "@/lib/workspace/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/**
 * A question is two model calls on the common path and five on the worst
 * (three plan attempts, a pattern read, the answer), each a second or two,
 * plus the queries: well inside a minute, and a question that is not is one
 * to cut off rather than let run.
 */
export const maxDuration = 60;

/**
 * When the provider calls are stopped, from the start of the request: early
 * enough that a slow question still fails as an event and gives its
 * reservation back before the platform kills the function at `maxDuration`.
 */
const ASK_DEADLINE_MS = 50_000;

/* -------------------------------------------------------------------------
 * Refusals
 * ---------------------------------------------------------------------- */

/** The codes this route adds to the transport ones in `http.ts`. */
type AskRefusalCode =
  | "unauthenticated"
  | "not_a_member"
  | "conversation_not_found"
  | "no_matches"
  | "ask_limit_reached";

/**
 * `errorResponse()`'s input is typed to the match-video union; the cancel
 * route casts for its own codes the same way. The body shape is what the
 * helper owns, and that is identical.
 */
function refusal(
  code: AskRefusalCode,
  status: number,
  message: string,
  detail: string,
): MatchVideoHttpError {
  return { code, status, message, detail } as unknown as MatchVideoHttpError;
}

/** A 400, with its own sentence where the composer has something to say. */
function invalidError(detail: string, message?: string): MatchVideoHttpError {
  const error = transportError("invalid_request", detail);
  return message ? { ...error, message } : error;
}

function invalid(detail: string, message?: string): HttpResult<never> {
  return { ok: false, error: invalidError(detail, message) };
}

const QUESTION_EMPTY_MESSAGE = "Type a question first.";
const QUESTION_TOO_LONG_MESSAGE = `That question is too long. Keep it under ${MAX_ASK_QUESTION_LENGTH} characters.`;
const TOO_MANY_TAGS_MESSAGE = `A question can carry at most ${MAX_ASK_TAGS} tags.`;

/* -------------------------------------------------------------------------
 * Body
 * ---------------------------------------------------------------------- */

interface AskBody {
  question: string;
  tags: AskTagRequest[];
  conversationId: string | null;
  /** The program a team question is about; null for a personal one. */
  programId: string | null;
}

const BODY_KEYS: ReadonlySet<string> = new Set([
  "conversationId",
  "programId",
  "question",
  "tags",
]);

/**
 * `{ conversationId?, programId?, question, tags? }`. Unknown keys are refused by name,
 * as every mutation body in this app is: a client that starts sending a
 * field learns on its first request that it has no effect. Keys beyond
 * `kind` and `id` on a TAG are dropped instead — a label sent with one is
 * never read (`tags.ts`), and the composer's own tag objects carry one.
 */
function parseAskBody(value: unknown): HttpResult<AskBody> {
  if (!isPlainObject(value)) return invalid("body_type");
  for (const key of Object.keys(value)) {
    if (!BODY_KEYS.has(key)) return invalid(`unexpected_field:${key}`);
  }

  if (typeof value.question !== "string") return invalid("question_type");
  const question = value.question.trim();
  if (question === "") return invalid("question_empty", QUESTION_EMPTY_MESSAGE);
  if (question.length > MAX_ASK_QUESTION_LENGTH) {
    return invalid("question_too_long", QUESTION_TOO_LONG_MESSAGE);
  }

  const rawTags = value.tags ?? [];
  if (!Array.isArray(rawTags)) return invalid("tags_type");
  if (rawTags.length > MAX_ASK_TAGS) {
    return invalid("too_many_tags", TOO_MANY_TAGS_MESSAGE);
  }
  const tags: AskTagRequest[] = [];
  for (const tag of rawTags as unknown[]) {
    if (
      !isPlainObject(tag) ||
      !ASK_TAG_KINDS.includes(tag.kind as AskTagKind) ||
      typeof tag.id !== "string" ||
      tag.id.trim() === ""
    ) {
      return invalid("tag_shape");
    }
    tags.push({ kind: tag.kind as AskTagKind, id: tag.id });
  }

  const rawConversation = value.conversationId ?? null;
  if (rawConversation !== null && typeof rawConversation !== "string") {
    return invalid("conversation_id_type");
  }

  // Null and absent are both "a personal question". Anything else must be a
  // uuid: it is about to be compared with the viewer's workspaces and handed
  // to Postgres as one.
  const rawProgram = value.programId ?? null;
  if (rawProgram !== null && !isUuid(rawProgram)) {
    return invalid("program_id_type");
  }

  return {
    ok: true,
    value: {
      question,
      tags,
      conversationId: rawConversation,
      programId: rawProgram,
    },
  };
}

/* -------------------------------------------------------------------------
 * The limit
 * ---------------------------------------------------------------------- */

/**
 * The 429. Reached only from `ask_reserve_question()`'s refusal. `detail` is
 * what the page's meter shows, so it goes out as `clientDetail` and survives
 * production; when the function's message did not carry it, the meter's own
 * read (`ask_quota()`) supplies it, and failing that the refusal goes without.
 * A paid plan's fair use has no figure in it, here or in the sentence.
 */
async function limitReached(detail: AskLimitDetail | null, scope: AskScope) {
  let limit = detail;
  if (!limit) {
    const quota = await getAskQuota(
      scope.kind === "team" ? scope.programId : undefined,
    ).catch(() => null);
    // A 429 is only ever a limited account's; one with none left to reach
    // has nothing to say.
    limit = quota?.limitReached
      ? { payer: quota.payer, cap: quota.cap, resetsOn: quota.resetsOn }
      : null;
  }
  return errorResponse(
    refusal("ask_limit_reached", 429, askLimitSentence(limit), "month_spent"),
    limit
      ? {
          payer: limit.payer,
          used: limit.cap,
          cap: limit.cap,
          resets_on: limit.resetsOn,
          limit_reached: true,
        }
      : undefined,
  );
}

/* -------------------------------------------------------------------------
 * The stream
 * ---------------------------------------------------------------------- */

/**
 * Make a generator that will never be read give its reservation back.
 * `askQuestion()` releases in its own `finally`, and a `finally` only runs
 * for a generator that has started — `.return()` on a fresh one ends it
 * without entering the body. So: one step in (its first event is a status
 * line, with no side effect before it), then out.
 */
async function abandon(events: AsyncGenerator<AskEvent, void, undefined>) {
  try {
    await events.next();
    await events.return();
  } catch (error) {
    console.error("[ask] could not abandon an unopened answer", {
      error: error instanceof Error ? error.message : String(error),
    });
  }
}

/* -------------------------------------------------------------------------
 * Handler
 * ---------------------------------------------------------------------- */

export async function POST(request: Request): Promise<Response> {
  const started = Date.now();
  // The browser closing the tab, or the deadline: either stops the provider.
  const signal = AbortSignal.any([
    request.signal,
    AbortSignal.timeout(ASK_DEADLINE_MS),
  ]);
  const origin = checkSameOrigin(request, [siteUrl()]);
  if (origin) return errorResponse(origin);

  const supabase = await createClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();
  if (authError || !user) {
    return errorResponse(
      refusal(
        "unauthenticated",
        401,
        "Sign in to ask a question.",
        "no_session",
      ),
    );
  }

  const raw = await readBoundedJson(request);
  if (!raw.ok) return errorResponse(raw.error);
  const parsed = parseAskBody(raw.value);
  if (!parsed.ok) return errorResponse(parsed.error);
  const body = parsed.value;

  // The scope. A program id from the browser names a workspace; whether the
  // viewer is in it is read here, before a row of the program is.
  let scope: AskScope = PERSONAL_ASK_SCOPE;
  // Coach mode: the flag, a team scope and the viewer's role in the program,
  // the last read off the same workspace list as the membership (`coach.ts`).
  let coach = false;
  // Team scope: the membership-checked workspace, for what this viewer may do
  // on the program's upload page if the question asks (`app-help.ts`).
  let teamWorkspace: Workspace | null = null;
  if (body.programId !== null) {
    // A read that failed is not an answer. Only a list that was read and
    // does not hold the program says "not a member"; a thrown read — or one
    // that came back empty for a viewer this request has just authenticated —
    // is the server's fault and is worth asking again, so it leaves as the
    // retryable error rather than a sentence telling a member they are not
    // one.
    let workspaces: Awaited<ReturnType<typeof getWorkspaceContext>>;
    try {
      workspaces = await getWorkspaceContext();
    } catch (error) {
      console.error("[ask] could not read the viewer's workspaces", {
        error: error instanceof Error ? error.message : String(error),
      });
      return errorResponse(transportError("internal_error", "workspace_read"));
    }
    if (!workspaces) {
      console.error("[ask] could not read the viewer's workspaces", {
        error: "no workspace context for a signed-in viewer",
      });
      return errorResponse(transportError("internal_error", "workspace_read"));
    }
    const program = workspaces.available.find(
      (workspace) =>
        workspace.kind === "team" && workspace.id === body.programId,
    );
    if (!program) {
      return errorResponse(
        refusal(
          "not_a_member",
          403,
          "You are not a member of this program.",
          "program_not_available",
        ),
      );
    }
    scope = {
      kind: "team",
      programId: program.id,
      programName: program.name,
    };
    coach = askCoachMode({
      enabled: isAskCoachModeEnabled(),
      scope,
      role: program.role,
    });
    teamWorkspace = program;
  }
  const team = scope.kind === "team";

  // A question about using the app ("I want to upload a match") is answered
  // with the page that does it (`app-help.ts`). Read here, before the
  // embedding, the cache and the reservation: it needs none of them, and a
  // viewer with no questions left still gets the link.
  // The upload rules are read lazily: only once the question has asked to
  // upload, so a team question about the matches never reads them.
  const uploadWorkspace = teamWorkspace;
  const appHelp = readAppHelp(
    body.question,
    scope,
    uploadWorkspace ? () => askUploadAccess(uploadWorkspace) : undefined,
  );

  // The question's embedding, for the nearest rated examples (`examples.ts`).
  // Started here, beside the reads, since it needs nothing but the question;
  // null at once when no provider is configured, and null on any failure.
  // Its own controller beside the request's signal, so a cache hit below can stop it:
  // a replayed answer has no use for the vector.
  const embeddingAbort = new AbortController();
  const embedding: Promise<number[] | null> =
    isLLMConfigured() && !appHelp
      ? embedText(body.question, {
          signal: AbortSignal.any([signal, embeddingAbort.signal]),
        }).catch(() => null)
      : Promise.resolve(null);

  // The answer cache's data version (see "The answer cache" below) needs
  // only the viewer's own client and the scope, so it starts here too, beside
  // the reads, rather than waiting on them. `ask_data_version` is a
  // user-client call (`database.ts` routes nothing else), so it goes straight
  // to the session client. A read that throws is a miss, like one that
  // fails; on a refusal below its answer is simply never awaited.
  const dataVersionRead: Promise<string | null> =
    isLLMConfigured() && !coach && !body.conversationId && !appHelp
      ? readAskDataVersion(
          { rpc: (fn, args) => supabase.rpc(fn, args) },
          scope,
        ).catch(() => null)
      : Promise.resolve(null);

  // The two reads that need nothing from each other go out together, both
  // for the viewer this request has just authenticated: the tag options
  // (server-derived — never the browser's word for them) and, for a
  // follow-up, the conversation. Each is reported on its own below, in the
  // order the refusals always came.
  const [optionsRead, conversationRead] = await Promise.allSettled([
    getAskTagOptions(body.programId, user.id),
    body.conversationId
      ? getAskConversation(body.conversationId, body.programId, user.id)
      : Promise.resolve(null),
  ]);

  if (optionsRead.status === "rejected") {
    const error: unknown = optionsRead.reason;
    console.error("[ask] could not read the viewer's matches", {
      error: error instanceof Error ? error.message : String(error),
    });
    return errorResponse(transportError("internal_error", "matches_read"));
  }
  const options: AskTagOptions = optionsRead.value;

  const resolved = resolveAskTags(body.tags, options, scope);
  if (!resolved.ok) {
    return errorResponse(invalidError("tag_not_resolved", resolved.reason));
  }

  // Null for an id that is malformed, unknown, someone else's or from the
  // other workspace — all the same answer, so the field cannot be used to
  // probe. A read that failed throws, and is the server's fault: retryable,
  // never "not found".
  if (conversationRead.status === "rejected") {
    const error: unknown = conversationRead.reason;
    console.error("[ask] could not read the conversation", {
      error: error instanceof Error ? error.message : String(error),
    });
    return errorResponse(transportError("internal_error", "conversation_read"));
  }
  const conversation = conversationRead.value;
  if (body.conversationId && !conversation) {
    return errorResponse(
      refusal(
        "conversation_not_found",
        404,
        "This conversation is not available.",
        "not_visible",
      ),
    );
  }

  if (options.matches.length === 0) {
    return errorResponse(
      refusal(
        "no_matches",
        409,
        team
          ? "Add a team match before you ask a question."
          : "Add a match before you ask a question.",
        team ? "no_program_match" : "no_personal_match",
      ),
    );
  }

  // The three server-only functions need the service role (`database.ts`).
  // `createAdminClient()` throws when the key is unset: that is this
  // deployment's fault, answered here — before a question is reserved — and
  // not as a crash. Mock mode runs its sample plan through the same query
  // function, so it needs the key too.
  let service: AskRpcClient;
  try {
    const admin = createAdminClient();
    service = { rpc: (fn, args) => admin.rpc(fn, args) };
  } catch (error) {
    console.error("[ask] the service-role client could not be built", {
      error: error instanceof Error ? error.message : String(error),
    });
    return errorResponse(
      transportError("internal_error", "service_role_unavailable"),
    );
  }
  // The viewer is `user.id` from this request's own `auth.getUser()` above.
  const db: AskDatabase = createAskDatabase({
    user: { rpc: (fn, args) => supabase.rpc(fn, args) },
    service,
    viewerId: user.id,
  });
  // One trace per question, a model per stage, and the browser closing the
  // tab or the deadline aborting the provider request too (`model.ts`).
  const model: AskModel = askAdapterModel({
    userId: user.id,
    signal,
  });
  const stageModels = askStageModels();
  // Every question leaves a row in ask_runs (as the asker) and one `ask_run`
  // event in PostHog (without the question's text), however it ended.
  // Neither can fail the answer: a run that could not be recorded is logged
  // and that is all.
  const onRun = async (run: AskRunRecord) => {
    const recorded = await db.rpc("ask_record_run", {
      p_run: askRunRow(run),
    });
    if (recorded.error) {
      console.warn("[ask] could not record the run", {
        sqlstate: recorded.error.code,
        error: recorded.error.message,
      });
    }
    const posthog = getPostHogServerClient();
    if (posthog) {
      posthog.capture({
        distinctId: user.id,
        event: "ask_run",
        properties: askRunProperties(run, scope),
      });
      flushPostHogAfterResponse(posthog);
    }
  };

  // ── The answer cache ───────────────────────────────────────────────────
  // The same question over unchanged data is answered from what was streamed
  // for it last time: no reservation, no model, no query (`cache.ts`). The
  // version is a hash over the viewer's matches in scope and their
  // statistics' update times, so any change to the data is a miss. Mock mode
  // is never cached, nor is coach mode (see the header), and a cache that
  // cannot be read is a miss too. Nor is a follow-up: its meaning rests on
  // the conversation, which the key does not carry, so "and on second
  // serves?" must never replay a standalone answer.
  const cacheKey = askCacheKey({
    question: body.question,
    tags: resolved.tags,
    scope,
  });
  const dataVersion = await dataVersionRead;
  const cached = dataVersion
    ? await readAskCache(db, { key: cacheKey, version: dataVersion, scope })
    : null;

  let events: AsyncGenerator<AskEvent, void, undefined>;
  if (cached) {
    // A replay needs no examples: stop the embedding, skip the vector search.
    embeddingAbort.abort();
    events = replayCachedAnswer({
      db,
      cached,
      question: body.question,
      tags: resolved.tags,
      conversationId: conversation?.id ?? null,
      scope,
      onRun,
    });
  } else {
    // Everything that could refuse has. From here a question is spent (unless
    // this is mock mode, which spends nothing), so the only statements left
    // are the two that hand the reservation to the generator that owns it.
    // The nearest examples, through the service client with this request's
    // viewer pinned — the fourth service-role call, explained in
    // `examples.ts`. Only on a miss, and beside the reservation.
    const examplesRead = appHelp
      ? undefined
      : retrieveAskExamples({
          service,
          viewerId: user.id,
          scope,
          embedding,
        });
    // Agent mode's toolbox lives beside the MCP server, whose SDK a route
    // without the flag has no use for: loaded only with it on, and before
    // the reservation, so a failed load spends nothing.
    const agentTools =
      isAskAgentEnabled() && !appHelp
        ? {
            ...(await import("@/lib/services/mcp/server")),
            ...(await import("@/lib/services/mcp/user-reads")),
          }
        : null;
    // An app-help answer spends nothing, so it reserves nothing.
    const reserved = appHelp
      ? ({ ok: true, reservation: null } as const)
      : await reserveAskQuestion(db, model, scope);
    if (!reserved.ok) {
      if (reserved.code === "ask_limit_reached") {
        return limitReached(reserved.detail, scope);
      }
      console.error("[ask] could not reserve a question", {
        error: reserved.message,
      });
      return errorResponse(transportError("internal_error", "reserve_failed"));
    }

    const input: AskQuestionInput = {
      db,
      model,
      now: () => new Date(),
      question: body.question,
      tags: resolved.tags,
      conversation: conversation
        ? conversationTurnsFromMessages(conversation.messages)
        : [],
      previousPlan: conversation
        ? previousPlanFromMessages(conversation.messages)
        : null,
      conversationId: conversation?.id ?? null,
      reservation: reserved.reservation,
      appHelp,
      scope,
      pageSeats: getAskPageSeats,
      // In flight: the orchestrator awaits it after the "planning" status.
      examples: examplesRead,
      coach,
      // Agent mode (`ASK_AGENT=1`, `agent.ts`): the planner may look first,
      // through the connector's read tools bound to this question's scope.
      // The table reads run as the signed-in user; the queries go through
      // the database above, so nothing new reaches the service role.
      ...(agentTools
        ? {
            agent: {
              toolbox: (questionDb: AskDatabase) =>
                agentTools.createAskAgentToolbox({
                  db: questionDb,
                  reads: agentTools.createMcpUserReads(supabase, user.id),
                  userId: user.id,
                  scope,
                }),
            },
          }
        : {}),
    };
    const recorded = (run: AskQuestionInput) =>
      recordAskRun(run, {
        preStreamMs: Date.now() - started,
        // A help answer calls no model, so its run names none.
        planModel: appHelp ? null : stageModels.plan,
        answerModel: appHelp ? null : stageModels.answer,
        onRun,
      });
    events = dataVersion
      ? captureAskAnswer(input, recorded, {
          key: cacheKey,
          version: dataVersion,
        })
      : recorded(input);
  }

  try {
    const response = ndjsonStreamResponse(events);
    // Per-caller, like every refusal above.
    response.headers.set("Cache-Control", "private, no-store");
    return response;
  } catch (error) {
    console.error("[ask] could not open the answer stream", {
      error: error instanceof Error ? error.message : String(error),
    });
    await abandon(events);
    return errorResponse(transportError("internal_error", "stream_open"));
  }
}
