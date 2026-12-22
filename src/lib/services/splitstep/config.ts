/**
 * SplitStep integration — tunable constants.
 *
 * Every threshold and cap for the video-analysis pipeline lives here so there is
 * exactly one place to edit when a limit is renegotiated or a new account tier
 * is introduced. Do not inline these values at call sites.
 *
 * Internally this provider is `splitstep`. In every user-visible string it is
 * "Advantage Intelligence" — see PROVIDER_DISPLAY_NAME.
 */

/** User-facing provider name. Never surface the vendor's name in the UI. */
export const PROVIDER_DISPLAY_NAME = "Advantage Intelligence";

/** Internal provider identifier — matches `matches.source_provider`. */
export const PROVIDER_ID = "splitstep" as const;

// ---------------------------------------------------------------------------
// Video requirements
// ---------------------------------------------------------------------------

/**
 * Maximum accepted video size — the largest file we will take, in bytes.
 *
 * 16 GB, raised from 8 GB on 2026-12-05 when SplitStep increased our upload
 * limit (confirmed by Cj). The earlier bound was the vendor's published "less
 * than 8,000,000,000 bytes", marked "Enforced".
 *
 * The two failure modes are not symmetric. Too low rejects at the file picker:
 * instant, legible, recoverable. Too high lets someone spend hours uploading a
 * file the vendor refuses at submit — after we have already paid to store it.
 * Only raise this again once the vendor has confirmed the new number.
 *
 * Note the units. The bound is taken as decimal and exclusive, like the old
 * one, so this is 16e9 - 1 and NOT `16 * 1024 ** 3` (17.18e9, 7% over).
 *
 * Unrelated to `MAX_COMPRESS_SIZE` in src/lib/video/compress.ts (2 GB) — that
 * governs the ffmpeg.wasm path, which SplitStep uploads never take. They are
 * cut to the selected window by `src/lib/video/trim.ts` instead: a remux that
 * reads the file lazily, so this cap still applies to the picked file.
 */
export const MAX_VIDEO_SIZE_BYTES = 16_000_000_000 - 1;

/**
 * Resolution floor. Hard — this is a model constraint, not a policy one, and
 * the vendor rejects below it.
 */
export const MIN_VIDEO_WIDTH = 1920;
export const MIN_VIDEO_HEIGHT = 1080;

/**
 * The frame rate we ask for, and the floor for everything except a steady
 * `STEADY_LOW_VIDEO_FPS` recording.
 */
export const MIN_VIDEO_FPS = 30;

/**
 * The one rate under `MIN_VIDEO_FPS` the wizard accepts, with a warning.
 *
 * Tournament and event streams are 25 fps, and there is no better recording to
 * ask for. The vendor's hard gate is exactly 25.0, so one missing frame in two
 * hours is refused as "video is 25.00 fps": of ten such uploads in December
 * 2026 it completed eight and refused the two that were one frame short.
 * `src/lib/video/cut-end.ts` keeps our cut from causing that and repairs a file
 * that arrives with it, but a frame missing elsewhere still fails, so the
 * uploader is told it may be rejected; a rejected job's hours are released by
 * the webhook.
 *
 * Only a recording whose average is at least this counts. 24.99 is certain to
 * be refused, and a file that drifts between 25 and 29.5 is a variable-rate
 * file, which a constant-rate export does fix.
 */
export const STEADY_LOW_VIDEO_FPS = 25;

/**
 * Whole-track container average frame rate below which the wizard refuses a
 * video before upload.
 *
 * 29.5 sits between the two numbers the vendor has given: its API docs
 * (https://splitstep.ai/api-docs.html, checked 2026-09-27) print "rejected
 * below 29.9 fps" in their error table, and its actual hard gate has since
 * dropped to 25 fps (email, 2026-09-28, Q14 in
 * docs/splitstep-vendor-questions.md). Nothing at or above this is rejected
 * after upload; the band between here and `RECOMMENDED_CONTAINER_AVERAGE_FPS`
 * is admitted with a warning instead.
 *
 * Why 29.5 and not 29.9: measured on 2026-09-29, four full-length phone
 * recordings whose encoded rate says 29.97, 30 or 59.94 average 29.74, 29.78,
 * 29.80 and 29.94 over the whole track — a dropped frame every few seconds,
 * ordinary for a phone on a hot day. 29.9 refused three of them. 29.5 admits
 * footage that lost up to about 1.6% of its frames and still refuses a file
 * that is genuinely variable-rate (a recording that halved its rate under
 * load). A steady 25 fps recording is the one exception: see
 * `STEADY_LOW_VIDEO_FPS`.
 *
 * Until 2026-09-29 this sat at 29.97, refusing that band outright, on the
 * grounds that the vendor measures lower than the container (job 45ff4bd7
 * averaged 29.94, the vendor read 29.80) and that the one accepted 29.95 file
 * (job b74a1e04) published nothing. Both of those jobs now publish on
 * derivation 0.6.0 with grades no worse than constant-30 footage, and a
 * tournament's worth of phone recordings at 29.94–29.95 was being refused —
 * so the refusal moved down to the documented rejection line.
 *
 * Compared against `VideoProbe.averageFps` (MP4/MOV only, rounded to two
 * decimals by container-frame-rate.ts), never the snapped `fps`. Genuine NTSC
 * is 30000/1001 = 29.97003; over a match-length recording a short final frame
 * moves the average by around 1e-5, so it still rounds to 29.97. Reaching
 * 29.49 takes thousands of missing frames — the variable-rate case this refuses.
 */
