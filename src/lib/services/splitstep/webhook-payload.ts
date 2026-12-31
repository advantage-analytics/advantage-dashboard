/**
 * SplitStep webhook payload interpretation.
 *
 * Pure — no I/O, no clock, no side effects. Isolated because it is the one part
 * of the webhook written against the vendor's payload shape, which has now been
 * confirmed by real deliveries (first completion 2026-08-15, first structured
 * failure 2026-08-28) and which the vendor has since changed once already: in
 * September 2026 the completion's `sas_url` became `strokes_url`, with two new
 * per-frame datasets beside it (`players_url`, `trajectories_url`). Real
 * deliveries also carry undocumented detection scores (`homography_score`,
 * `ball_detection_score`, …). Not parsed here: `camera-check.ts` reads the
 * player and court ones off the stored signed delivery.
 *
 * So this module never assumes a path. It walks the payload looking for a field
 * whose NAME matches, comparing names with punctuation and case stripped, which
 * makes `strokes_url`, `strokesUrl` and `StrokesUrl` the same key. If the vendor
 * nests the interesting fields under `data` or `result`, or renames `job_id` to
 * `jobId`, extraction still works and the smoke test still produces something.
 *
 * Nothing here throws and nothing here rejects. An unrecognised payload yields
 * a result with null fields — the route still records the raw body verbatim,
 * which is the actual point of the exercise (handoff §3).
 */

/** Our `processing_jobs.status`, as advanced by a vendor delivery. */
export type WebhookNextStatus =
  "queued" | "processing" | "completed" | "failed";

export interface ParsedWebhook {
  /** The vendor's job identifier, if one could be found. */
  externalJobId: string | null;
  /** Normalised event name, lowercased — e.g. `job_completed`. */
  event: string | null;
  /** Status to advance the job to, or null to leave it alone. */
  nextStatus: WebhookNextStatus | null;
  /**
   * Short-lived URL to the stroke-by-stroke results JSON. Present on
   * completion. The vendor's field is `strokes_url` (renamed from `sas_url` in
   * September 2026); the old name is still accepted so stored deliveries and
   * the smoke script keep parsing. Persisted on `processing_jobs.sas_url`.
   */
  strokesUrl: string | null;
  /**
   * Short-lived URL to the per-frame player tracking JSON (`players_url`):
   * one row per frame with pixel and court-metre positions. Present on
   * completion since September 2026. Nothing derives from it yet; the bytes are
   * stored so metrics can be built on them later.
   */
  playersUrl: string | null;
  /**
   * Short-lived URL to the per-frame ball trajectory JSON (`trajectories_url`):
   * per-frame ball position in pixels and court metres plus height, keyed to
   * the stroke and bounce frames. Documented as nullable — a completion may
   * legitimately carry `trajectories_url: null`.
   */
  trajectoriesUrl: string | null;
  /**
   * Short-lived URL to the trimmed, re-encoded video the vendor processed.
   * Present on completion, alongside — and distinct from — `strokesUrl`.
   *
   * "Trimmed" means trimmed to the `StartTime`/`EndTime` window WE sent on the
   * job request — not dead time removed. Measured on the first real job: the
   * window was 5181.207s and the returned video ran 5181.268s, so the output is
   * the submitted window re-encoded, nothing more. A player who selects their
   * whole video gets their whole video back at a lower bitrate.
   *
   * It is still the only video that survives a job — the webhook deletes our own
   * source once results are stored. It is a SAS, so it expires; the URL is worth
   * recording, but the bytes are what actually need securing.
   */
  trimmedVideoUrl: string | null;
  /**
   * The vendor's `error.message` — the string their docs designate for
   * end-user display. NOT the top-level `message`, which prefixes raw
   * internals (HTTPSConnectionPool strings and the like) and which the docs
   * say must not be parsed or shown. Falls back to the old free-form search
   * only when no structured error object exists.
   */
  errorMessage: string | null;
  /**
   * The structured error object's machine-readable fields, confirmed against
   * the first real job_failed delivery (2026-08-28):
   * { code: 'INTERNAL_ERROR', category: 'internal', step: 'downloading_video' }.
   * The retry classifier branches on code and step; category is the fallback
   * axis for codes we have never seen.
   */
  errorCode: string | null;
  errorCategory: string | null;
  errorStep: string | null;
  /**
   * The `MatchID` we sent, echoed back as `video_id`. `record_splitstep_webhook`
   * falls back to it only for a vendor re-queue: a job under a new `job_id`.
   */
  matchId: string | null;
}

