// supabase/functions/generate-insights/index.ts

import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const GEMINI_API_KEY = Deno.env.get("GEMINI_KEY");
/**
 * gemini-2.5-flash is closed to new Google Cloud projects ("limiting access to
 * the 2.5 models to users who have actively used them in the past"), so the
 * paid key moved in 2026-09-28 was refused with a 404. 3.5 Flash replaced
 * 3.5 Flash-Lite on 2026-09-29 after a 16-match side-by-side (better
 * headlines, no wrong figures); it takes ~14 s a call against ~3 s.
 */
const GEMINI_MODEL = "gemini-3.5-flash";

/**
 * The video webhook waits this long on the function (`INSIGHTS_CAP_MS` in
 * `src/lib/services/splitstep/request-insights.ts`). A rejected first answer
 * is asked for again only while a whole second call still fits inside it —
 * the slowest Flash call seen was 18.6 s — and that call is cut off at
 * `DB_WRITE_MARGIN_MS` before the wait ends, keeping the first answer. The
 * caller's clock starts before this one does (the network hop, a cold boot),
 * so `CALLER_HEAD_START_MS` is taken off the wait up front.
 */
const WEBHOOK_WAIT_MS = 35_000;
const CALLER_HEAD_START_MS = 3_000;
const RETRY_NEEDS_MS = 20_000;
const DB_WRITE_MARGIN_MS = 1_500;
const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const SUPABASE_SERVICE_ROLE_KEY =
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const POSTHOG_PROJECT_TOKEN = Deno.env.get("POSTHOG_PROJECT_TOKEN");
const POSTHOG_HOST = Deno.env.get("POSTHOG_HOST");

/**
 * Gemini's transient refusals — 429 rate limit, 500, 503 "high demand" — used
 * to end the review for good: every caller swallows this function's failure and
 * nothing asks again, so the match simply never got one. Two more tries with
 * backoff ride out a spike. Any other status is the request's own fault and is
 * returned at once.
 *
 * Kept short on purpose: `deriveAndPublish` caps its wait on this function, so
 * backing off past that cap would only finish after nobody is waiting.
 */
const RETRY_STATUSES = new Set([429, 500, 503]);
const RETRY_DELAYS_MS = [1500, 4000];

async function fetchWithRetry(
  url: string,
  init: RequestInit,
): Promise<Response> {
  for (let attempt = 0; ; attempt++) {
    const delay = RETRY_DELAYS_MS[attempt];
    try {
      const response = await fetch(url, init);
      if (!RETRY_STATUSES.has(response.status) || delay === undefined) {
        return response;
      }
      console.warn(
        `Gemini returned ${response.status}; retrying (attempt ${attempt + 2})`,
      );
      await response.body?.cancel();
    } catch (err) {
      // A deliberately cut-off call is over; backing off would only waste
      // the time the cut-off was saving.
      if (delay === undefined || init.signal?.aborted) throw err;
      console.warn(
        `Gemini request threw; retrying (attempt ${attempt + 2}):`,
        err instanceof Error ? err.message : String(err),
      );
    }
    await new Promise((r) => setTimeout(r, delay + Math.random() * 500));
  }
}

/**
 * Analytics only — nothing here may fail or stall the review. Every step,
 * trace id included, sits inside the try, and PostHog gets three seconds.
 */
async function captureGeminiGeneration({
  userId,
  latency,
}: {
  userId?: string;
  latency: number;
}): Promise<void> {
  if (!POSTHOG_PROJECT_TOKEN || !POSTHOG_HOST || !userId) return;

  try {
    const traceId = crypto.randomUUID();
    const response = await fetch(new URL("/i/v0/e/", POSTHOG_HOST).toString(), {
      method: "POST",
      signal: AbortSignal.timeout(3000),
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        api_key: POSTHOG_PROJECT_TOKEN,
        event: "$ai_generation",
        properties: {
          distinct_id: userId,
          $ai_trace_id: traceId,
          $ai_session_id: null,
          $ai_span_name: "generate_match_insights",
          $ai_model: GEMINI_MODEL,
          $ai_provider: "gemini",
          // No $ai_input / $ai_output_choices: the prompt and reply carry
          // player first names and stats, so only usage is recorded — the
          // same privacy mode the app's LLM adapter uses.
          $ai_latency: latency,
          $ai_http_status: 200,
        },
      }),
    });

    if (!response.ok) {
      console.warn("PostHog AI generation capture failed:", response.status);
    }
  } catch (error) {
    console.warn("PostHog AI generation capture threw:", error);
  }
}

