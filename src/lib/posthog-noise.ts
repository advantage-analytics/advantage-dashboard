import type { CaptureResult } from "posthog-js";

/**
 * Exceptions no code of ours can cause or fix, dropped before posthog-js
 * sends them.
 *
 * "Object Not Found Matching Id:<n>, MethodName:<m>, ParamCount:<p>" is the
 * rejection a Microsoft link scanner (Outlook Safe Links / Defender for Office
 * 365) leaves behind when it opens a mailed link in its sandboxed browser and
 * its automation bridge loses track of an object. Our outreach and claim
 * emails link to /claim/*, so every scanned email shows up as a burst of
 * these on a claim page from an Azure IP, with no real person behind it.
 * The text is the scanner's, not ours: nothing in this repo throws it.
 */
const SCANNER_REJECTION = /Object Not Found Matching Id:\d+, MethodName:\w+/;

/**
 * "ResizeObserver loop completed with undelivered notifications." (Safari,
 * Firefox, current Chrome) and "ResizeObserver loop limit exceeded" (older
 * Chrome) are browser notices, not failures. The spec fires them as a window
 * `error` event with no Error object when a ResizeObserver callback changes
 * layout and the browser defers the resulting notifications to the next
 * frame; those notifications are still delivered and nothing breaks. They
 * arrive with no stack, so they can't be traced to a component either.
 * Anchored to the whole message so a real error that merely mentions
 * ResizeObserver still reaches error tracking.
 */
const RESIZE_OBSERVER_LOOP =
  /^ResizeObserver loop (?:completed with undelivered notifications\.|limit exceeded)$/;

const NOISE = [SCANNER_REJECTION, RESIZE_OBSERVER_LOOP];

/**
 * "Script error." is all a browser reports to `window.onerror` when the
 * script that threw came from another origin without CORS: message, file,
 * line and error object are blanked, so there is no stack and nothing to fix.
 * Next serves its chunks from our origin and posthog-js loads its extensions
 * with `crossOrigin="anonymous"`, but Stripe.js comes from js.stripe.com with
 * no CORS, so on the checkout and credits pages a muted "Script error." can be
 * a real payment failure. PostHog issue 01a23f28 was an anonymous Safari
 * viewer watching shared film, the page working. So only a visitor nobody has
 * signed in as is filtered (payment pages need a signed-in person), and only
 * the exact message with no stack frames: a real error whose text happens to
 * read "Script error." but carries a stack still reports.
 */
const CROSS_ORIGIN_SCRIPT_ERROR = /^Script error\.?$/;

/**
 * A desktop browser whose page fills the whole screen, to the pixel: no tab
 * strip, no address bar, no taskbar. People rarely browse like that; the
 * sandboxed Chrome a link scanner opens a mailed link in did every time.
 * Over 30 days of pageviews to 2026-11-21, desktop sessions with the
 * viewport equal to the screen numbered 743 (586 Windows, 157 macOS) with
 * one signed-in user among them, and came from datacenter towns (Boydton VA
 * and Des Moines IA for Microsoft Azure, Council Bluffs IA for Google).
 * A person in a true full-screen window matches too (macOS native full
 * screen, F11, a kiosk), so this signature alone is never enough: see
 * isScannerVisit. Phones and tablets are left out, since a page there can
 * fill the screen for a real person.
 */
function isFullScreenDesktop(properties: CaptureResult["properties"]): boolean {
  if (properties?.$device_type !== "Desktop") return false;
  const { $viewport_width, $viewport_height, $screen_width, $screen_height } =
    properties;
  return (
    typeof $screen_width === "number" &&
    typeof $screen_height === "number" &&
    $screen_width > 0 &&
    $screen_height > 0 &&
    $viewport_width === $screen_width &&
    $viewport_height === $screen_height
  );
}

/**
 * The pages a mailed link lands on: a shared match report (/m/<token>) and a
 * program claim (/claim/...). A link scanner opens those and nothing else.
 */
const MAILED_LINK_PATH = /^\/(?:m|claim)\//;

/**
 * A link scanner's visit: a full-screen desktop on a mailed-link page that
 * nobody has signed in on. `$is_identified` is set by posthog-js on every
 * event before `before_send` runs, from the persisted `$user_state`, which
 * `identify()` turns to "identified"; a scanner never signs in, so it is
 * never true there. A signed-in person in macOS full screen who hits a
 * deploy-skew chunk failure on the dashboard still reaches error tracking.
 */