/**
 * Lowercase and drop non-alphanumerics, so `sas_url` === `sasUrl`.
 * Exported so reconcile.ts reads status fields under the same rule — two
 * copies of the normalisation is how one call site silently diverges.
 */
export function normaliseKey(key: string): string {
  return key.toLowerCase().replace(/[^a-z0-9]/g, "");
}

type Json = unknown;

/**
 * Depth-first search for the first non-empty value under any of `candidates`.
 *
 * Breadth would be more predictable, but depth-first with candidates ordered by
 * specificity gets the same answer on every shape observed in the docs and is
 * far less code. Arrays are walked too — a payload that wraps its event in a
 * single-element list is exactly the kind of thing that shows up in practice.
 */
function findFirst(
  value: Json,
  candidates: string[],
  depth = 0,
): string | null {
  // Bounded so a self-referential payload cannot spin. Nothing legitimate is
  // this deep.
  if (depth > 8 || value == null) return null;

  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findFirst(entry, candidates, depth + 1);
      if (found !== null) return found;
    }
    return null;
  }

  if (typeof value !== "object") return null;

  const record = value as Record<string, Json>;

  // Own keys first, so a top-level `job_id` beats a nested one.
  for (const candidate of candidates) {
    for (const [key, entry] of Object.entries(record)) {
      if (normaliseKey(key) !== candidate) continue;

      if (typeof entry === "string" && entry.trim() !== "") {
        return entry.trim();
      }
      if (typeof entry === "number" && Number.isFinite(entry)) {
        return String(entry);
      }
    }
  }

  for (const entry of Object.values(record)) {
    const found = findFirst(entry, candidates, depth + 1);
    if (found !== null) return found;
  }

  return null;
}

/** A top-level string field by normalised key, or null. */
function topLevelField(body: Json, candidate: string): string | null {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return null;
  }
  for (const [key, entry] of Object.entries(body)) {
    if (normaliseKey(key) !== candidate) continue;
    // Same coercion as findFirst, so a numeric job_id compares equal.
    if (typeof entry === "string") return entry.trim() || null;
    if (typeof entry === "number" && Number.isFinite(entry)) {
      return String(entry);
    }
  }
  return null;
}

/**
 * Map a vendor event or status string onto our job status.
 *
 * Returns null for anything unrecognised rather than guessing. A null leaves
 * the job status untouched, which is the safe direction: an unknown event
 * should never be the reason a job moves.
 */
export function mapToNextStatus(raw: string | null): WebhookNextStatus | null {
  if (!raw) return null;

  const value = normaliseKey(raw);

  // Order matters — `jobcompleted` contains `completed`, so exact-ish matches
  // are checked by inclusion against the most specific term.
  if (value.includes("fail") || value.includes("error")) return "failed";
  if (value.includes("complete") || value.includes("success"))
    return "completed";
  if (value.includes("process") || value.includes("running"))
    return "processing";
  if (value.includes("queue") || value.includes("accept")) return "queued";

  return null;
}

const JOB_ID_KEYS = ["externaljobid", "jobid", "job", "id"];
const EVENT_KEYS = ["event", "eventtype", "type", "status", "state"];
/**
 * The strokes JSON. `strokesurl` is the documented name since September 2026;
 * `sasurl` was the name before that and stays second so replaying a stored
 * delivery (adopt-deliveries.ts) or the smoke script keeps working. The rest
 * are the original hedge, kept because they cost nothing.
 */
const STROKES_URL_KEYS = [
  "strokesurl",
  "sasurl",
  "resultsurl",
  "resulturl",
  "resultsuri",
  "downloadurl",
  "outputurl",
  "url",
];
/* Narrow on purpose, like TRIMMED_VIDEO_URL_KEYS: nothing else in the payload
   or in our own request is called this, and a broad fallback could hand us the
   strokes url twice. */