/**
 * The match report's insight card shows a summary's first sentence as its
 * headline and the rest as the description beneath it
 * (`src/components/dashboard/matches/match-detail/insight-text.ts`). The
 * model writes the two as separate fields and `summary` is composed from
 * them, so every reader of `summary` keeps working and the card's split
 * lands exactly on the headline.
 */
const HEADLINE_MAX_CHARS = 90;
const SUMMARY_MAX_CHARS = 350;

const PLAYER_KEYS = ["player1", "player2"] as const;

/**
 * Words whose period the card's splitter reads as an abbreviation's, so a
 * headline ending on one never splits from its description. A copy of
 * `ABBREVIATIONS` in `insight-text.ts`, which this function cannot import.
 */
const ABBREVIATIONS = new Set([
  "vs",
  "v",
  "mr",
  "mrs",
  "ms",
  "dr",
  "st",
  "jr",
  "sr",
  "approx",
  "etc",
]);

/** A headline's last word, when the splitter would take its period as an abbreviation's. */
function endsOnAbbreviation(headline: string): boolean {
  const word = (/(\S+)\.$/.exec(headline)?.[1] ?? "").replace(/^[("'“‘]+/, "");
  return (
    /^[A-Za-z]$/.test(word) ||
    /^(?:[A-Za-z]\.)+[A-Za-z]$/.test(word) ||
    ABBREVIATIONS.has(word.toLowerCase().replace(/\./g, ""))
  );
}

/**
 * The prompt's voice rules, checked: no coach "we" (lowercase "us", so "US
 * Open" is not caught) and never the prompt's own Player 1 / Player 2 labels.
 */
const COACH_VOICE = /\b(?:[Ww]e|us|[Oo]ur|[Ll]et['’]s)\b/;
const PLAYER_LABEL = /\bplayer\s*[12]\b/i;

type PlayerSummary = {
  focus?: string;
  headline?: string;
  description?: string;
  summary?: string;
  observer_headline?: string;
  observer_description?: string;
  observer_summary?: string;
};

/**
 * The observer voice: the same headline and description written ABOUT the
 * player, for a reader who is not them — a coach or teammate opening the
 * report, anyone sent its share link. The app shows it wherever the viewer is
 * not the player the summary speaks to (`src/lib/data/insight-voice.ts`).
 *
 * The model never writes a name. It writes these two tokens and the app fills
 * them with the names on the match when it draws the card, so the prompt
 * stays name-free and a renamed player or opponent is never stale in prose.
 */
const PLAYER_TOKEN = "[PLAYER]";
const OPPONENT_TOKEN = "[OPPONENT]";
const SECOND_PERSON = /\b(?:you|your|yours|yourself)\b/i;
/** A name says nothing about pronouns, so the observer voice uses "they". */
const GENDERED_PRONOUN = /\b(?:he|she|him|his|her|hers|himself|herself)\b/i;
const ANY_TOKEN = /\[[^\]]*\]/g;

/** The figures a text quotes, in order of size, to compare two wordings. */
function figuresIn(text: string): string {
  return (text.match(/\d+(?:\.\d+)?/g) ?? []).sort().join(",");
}

/**
 * What stops a player's observer headline and description from standing in
 * for their summary on a page the player is not reading, or null. The card's
 * rules are the summary's own, checked with the tokens read as names; on top
 * of them: nobody is addressed, nobody is "he" or "she", the player is named,
 * and the figures are the ones the player's own description quotes.
 */
function observerProblem(player: PlayerSummary | undefined): string | null {
  const headline = player?.observer_headline?.trim() ?? "";
  const description = player?.observer_description?.trim() ?? "";
  if (!headline || !description) {
    return "an observer headline or description is missing";
  }
  const text = `${headline} ${description}`;
  if (SECOND_PERSON.test(text)) return 'an observer text says "you" or "your"';
  if (GENDERED_PRONOUN.test(text)) {
    return 'an observer text says "he" or "she" instead of "they"';
  }
  if (!text.includes(PLAYER_TOKEN)) {
    return `an observer text never writes ${PLAYER_TOKEN}`;
  }
  const strayToken = (text.match(ANY_TOKEN) ?? []).find(
    (token) => token !== PLAYER_TOKEN && token !== OPPONENT_TOKEN,
  );
  if (strayToken) return `an observer text writes ${strayToken}`;
  if (figuresIn(description) !== figuresIn(player?.description ?? "")) {
    return "an observer description quotes different figures from the description";
  }
  const named = (part: string) =>
    part.replaceAll(PLAYER_TOKEN, "Avery").replaceAll(OPPONENT_TOKEN, "Blake");
  const problem = playerSummaryProblem({
    headline: named(headline),
    description: named(description),
  });
  return problem ? `the observer text: ${problem}` : null;
}

/** A player's summary problem, else their observer text's. */
function playerProblem(player: PlayerSummary | undefined): string | null {
  return playerSummaryProblem(player) ?? observerProblem(player);
}

/**
 * How far a player's answer is from usable: 2 when the summary itself breaks
 * a rule, 1 when only the observer text does, 0 when both stand. The summary
 * outranks the observer text because every reader has the summary and only
 * some have the other, which is dropped when it is off.
 */
function playerFaults(player: PlayerSummary | undefined): 0 | 1 | 2 {
  if (playerSummaryProblem(player) !== null) return 2;
  return observerProblem(player) !== null ? 1 : 0;
}

/**
 * What stops one player's headline and description from reading as the
 * card's two lines, or null. A headline must be one sentence the card's
 * splitter ends at: closing punctuation, no sentence break inside it, and a
 * description that opens with a capital (the splitter's boundary is
 * `[.!?]` + whitespace + capital). Stricter than the splitter, which also
 * forgives abbreviations — a stray "J. Smith" only costs a retry.
 */
function playerSummaryProblem(
  player: PlayerSummary | undefined,
): string | null {
  const headline = player?.headline?.trim() ?? "";
  const description = player?.description?.trim() ?? "";
  if (!headline || !description) return "a headline or description is missing";
  if (headline.length > HEADLINE_MAX_CHARS) {
    return `a headline is ${headline.length} characters, over ${HEADLINE_MAX_CHARS}`;
  }
  if (/\d/.test(headline)) return "a headline quotes a figure";
  if (!/[.!?]$/.test(headline)) return "a headline does not end its sentence";
  if (/[.!?]\s+[A-Z]/.test(headline))
    return "a headline is more than one sentence";
  if (endsOnAbbreviation(headline)) {
    return "a headline ends on an abbreviation or initial";
  }
  if (!/^[A-Z]/.test(description)) {
    return "a description does not start a new sentence";
  }
  if (description.length <= headline.length) {
    return "a description is not longer than its headline";
  }
  const text = `${headline} ${description}`;
  if (text.length > SUMMARY_MAX_CHARS) {
    return `a summary is ${text.length} characters, over ${SUMMARY_MAX_CHARS}`;
  }
  if (PLAYER_LABEL.test(text)) return 'a summary says "Player 1" or "Player 2"';
  if (COACH_VOICE.test(text)) return 'a summary speaks as "we"';
  return null;
}

function summaryProblems(insights: Record<string, PlayerSummary>): string[] {
  const problems: string[] = [];
  for (const key of PLAYER_KEYS) {
    const problem = playerProblem(insights?.[key]);
    if (problem) problems.push(`${key}: ${problem}`);
  }
  return problems;
}

/**
 * Per player, the retry's answer only where it fixed what the first answer
 * got wrong. A player the first answer already got right keeps it, and a
 * retry that is no better never replaces it. A retry that fixed the summary
 * is taken even when its observer text is off (that text is then dropped). A
 * player is taken whole, never the summary from one answer and the observer
 * text from the other: the two voices must say the same thing.
 */
function keepBetter(
  first: Record<string, PlayerSummary>,
  retried: Record<string, PlayerSummary>,
): Record<string, PlayerSummary> {
  const kept = { ...first };
  for (const key of PLAYER_KEYS) {
    if (playerFaults(retried?.[key]) < playerFaults(first?.[key])) {
      kept[key] = retried[key];
    }
  }
  return kept;
}

/**
 * A summary still naming "Player 1" or "Player 2" after everything is not
 * saved: the viewer may be either player, so the label can point at them or
 * at their opponent, and no summary reads better than a wrong-seeming one.
 * The card shows its empty state; strengths and weaknesses are kept.
 */
function dropLabelledSummaries(insights: Record<string, PlayerSummary>) {
  for (const key of PLAYER_KEYS) {
    const player = insights?.[key];
    if (!player) continue;
    if (
      PLAYER_LABEL.test(`${player.headline ?? ""} ${player.description ?? ""}`)
    ) {
      console.warn(`${key}: summary still says Player 1/2; not saving it`);
      delete player.focus;
      delete player.headline;
      delete player.description;
      delete player.summary;
    }
  }
}

/**
 * An observer text that still breaks a rule is not saved, and one whose
 * summary was dropped goes with it. Unlike the summary, a flawed one does not
 * beat none: its whole job is to not say "you" to a stranger, and the app
 * falls back by page when it is missing (`insight-voice.ts`).
 */
function dropUnusableObserverTexts(insights: Record<string, PlayerSummary>) {
  for (const key of PLAYER_KEYS) {
    const player = insights?.[key];
    if (!player) continue;
    const problem = player.headline
      ? observerProblem(player)
      : "its summary was not saved";
    if (problem) {
      if (player.observer_headline || player.observer_description) {
        console.warn(`${key}: observer text not saved: ${problem}`);
      }
      delete player.observer_headline;
      delete player.observer_description;
    }
    delete player.observer_summary;
  }
}

/** Writes each player's `summary` (and `observer_summary`) as headline + description. */
function composeSummaries(insights: Record<string, PlayerSummary>) {
  for (const key of PLAYER_KEYS) {
    const player = insights?.[key];
    if (!player) continue;
    const parts = [player.headline, player.description]
      .map((part) => part?.trim())
      .filter(Boolean);
    if (parts.length > 0) player.summary = parts.join(" ");
    const observerParts = [
      player.observer_headline,
      player.observer_description,
    ]
      .map((part) => part?.trim())
      .filter(Boolean);
    if (observerParts.length === 2) {
      player.observer_summary = observerParts.join(" ");
    }
  }
}

/** One Gemini call: the parsed JSON answer, or a thrown error. */
async function generateInsights(
  url: string,
  body: unknown,
  signal?: AbortSignal,
): Promise<Record<string, PlayerSummary>> {
  const geminiResponse = await fetchWithRetry(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });

  const geminiData = await geminiResponse.json();

  // 👇 ADDED: Check if Google returned an API error
  if (!geminiResponse.ok) {
    console.error(
      "GEMINI API ERROR Payload:",
      JSON.stringify(geminiData, null, 2),
    );
    throw new Error(
      `Gemini API failed: ${geminiData.error?.message || "Unknown error"}`,
    );
  }

  // 👇 ADDED: Safety check just in case the response is weirdly formatted
  if (!geminiData.candidates || geminiData.candidates.length === 0) {
    console.error(
      "UNEXPECTED GEMINI RESPONSE:",
      JSON.stringify(geminiData, null, 2),
    );
    throw new Error("Gemini API returned an empty or malformed response.");
  }

  return JSON.parse(geminiData.candidates[0].content.parts[0].text);
}

const JSON_HEADERS = {
  "Content-Type": "application/json",
  "Access-Control-Allow-Origin": "*",
};

function refuse(status: number, error: string): Response {
  return new Response(JSON.stringify({ success: false, error }), {
    status,
    headers: JSON_HEADERS,
  });
}

type Caller =
  { kind: "service" } | { kind: "user"; userId: string; token: string };

/**
 * Who is calling. `verify_jwt` only proves the bearer is *a* JWT signed for
 * this project — the public anon key passes it — so the function checks for
 * itself. Two callers are legitimate: the project's own service role (the
 * bearer equals SUPABASE_SERVICE_ROLE_KEY) and a signed-in user, whose access
 * token is what `supabase.functions.invoke` sends from `/api/upload`. A user
 * token is verified with `auth.getUser` on an anon client; anything else is
 * answered 401. A token an app was given through Supabase Auth's OAuth
 * server (it carries a `client_id` claim — the Ask MCP connector,
 * docs/ask-mcp-connector.md) is answered 403: those apps are read-only, and
 * everything here writes. Whether that user may touch the match is decided
 * afterwards, against `matches.created_by`.
 *
 * Meant to be the same helper in every edge function here — copy it verbatim
 * rather than adapting it.
 */
async function authorizeCaller(
  req: Request,
): Promise<{ caller: Caller } | { status: 401 | 403; error: string }> {
  const header = req.headers.get("authorization") ?? "";
  const token = header.replace(/^bearer\s+/i, "").trim();
  if (!token) {
    return { status: 401, error: "Missing bearer token" };
  }
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (serviceRoleKey && token === serviceRoleKey) {
    return { caller: { kind: "service" } };
  }
  const anon = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );
  const { data, error } = await anon.auth.getUser(token);
  if (error || !data?.user) {
    return { status: 401, error: "Invalid or expired token" };
  }
  if (jwtClientId(token) !== null) {
    return {
      status: 403,
      error: "Apps connected to Advantage have read-only access",
    };
  }
  return { caller: { kind: "user", userId: data.user.id, token } };
}

/** The `client_id` claim of a JWT already verified by `auth.getUser`, or null. */
function jwtClientId(token: string): string | null {
  try {
    const part = token.split(".")[1] ?? "";
    const base64 = part.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64 + "=".repeat((4 - (base64.length % 4)) % 4);
    const claims = JSON.parse(atob(padded)) as { client_id?: unknown };
    return typeof claims.client_id === "string" && claims.client_id !== ""
      ? claims.client_id
      : null;
  } catch {
    return null;
  }
}

/**
 * Whether `caller` may (re)write this match's review. The service role may —
 * it is what `process-match`'s chained invoke and the video webhook's
 * `requestMatchInsights` send. A user must be the match's uploader, read as
 * that user so the matches read rule applies (a match their team keeps from
 * them is refused); a match that cannot be read, or has no uploader, is
 * refused the same way, so the answer never says whether a match id exists.
 */
async function callerOwnsMatch(
  caller: Caller,
  matchId: string,
): Promise<boolean> {
  if (caller.kind === "service") return true;
  // Read as the caller, not the service role: the matches read rule then
  // decides, so a match their team holds from them (or, under the 'own'
  // scope, a teammate's) is not theirs to review even if they uploaded it.
  const asCaller = createClient(
    Deno.env.get("SUPABASE_URL")!,
    Deno.env.get("SUPABASE_ANON_KEY")!,
    {
      auth: { autoRefreshToken: false, persistSession: false },
      global: { headers: { Authorization: `Bearer ${caller.token}` } },
    },
  );
  const { data: match, error } = await asCaller
    .from("matches")
    .select("created_by")
    .eq("id", matchId)
    .single();
  if (error || !match?.created_by) return false;
  return match.created_by === caller.userId;
}

/**
 * `normalizedPersonName` in `src/lib/data/person-name.ts`, the app's one
 * definition of "the same name", copied because this function deploys without
 * `src/`. `tests/insights-workspace-history.spec.ts` holds the two together.
 * Blank is `""`, which a caller must not treat as a name.
 */
function normalizedPersonName(name: string | null | undefined): string {
  return (name ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

/**
 * `isPracticeMatch` in `src/lib/matches/match-type.ts`, copied because this
 * function deploys without `src/`. A practice set never counts toward the
 * player's record, so it stays out of the comparison history. Practice alone,
 * trimmed and in any case: `match_type` also holds the legacy "Singles",
 * "Doubles" and "Dual" values, and those count.
 */
function isPracticeMatch(value: string | null | undefined): boolean {
  return typeof value === "string" && value.trim().toLowerCase() === "practice";
}

/**
 * Whether a match's errors are split into unforced and forced. A Deno copy of
 * `errorSplitJudged` in `src/lib/data/error-split.ts`, which is the source of
 * the rule — change that one and copy it here:
 * - a SwingVision match ("swing-vision") is always judged;
 * - any other match only once it is verified AND its errors were judged
 *   (`matches.errors_judged_at`) — Reopen clears `verified` but keeps the
 *   marker, so the marker alone is not enough.
 * `verified` is read as `match-verification.ts` reads it: `verified` true
 * with a `verified_at` beside it.
 */
function errorSplitJudged(
  row: {
    source_provider?: string | null;
    verified?: boolean | null;
    verified_at?: string | null;
    errors_judged_at?: string | null;
  } | null,
): boolean {
  if (!row) return false;
  if (row.source_provider === "swing-vision") return true;
  const verified = row.verified === true && !!row.verified_at;
  return verified && row.errors_judged_at != null;
}

/**
 * Every error a row counts. A Deno copy of `totalErrors` in
 * `src/lib/data/player-profile.ts`: a null `unforced_errors` is unmeasured and
 * stays null, and a null `forced_errors` beside a count is none.
 */
function totalErrors(
  unforced: number | null | undefined,
  forced: number | null | undefined,
): number | null {
  if (unforced == null) return null;
  return Number(unforced) + Number(forced ?? 0);
}

/**
 * A stats row as Gemini sees it. On an unjudged match the "unforced" count is
 * every error, so no key that says "unforced" or "forced" may reach the
 * prompt: the two collapse into `errors` (`totalErrors`) and the per-wing
 * counts lose the word. A judged match's row keeps its split and gains the same
 * `errors`, the one count that means the same on every match, so a comparison
 * with earlier matches has something to read.
 */
// deno-lint-ignore no-explicit-any
function presentErrors(row: any, judged: boolean): any {
  if (!row || typeof row !== "object") return row;
  const errors = totalErrors(row.unforced_errors, row.forced_errors);
  if (judged) return { ...row, errors };
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(row)) {
    if (/forced/i.test(key)) continue;
    out[key] = value;
  }
  out.errors = errors;
  if ("forehand_unforced_errors" in row) {
    out.forehand_errors = row.forehand_unforced_errors;
  }
  if ("backhand_unforced_errors" in row) {
    out.backhand_errors = row.backhand_unforced_errors;
  }
  return out;
}

serve(async (req) => {
  const requestStartedAt = Date.now();
  try {
    // The caller is verified before the body is trusted for anything: the
    // write below runs under the service role, so without this any anon-key
    // call could overwrite `matches.insights` for any match id.
    const auth = await authorizeCaller(req);
    if ("status" in auth) {
      return refuse(auth.status, auth.error);
    }
    const { caller } = auth;

    // 1. We only need the matchId now
    const { matchId } = await req.json();

    if (!matchId) {
      return new Response(JSON.stringify({ error: "matchId is required" }), {
        status: 400,
      });
    }

    const supabase = createClient(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY);

    if (!(await callerOwnsMatch(caller, matchId))) {
      return refuse(403, "You do not have access to this match");
    }

    // 2. Query your View to get stats for the entire match
    const { data: matchStats, error: viewError } = await supabase
      .from("match_stats_with_percentages")
      .select("*")
      .eq("match_id", matchId);

    if (viewError || !matchStats || matchStats.length === 0) {
      throw new Error(`Failed to fetch stats from view: ${viewError?.message}`);
    }

    // The match row: the error-split judgement, the comparison history and
    // the PostHog attribution all read it. Unreadable reads as unjudged —
    // "errors" is never wrong, "unforced errors" can be.
    const { data: matchRow } = await supabase
      .from("matches")
      .select(
        "player1_id, player1_name, date, program_id, created_by, source_provider, verified, verified_at, errors_judged_at, match_type",
      )
      .eq("id", matchId)
      .single();
    const errorsJudged = errorSplitJudged(matchRow ?? null);
    const isPractice = isPracticeMatch(matchRow?.match_type);

    // 3. Separate the players based on the boolean
    const player1Stats = presentErrors(
      matchStats.find((stat) => stat.is_player1 === true),
      errorsJudged,
    );
    const player2Stats = presentErrors(
      matchStats.find((stat) => stat.is_player1 === false),
      errorsJudged,
    );

    // 3b. Comparison context: the player's career averages over PRIOR matches +
    // their immediately previous match, so the LLM can frame this match against
    // them. Best-effort — any failure just omits it.
    //
    // A prior match counts only when it carries both this match's `player1_id`
    // and this match's player name. The id alone is not the player: on a personal
    // match it is the uploading account, so an account that files other people's
    // matches holds several players under one id. An unnamed player, or one with
    // no earlier match under that name, gets no comparison: the summary states it
    // as fact, so none is better than someone else's.
    let comparisonContext = "";
    // Who PostHog attributes the generation to: the account that filed the
    // match, read from the row rather than taken from the request body — any
    // caller can reach this function, and a body field would let one attribute
    // a generation to someone else. `player1_id` is not a substitute; it may be
    // a program_players id rather than an account.
    let uploaderId: string | undefined;
    try {
      uploaderId = matchRow?.created_by ?? undefined;
      const userId = matchRow?.player1_id;
      const matchDate = matchRow?.date;
      const playerName = normalizedPersonName(matchRow?.player1_name);

      if (
        userId &&
        playerName &&
        matchDate &&
        matchRow.program_id !== undefined
      ) {
        let historyQuery = supabase
          .from("matches")
          .select("id, date, player1_name, match_type")
          .eq("player1_id", userId)
          .lt("date", matchDate);

        // This client bypasses RLS. History must stay in the match's own
        // workspace so a team report never reveals personal/other-team stats.
        historyQuery =
          matchRow.program_id === null
            ? historyQuery.is("program_id", null)
            : historyQuery.eq("program_id", matchRow.program_id);
        const { data: accountMatches } = await historyQuery.order("date", {
          ascending: false,
        });
        // A practice set is not part of the player's record, so it is neither
        // their baseline nor their previous match.
        const priorMatches = accountMatches?.filter(
          (m) =>
            normalizedPersonName(m.player1_name) === playerName &&
            !isPracticeMatch(m.match_type),
        );

        if (priorMatches && priorMatches.length > 0) {
          const priorIds = priorMatches.map((m) => m.id);
          const prevMatchId = priorMatches[0].id;

          const AVG_FIELDS = [
            "first_serve_pct",
            "first_serve_won_pct",
            "second_serve_won_pct",
            "service_games_won_pct",
            "break_points_converted_pct",
            "first_return_won_pct",
            "return_games_won_pct",
            "winners",
            // Always `errors` (each prior match's total, then averaged), judged
            // or not: on an unjudged prior match `unforced_errors` holds every
            // error, so it cannot be set beside a judged match's unforced count.
            "errors",
            "aces",
            "double_faults",
          ];
          const selectFields = AVG_FIELDS.flatMap((field) =>
            field === "errors" ? ["unforced_errors", "forced_errors"] : [field],
          );

          const { data: rawPriorRows } = await supabase
            .from("match_stats_with_percentages")
            .select(["match_id", ...selectFields].join(", "))
            .in("match_id", priorIds)
            .eq("is_player1", true);
          const priorRows = rawPriorRows?.map((r) => presentErrors(r, false));

          if (priorRows && priorRows.length > 0) {
            const averages: Record<string, number | null> = {};
            for (const field of AVG_FIELDS) {
              // A null is unmeasured: it stays out of the average, not in as 0.
              const vals = priorRows
                .map((r) => r[field])
                .filter((v) => v != null)
                .map(Number)
                .filter((v) => !isNaN(v));
              averages[field] = vals.length
                ? Math.round(
                    (vals.reduce((a, b) => a + b, 0) / vals.length) * 10,
                  ) / 10
                : null;
            }
            const prevRow =
              priorRows.find((r) => r.match_id === prevMatchId) ?? null;
            // Only a judged match has another error count to mistake it for.
            const errorsBasis = errorsJudged
              ? `
      The prior figures count every error as 'errors': compare them only with this match's 'errors', never with its 'unforced_errors' or 'forced_errors'.`
              : "";

            if (priorRows.length === 1) {
              // Only one prior match: the "average" IS that match, so present a single
              // reference to avoid the model double-stating it or implying a long history.
              comparisonContext = `

      Player 1 comparison context (use ONLY for Player 1's headline and description):
      - This is only the player's 2nd recorded match. Their single prior match (their baseline AND previous match): ${JSON.stringify(prevRow ?? averages)}
      In Player 1's description, briefly note whether they improved or regressed since that previous match — qualitatively: do not print the prior-match or average figures (this match's own percentages are still quoted as above). Do NOT imply an established trend or long history from a single prior match.${errorsBasis}`;
            } else {
              comparisonContext = `

      Player 1 comparison context (use ONLY for Player 1's headline and description):
      - Typical averages across ${priorRows.length} prior matches, each figure over only the matches that measured it, so it may rest on fewer: ${JSON.stringify(averages)}
      - Immediately previous match: ${prevRow ? JSON.stringify(prevRow) : "unavailable"}
      In Player 1's description, frame THIS match against their typical averages AND their previous match (above/below their usual level; improved or regressed since last time) — qualitatively: do not print the prior-match or average figures (this match's own percentages are still quoted as above).${errorsBasis}`;
            }
          }
        }
      }
    } catch (_err) {
      // Comparison is best-effort; on any failure fall back to match-only context.
      comparisonContext = "";
    }

    // 4. Define the strict JSON schema for BOTH players
    const insightItemSchema = {
      type: "OBJECT",
      properties: {
        name: { type: "STRING" },
        description: { type: "STRING" },
        value: { type: "INTEGER" },
      },
      required: ["name", "description", "value"],
    };

    // The summary arrives as its parts, in the order the model writes them:
    // the subject first, so the headline and description are both written
    // about something already named. `summary` is composed from them below.
    const playerInsightsSchema = {
      type: "OBJECT",
      properties: {
        focus: { type: "STRING" },
        headline: { type: "STRING" },
        description: { type: "STRING" },
        observer_headline: { type: "STRING" },
        observer_description: { type: "STRING" },
        strengths: { type: "ARRAY", items: insightItemSchema },
        weaknesses: { type: "ARRAY", items: insightItemSchema },
      },
      required: [
        "focus",
        "headline",
        "description",
        "observer_headline",
        "observer_description",
        "strengths",
        "weaknesses",
      ],
      // The observer pair follows the pair it rewords.
      propertyOrdering: [
        "focus",
        "headline",
        "description",
        "observer_headline",
        "observer_description",
        "strengths",
        "weaknesses",
      ],
    };

    const responseSchema = {
      type: "OBJECT",
      properties: {
        player1: playerInsightsSchema,
        player2: playerInsightsSchema,
      },
      required: ["player1", "player2"],
    };

    const geminiUrl = `https://generativelanguage.googleapis.com/v1beta/models/${GEMINI_MODEL}:generateContent?key=${GEMINI_API_KEY}`;

    // 5. Build the prompt asking for insights on both players
    const prompt = `
      You are an expert college tennis coach. Analyze the following match statistics and provide, for BOTH Player 1 and Player 2:
      - 3 key strengths and 3 areas to improve (weaknesses). The 'value' should be the relevant percentage (0-100) associated with that specific stat.
      - a 'focus': the one part of their game this match's summary is about, named as the statistic (e.g. "second-serve points won"). Choose it first; the headline and description are both about it and nothing else.
      - a 'headline': one sentence, under ${HEADLINE_MAX_CHARS} characters, with no figures, speaking directly to the player: the single most important takeaway from this match about the focus, in plain words.
      - a 'description': exactly two sentences, longer than the headline and under ${SUMMARY_MAX_CHARS} characters together with it. Quote the one or two percentages from THIS match that prove the headline inline, rounded to the nearest whole number and written as digits with a percent sign (e.g. 73.5 becomes "you won 74% of first-serve points"), then, in the second sentence, say what to work on to build on it or fix it. Stay on the focus: no second topic, and no closing "but" that turns to another part of their game. Do not greet them, do not use markdown headers or bullet points, and do not list stats one after another — weave those figures into a flowing observation.
      - an 'observer_headline' and an 'observer_description': the headline and the description again, saying the same thing with the same figures, reworded for a reader who is not the player (their coach, a teammate, someone sent the report). Write ${PLAYER_TOKEN} for the player and ${OPPONENT_TOKEN} for the other player, exactly like that with the square brackets and never a real name: "you won" becomes "${PLAYER_TOKEN} won", "your serve" becomes "${PLAYER_TOKEN}'s serve", "your opponent" becomes "${OPPONENT_TOKEN}". Never write "you" or "your" in them, and never "he", "she", "his" or "her": once ${PLAYER_TOKEN} is named, write "they" and "their". The advice becomes what ${PLAYER_TOKEN} should work on. The same length rules apply.

      Crucially, contextualize their performances against each other. If Player 1 dominated at the net, factor that into Player 2's weaknesses.
      Keep everything encouraging and actionable for college athletes.
      In the headline and description, speak to each player as "you"; never write "we", "us", "our" or "let's" — there is no coach speaking. Call the other player "your opponent", never "Player 1" or "Player 2".${
        errorsJudged
          ? ""
          : `
      This match's errors were not judged by kind, so the 'errors' figure counts every error a player made: call them "errors" and never describe them as any kind of error.`
      }${
        isPractice
          ? `
      This match is a practice set: it does not count toward the player's record, so never call it a win or a loss that changes their record.`
          : ""
      }

      Player 1 Stats: ${JSON.stringify(player1Stats || { note: "Stats unavailable" })}
      Player 2 Stats: ${JSON.stringify(player2Stats || { note: "Stats unavailable" })}${comparisonContext}
    `;

    const generationStartedAt = Date.now();
    const request = (text: string) => ({
      contents: [{ role: "user", parts: [{ text }] }],
      generationConfig: {
        responseMimeType: "application/json",
        responseSchema: responseSchema,
      },
    });
    // 6. Call Gemini, and once more if a headline breaks the card's rules
    let insightsJSON = await generateInsights(geminiUrl, request(prompt));
    let problems = summaryProblems(insightsJSON);
    const remainingMs =
      WEBHOOK_WAIT_MS - CALLER_HEAD_START_MS - (Date.now() - requestStartedAt);
    if (problems.length > 0 && remainingMs >= RETRY_NEEDS_MS) {
      console.warn("Summary rejected, asking again:", problems.join("; "));
      try {
        const retried = await generateInsights(
          geminiUrl,
          request(`${prompt}
      A previous answer was rejected because ${problems.join("; ")}. Follow the headline, description and observer rules exactly.`),
          AbortSignal.timeout(remainingMs - DB_WRITE_MARGIN_MS),
        );
        insightsJSON = keepBetter(insightsJSON, retried);
        problems = summaryProblems(insightsJSON);
      } catch (err) {
        // The first answer is still usable; a failed or cut-off retry must
        // not cost the match its summary.
        console.warn(
          "Retry failed; keeping the first answer:",
          err instanceof Error ? err.message : String(err),
        );
      }
    }
    if (problems.length > 0) {
      // Kept anyway (no time for a retry, or the retry was off too): a
      // summary that breaks a rule still beats none, and the card falls back
      // to splitting it at its first sentence.
      console.warn("Summary kept despite:", problems.join("; "));
    }
    await captureGeminiGeneration({
      userId: uploaderId,
      latency: (Date.now() - generationStartedAt) / 1000,
    });
    dropLabelledSummaries(insightsJSON);
    dropUnusableObserverTexts(insightsJSON);
    composeSummaries(insightsJSON);

    // 7. Update the 'matches' table directly
    // Assuming the primary key in your 'matches' table is 'id'
    const { error: dbError } = await supabase
      .from("matches")
      .update({ insights: insightsJSON })
      .eq("id", matchId);

    if (dbError) throw dbError;

    return new Response(
      JSON.stringify({ success: true, insights: insightsJSON }),
      {
        headers: { "Content-Type": "application/json" },
        status: 200,
      },
    );
  } catch (error) {
    console.error(
      "CRITICAL ERROR IN GENERATE-INSIGHTS:",
      error.message,
      error.stack,
    );

    return new Response(JSON.stringify({ error: error.message }), {
      headers: { "Content-Type": "application/json" },
      status: 500,
    });
  }
});