function isScannerVisit(properties: CaptureResult["properties"]): boolean {
  if (properties?.$is_identified === true) return false;
  const pathname = properties?.$pathname;
  return (
    typeof pathname === "string" &&
    MAILED_LINK_PATH.test(pathname) &&
    isFullScreenDesktop(properties)
  );
}

type ExceptionEntry = {
  type?: unknown;
  value?: unknown;
  stacktrace?: { frames?: unknown } | null;
};

function stackFrames({ stacktrace }: ExceptionEntry): unknown[] {
  const frames = stacktrace?.frames;
  return Array.isArray(frames) ? frames : [];
}

/**
 * Whether there is a chain and every cause in it matches. The length check
 * keeps an event whose list holds a non-object `exceptionEntries` left out.
 */
function everyEntry(
  event: CaptureResult,
  entries: ExceptionEntry[],
  matches: (entry: ExceptionEntry) => boolean,
): boolean {
  return (
    entries.length > 0 &&
    entries.length === event.properties?.$exception_list?.length &&
    entries.every(matches)
  );
}

/**
 * A frame of code a browser extension or another page script injected as a
 * string: Chrome names its file `<anonymous>` and still numbers its lines
 * ("at Object.postUserData (<anonymous>:37:13)"). None of ours runs that way:
 * every app frame is a /_next/static chunk URL, nothing in src/ calls eval or
 * new Function, and posthog-js loads its extensions by URL. A native builtin
 * frame ("at Array.forEach (<anonymous>)") shares the filename but carries no
 * line number, so it does not count.
 */
function isInjectedFrame(frame: unknown): boolean {
  if (typeof frame !== "object" || frame === null) return false;
  const { filename, lineno } = frame as {
    filename?: unknown;
    lineno?: unknown;
  };
  return filename === "<anonymous>" && typeof lineno === "number";
}

/**
 * Every entry thrown from injected code alone (PostHog issue 01a25c94): a
 * "TypeError: Failed to fetch" whose only frames were `init` and
 * `Object.postUserData`, both `<anonymous>`, on a signed-in player's film tab.
 * Nothing in the repo is named postUserData, and every fetch the film tab
 * makes is caught. A stack with any frame of ours, or with none at all, still
 * reports.
 */
function isInjectedScriptError(
  event: CaptureResult,
  entries: ExceptionEntry[],
): boolean {
  return everyEntry(event, entries, (entry) => {
    const frames = stackFrames(entry);
    return frames.length > 0 && frames.every(isInjectedFrame);
  });
}

export function exceptionEntries(event: CaptureResult): ExceptionEntry[] {
  const list = event.properties?.$exception_list;
  if (!Array.isArray(list)) return [];
  return list.filter(
    (entry: unknown): entry is ExceptionEntry =>
      typeof entry === "object" && entry !== null,
  );
}

/** Anonymous visitor, and every chained entry is a stackless "Script error.". */
function isAnonymousCrossOriginScriptError(
  event: CaptureResult,
  entries: ExceptionEntry[],
): boolean {
  return (
    event.properties?.$is_identified !== true &&
    everyEntry(
      event,
      entries,
      (entry) =>
        typeof entry.value === "string" &&
        CROSS_ORIGIN_SCRIPT_ERROR.test(entry.value) &&
        stackFrames(entry).length === 0,
    )
  );
}

/** True when a `$exception` event is noise we never want in error tracking. */
export function isUnfixableNoise(event: CaptureResult): boolean {
  if (event.event !== "$exception") return false;
  const entries = exceptionEntries(event);
  if (
    entries.some(
      ({ value }) =>
        typeof value === "string" &&
        NOISE.some((pattern) => pattern.test(value)),
    )
  )
    return true;
  if (isAnonymousCrossOriginScriptError(event, entries)) return true;
  if (isInjectedScriptError(event, entries)) return true;
  // A lazy chunk that would not load, in a link scanner's sandbox (PostHog
  // issue 01a1cc8b): every occurrence was an anonymous visit to a shared
  // /m/<token> report from a Microsoft Azure IP (Boydton VA, Des Moines IA;
  // Google's scanner comes from Council Bluffs IA), all three in a 1920x1080
  // window that filled its 1920x1080 screen. A person's failed chunk, in a
  // normal window or signed in or anywhere else, still reaches error tracking.
  return (
    isScannerVisit(event.properties) &&
    entries.some(({ type }) => type === "ChunkLoadError")
  );
}

/** posthog-js `before_send`: drop the noise, pass everything else through. */
export function dropUnfixableNoise(
  event: CaptureResult | null,
): CaptureResult | null {
  if (event && isUnfixableNoise(event)) return null;
  return event;
}