const PLAYERS_URL_KEYS = ["playersurl", "playertrackingurl"];
const TRAJECTORIES_URL_KEYS = [
  "trajectoriesurl",
  "trajectoryurl",
  "balltrajectoriesurl",
];
const ERROR_KEYS = ["errormessage", "error", "message", "reason", "detail"];
// The vendor echoes our `MatchID` as `video_id`. Job 2fe79546 was re-queued
// after a vendor restart as faaa1186; its completion carried only the new
// job_id and the video_id, and orphaned while this list read `matchid` alone.
const MATCH_ID_KEYS = ["matchid", "videoid"];

/**
 * The trimmed video, which arrives beside `strokes_url` on a completion.
 *
 * The documented name leads; the other two are the same cheap hedge the
 * signature header list makes, for a payload whose real shape one delivery has
 * yet to confirm.
 *
 * Deliberately nothing as broad as `videourl`. `VideoUrl` is the field WE send
 * on the job request, so a vendor that echoes its input back would hand us the
 * original as if it were the trimmed output — and the two are indistinguishable
 * once stored. Narrow candidates fail closed; a broad one fails silently in the
 * one direction that matters.
 */
const TRIMMED_VIDEO_URL_KEYS = [
  "trimmedvideourl",
  "trimmedurl",
  "processedvideourl",
];

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * `JSON.parse` for a body the vendor wrote, which may not be strict JSON.
 *
 * Their side serialises with Python's `json.dumps`, which writes a missing
 * float as a bare `NaN` (or `Infinity` / `-Infinity`). Strict JSON has no such
 * token, so `JSON.parse` threw on the whole body and every field in it was
 * lost: on 2026-10-25 three completions for one video arrived signed, each
 * with `"homography_score": NaN`, and all three orphaned with a 200 while the
 * job waited for a delivery it had already had.
 *
 * Strict first, so a well-formed body costs one parse. Only when that fails
 * are the bare tokens outside string literals read as `null` — a `"NaN"`
 * inside a string, a player called Nan, is left alone. Still throws on a body
 * that is broken in any other way, exactly as `JSON.parse` would.
 */
export function parseVendorJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch (strictError) {
    const relaxed = nullNonFiniteTokens(text);
    if (relaxed === text) throw strictError;
    return JSON.parse(relaxed);
  }
}

/** A whole string literal (kept as is) or a bare non-finite token (nulled). */
const STRING_OR_NON_FINITE_RE = /"(?:[^"\\]|\\.)*"|-?Infinity|NaN/g;

/** Replace bare NaN / Infinity / -Infinity outside strings with `null`. */
function nullNonFiniteTokens(text: string): string {
  return text.replace(STRING_OR_NON_FINITE_RE, (m) =>
    m.startsWith('"') ? m : "null",
  );
}

/**
 * Why a delivery could not be acted on, or null when it could.
 *
 * Not JSON at all, no job id to match, or no status we recognise: each one is
 * recorded and answered 200 by the route, and each one moves nothing. The
 * route alerts on a SIGNED delivery that lands here, because that is the
 * vendor changing what they send, not a stranger posting garbage.
 */
export function unreadableWebhookReason(
  parsedJson: unknown,
  payload: Pick<ParsedWebhook, "externalJobId" | "nextStatus">,
): string | null {
  if (parsedJson === null) return "the body is not valid JSON";
  if (!payload.externalJobId) return "it names no job id";
  if (!payload.nextStatus) return "it carries no status we recognise";
  return null;
}