export const MIN_CONTAINER_AVERAGE_FPS = 29.5;

/**
 * Container average below which the wizard says so, in grey, and accepts.
 *
 * The vendor's own recommendation, by email on 2026-09-28: send 29.97 fps or
 * higher for best results. Between `MIN_CONTAINER_AVERAGE_FPS` and this the
 * file uploads, a notice says a few dropped frames are normal, and the file
 * row shows the two-decimal average so the number the notice quotes is the
 * one on screen.
 */
export const RECOMMENDED_CONTAINER_AVERAGE_FPS = 29.97;

/** Vendor's recommended frame rate. Below this we warn but do not block. */
export const RECOMMENDED_VIDEO_FPS = 60;

/**
 * Accepted containers. MP4 (H.264) is the vendor's preferred format.
 *
 * The vendor's API guide (https://splitstep.ai/api-docs.html, checked
 * 2026-09-12) states "Any container and codec ffmpeg can decode is
 * accepted", with MP4 (H.264) merely preferred and unsupported files failing
 * decode with `VIDEO_UNREADABLE`. That set isn't enumerable, so this stays a
 * practical allowlist of containers a camera or phone actually produces
 * rather than a literal transcription of "anything ffmpeg can decode" — a
 * pick-time refusal for a genuinely unrecognised container (e.g. `.txt`
 * renamed) is better than a post-upload `VIDEO_UNREADABLE`. Widen this list
 * again only for another real container in the wild, not preemptively.
 */
export const ACCEPTED_VIDEO_EXTENSIONS = [
  ".mp4",
  ".mov",
  ".m4v",
  ".avi",
  ".mkv",
  ".webm",
] as const;
export const ACCEPTED_VIDEO_MIME_TYPES = [
  "video/mp4",
  "video/quicktime",
  "video/x-m4v",
  "video/x-msvideo",
  "video/x-matroska",
  "video/webm",
] as const;

/**
 * Shortest clip we will accept. A trim window under this can't contain a
 * meaningful amount of play, and is nearly always a mis-set trim handle.
 */
export const MIN_TRIM_DURATION_SECONDS = 60;

// ---------------------------------------------------------------------------
// Vendor video access
// ---------------------------------------------------------------------------

/**
 * How long a vendor-facing video URL stays valid.
 *
 * The vendor fetches the video when a worker picks the job up, not at submit,
 * and they declined to bound the queue wait — on the pilot call they said a
 * 72-hour window was fine "in the Pilot, it depends how many videos we send",
 * with no committed date. So the URL has to outlive a wait we cannot predict,
 * and one that gets worse precisely as volume grows. Too short and the cost is
 * a dead job we notice only via a free-text error string.
 *
 * This was 30 days under the Worker, where the number cost nothing: any URL
 * could be killed on demand, so a long expiry was headroom rather than
 * exposure. A SAS cannot be withdrawn (see video-url/azure-sas.ts), which makes
 * the TTL the exposure, not a ceiling above it.
 *
 * 14 days is the compromise: still several times any queue wait observed, but
 * half the window in which a leaked URL reads someone's match video. The
 * shorter real bound is deleting the blob once results are stored, which the
 * webhook now does — expiry is the backstop for jobs that never complete.
 *
 * Do not read the old rationale here as still applying: it argued this could
 * not have been a presigned URL because SigV4 caps expiry at 7 days. Azure SAS
 * has no equivalent ceiling, so nothing about this number is forced.
 */
export const VENDOR_URL_TTL_SECONDS = 14 * 24 * 60 * 60;

/**
 * Flag a job whose video the vendor has never fetched this long after submit.
 *
 * Not a failure on its own — it means the job is still sitting in their queue,
 * which is legitimate. It is the threshold past which silence stops being
 * normal and someone should ask them.
 */
export const VENDOR_DOWNLOAD_STALL_SECONDS = 72 * 60 * 60;

// ---------------------------------------------------------------------------
// Processing quota
// ---------------------------------------------------------------------------

/**
 * Pilot caps, per calendar month (UTC). Free through 31 December 2026.
 *
 * There is no `programs` table yet, so every account is currently 'individual'.
 * Callers must go through getMonthlyCapSeconds() rather than reading these
 * directly — that keeps the collegiate tier a code change, not a migration.
 */
export type AccountType = "individual" | "program";

/**
 * Last day of the pilot's free window, as a plain `YYYY-MM-DD` — deliberately
 * not a `Date`, since it names a calendar date rather than an instant and has
 * no timezone of its own to lose.
 */
export const PILOT_ENDS_AT = "2026-12-31";

