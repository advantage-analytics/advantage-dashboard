/**
 * Closing the tab that is uploading ends the upload. Without a word from that
 * tab the job stays `uploading` until silence reads as paused, so the match
 * page and the Matches list say "Uploading 18%" about a video nobody is
 * sending. On the 2026-12-03 Cj v Caleb re-upload the tab doing the work was
 * closed and the page kept saying "uploading" for twenty minutes.
 *
 * So the uploading tab tells the server as it goes. `keepalive` lets the
 * request outlive the page; it carries the session cookie and an `Origin`, so
 * the route's same-origin check and RLS apply as for any other call. Best
 * effort: a request the browser drops leaves the job to the paused threshold
 * and `reap_stalled_uploads()`, exactly as before.
 */

/** What the job says once its tab has closed mid-upload. */
export const ABANDONED_UPLOAD_MESSAGE =
  "Upload stopped before it finished — the page was closed. Upload the video again.";

export function abandonUploadPath(jobId: string): string {
  return `/api/splitstep/jobs/${encodeURIComponent(jobId)}/abandon`;
}

/** Fire-and-forget, from a `pagehide` handler. Never throws. */
export function reportUploadAbandoned(jobId: string): void {
  try {
    void fetch(abandonUploadPath(jobId), {
      method: "POST",
      keepalive: true,
      credentials: "same-origin",
    }).catch(() => undefined);
  } catch {
    // A browser that refuses the request has nothing more to offer here.
  }
}

/**
 * A `pagehide` that is really the end of the page. A page going into the
 * back/forward cache (`persisted`) may come back, so it is left alone; the
 * paused threshold covers it if it never does.
 */
export function pageIsClosing(event: Pick<PageTransitionEvent, "persisted">) {
  return !event.persisted;
}