/** Interpret a parsed JSON webhook body. Never throws. */
export function parseWebhookPayload(body: unknown): ParsedWebhook {
  const event = findFirst(body, EVENT_KEYS);
  const externalJobId = findFirst(body, JOB_ID_KEYS);
  // This id can move a job onto a new vendor id (record_splitstep_webhook's
  // re-queue fallback), so it is read strictly: top-level keys only, and only
  // when the job id it would move the job onto is the top-level `job_id` too,
  // never a nested or generic `id`. Each key on its own, so a non-uuid under
  // one cannot hide a uuid under the other; the lookup passes it straight into
  // a uuid column.
  const matchId =
    externalJobId !== null && topLevelField(body, "jobid") === externalJobId
      ? (MATCH_ID_KEYS.map((key) => topLevelField(body, key)).find(
          (value) => value !== null && UUID_RE.test(value),
        ) ?? null)
      : null;

  // A `status` field can carry the event, and an `event` field can carry the
  // status. Try the event first, then fall back to any explicit status.
  const nextStatus =
    mapToNextStatus(event) ??
    mapToNextStatus(findFirst(body, ["status", "state"]));

  // Only surface error fields on a delivery that actually failed. `message`
  // is a common key for benign human-readable text, and storing "Job accepted"
  // in error_message would be worse than storing nothing.
  //
  // The structured object leads. Its `message` is the one string the vendor
  // designates for end users; the free-form findFirst search is the fallback
  // for a failure payload that carries no `error` object — and ERROR_KEYS
  // starts with `message`, whose top-level value the docs say not to parse,
  // so the fallback is a last resort, not an equal.
  const errObj = nextStatus === "failed" ? findErrorObject(body) : null;
  const errorMessage =
    nextStatus === "failed"
      ? (stringField(errObj, "message") ?? findFirst(body, ERROR_KEYS))
      : null;

  return {
    externalJobId,
    event: event ? event.toLowerCase() : null,
    nextStatus,
    // `url` is last in the candidate list and broad enough to catch our own
    // echoed VideoUrl, so only accept something that looks fetchable.
    strokesUrl: asHttpUrl(findFirst(body, STROKES_URL_KEYS)),
    // A documented `null` falls out as null: findFirst only returns non-empty
    // strings, so there is nothing to special-case.
    playersUrl: asHttpUrl(findFirst(body, PLAYERS_URL_KEYS)),
    trajectoriesUrl: asHttpUrl(findFirst(body, TRAJECTORIES_URL_KEYS)),
    trimmedVideoUrl: asHttpUrl(findFirst(body, TRIMMED_VIDEO_URL_KEYS)),
    errorMessage,
    errorCode: stringField(errObj, "code"),
    errorCategory: stringField(errObj, "category"),
    errorStep: stringField(errObj, "step"),
    matchId,
  };
}

/**
 * Locate the vendor's structured error object: the first value under a key
 * normalising to `error` that is a plain object. Same bounded depth-first walk
 * as findFirst, for the same reason — the fields matter more than the path.
 *
 * Bare `code`/`step` are never searched for globally: they are far too generic
 * as top-level keys, and a wrong match here feeds the retry classifier.
 */
function findErrorObject(value: Json, depth = 0): Record<string, Json> | null {
  if (depth > 8 || value == null) return null;

  if (Array.isArray(value)) {
    for (const entry of value) {
      const found = findErrorObject(entry, depth + 1);
      if (found !== null) return found;
    }
    return null;
  }

  if (typeof value !== "object") return null;

  const record = value as Record<string, Json>;

  for (const [key, entry] of Object.entries(record)) {
    if (
      normaliseKey(key) === "error" &&
      entry !== null &&
      typeof entry === "object" &&
      !Array.isArray(entry)
    ) {
      return entry as Record<string, Json>;
    }
  }

  for (const entry of Object.values(record)) {
    const found = findErrorObject(entry, depth + 1);
    if (found !== null) return found;
  }

  return null;
}

/** A non-empty string field of the error object, or null. */
/**
 * A non-empty string field of the error object, matched by NORMALISED key —
 * the same rule `findErrorObject` used to locate the object in the first
 * place. An exact `obj[key]` lookup would find the container (normalised) but
 * then miss `Code`/`Step`/`Category` against a lowercase key, silently
 * turning errorCode/errorStep null for any differently-cased vendor payload
 * and killing the one auto-retry class this feature exists for — with no
 * error, no log, just a retry that quietly stops firing.
 */
function stringField(
  obj: Record<string, Json> | null,
  key: string,
): string | null {
  if (!obj) return null;
  const target = normaliseKey(key);
  for (const [k, value] of Object.entries(obj)) {
    if (normaliseKey(k) !== target) continue;
    if (typeof value === "string" && value.trim() !== "") return value.trim();
  }
  return null;
}

function asHttpUrl(value: string | null): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? value : null;
  } catch {
    return null;
  }
}