/**
 * `PILOT_ENDS_AT`, formatted for display.
 *
 * UTC, for the same reason `formatWindowClose` in
 * `services/programs/admin-actions.ts` is: the date is compared elsewhere
 * against instants Postgres derives from `now()`, and formatting it in
 * whatever zone the server happens to run in can print a day the database
 * disagrees with.
 */
export function formatPilotEnd(): string {
  return new Intl.DateTimeFormat("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  }).format(new Date(`${PILOT_ENDS_AT}T00:00:00Z`));
}

const MONTHLY_CAP_HOURS: Record<AccountType, number> = {
  individual: 2,
  program: 75,
};

/** Monthly processing allowance, in seconds, for an account tier. */
export function getMonthlyCapSeconds(accountType: AccountType): number {
  return MONTHLY_CAP_HOURS[accountType] * 60 * 60;
}

/**
 * Monthly processing allowance, in hours, for an account tier.
 *
 * A thin wrapper over `getMonthlyCapSeconds`, not a second source of truth —
 * `MONTHLY_CAP_HOURS` stays the only place the 2 and 75 are written down.
 */
export function getMonthlyCapHours(accountType: AccountType): number {
  return getMonthlyCapSeconds(accountType) / 3600;
}

/**
 * A pilot individual's own monthly cap — their PERSONAL workspace only.
 *
 * Pilot individuals are hand-picked players (`users.individual_pilot`, added
 * and removed from Admin › Pilots, at most `PILOT_INDIVIDUAL_MAX_PLAYERS`).
 * Owner decision 2026-10-02: each gets 10 hours a month of their own, in place
 * of the 2h individual figure. A team workspace they belong to is unaffected —
 * a custom org still draws the individual figure, whoever uploads.
 * `monthlyCapSecondsFor()` is the one place this is applied.
 */
export const PILOT_INDIVIDUAL_MONTHLY_CAP_HOURS = 10;

export function getPilotIndividualCapSeconds(): number {
  return PILOT_INDIVIDUAL_MONTHLY_CAP_HOURS * 60 * 60;
}

/**
 * Most players the pilot list may hold. `users_individual_pilot_guard`
 * (20260925024406_individual_pool_quota.sql) enforces the same 20 in the
 * database; this copy is for the admin console's "n of 20".
 */
export const PILOT_INDIVIDUAL_MAX_PLAYERS = 20;

/** First of the current month, UTC — the `processing_usage.billing_month` key. */
export function currentBillingMonth(now: Date = new Date()): string {
  const year = now.getUTCFullYear();
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  return `${year}-${month}-01`;
}

/**
 * When free hours next come back — `"Nov 1"` — or null when they do not,
 * because the next month starts after `PILOT_ENDS_AT` (free hours end Dec 31
 * and nothing replaces them until the January plans are decided).
 *
 * UTC, like the billing month it steps from. Every "free hours come back …"
 * line reads this, so December stops promising a reset that will not happen.
 */
export function freeHoursReturnOn(now: Date = new Date()): string | null {
  const next = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  );
  if (next.getTime() > new Date(`${PILOT_ENDS_AT}T00:00:00Z`).getTime()) {
    return null;
  }
  return next.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    timeZone: "UTC",
  });
}

/**
 * Supabase Storage bucket holding raw vendor results JSON.
 *
 * Named here rather than in each caller because the webhook writes it and the
 * verification script reads it — two places that must agree, with nothing but a
 * human enforcing it. Same failure shape as the R2 bucket name in §2.3 of the
 * handoff: one string, two systems, silent drift.
 */
export const RESULTS_BUCKET = "match-results";

/** Path the vendor POSTs job status to. */
export const WEBHOOK_PATH = "/api/webhooks/splitstep";

/**
 * Absolute URL the vendor POSTs results to, or null when this deployment
 * cannot receive them.
 *
 * Built from NEXT_PUBLIC_SITE_URL — the variable that already answers "where
 * is this deployment publicly reachable", used by `metadataBase` in
 * app/layout.tsx and by the Stripe checkout redirect. The webhook asks the
 * same question, so it reads the same answer rather than introducing a second
 * origin variable that could disagree with the first.
 *
 * IMPORTANT: it must be set PER ENVIRONMENT in Vercel. A single value shared
 * by Production and Preview means a preview deployment hands the vendor the
 * production origin, where this route does not exist — the POST 404s, and
 * nothing on either side looks wrong.
 *
 * Null for unset and for localhost alike: the vendor calls from outside, so a
 * loopback origin is not a degraded webhook, it is no webhook. Returning null
 * rather than throwing lets the caller pick the status code — a submission
 * refuses with 503, a script prints a readable message.
 */
export function resolveWebhookUrl(
  siteUrl: string | undefined = process.env.NEXT_PUBLIC_SITE_URL,
): string | null {
  if (!siteUrl) return null;

  const origin = siteUrl.replace(/\/+$/, "");
  if (origin.includes("localhost") || origin.includes("127.0.0.1")) return null;

  return `${origin}${WEBHOOK_PATH}`;
}
