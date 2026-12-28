import posthog from "posthog-js";
import { isPostHogOffInDev } from "@/lib/posthog-client";
import { dropUnfixableNoise } from "@/lib/posthog-noise";
import { withDomDiagnostics } from "@/lib/posthog-dom-diagnostics";
import { rememberLandingUtms } from "@/lib/analytics";
import { maskReplayText } from "@/lib/ui/replay-unmask";

const projectToken = process.env.NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN;
const apiHost = process.env.NEXT_PUBLIC_POSTHOG_HOST;

// Optional: without both values the app runs with PostHog off. `next dev`
// also runs with it off unless NEXT_PUBLIC_POSTHOG_IN_DEV=true.
if (isPostHogOffInDev) {
  // Silent: the default for every local session, not a misconfiguration.
} else if (!projectToken || !apiHost) {
  if (process.env.NODE_ENV === "development") {
    console.warn(
      "[posthog] PostHog is off: set NEXT_PUBLIC_POSTHOG_PROJECT_TOKEN and NEXT_PUBLIC_POSTHOG_HOST to enable it (see .env.example).",
    );
  }
} else {
  posthog.init(projectToken, {
    api_host: apiHost,
    defaults: "2026-01-30",
    capture_exceptions: true,
    // Link-scanner rejections and other errors no code of ours can fix are
    // dropped; a React removeChild-on-null crash or hydration mismatch is
    // sent with a snapshot of the page's <head> and <body> roots so the next
    // one can say whether an extension was editing the page (PostHog issues
    // 01a25eea and 01a285d4, see posthog-dom-diagnostics.ts).
    before_send: [dropUnfixableNoise, withDomDiagnostics],
    debug: process.env.NODE_ENV === "development",

    // Privacy. The dashboard shows athletes' names, photos and performance
    // data — some of them minors on high-school and club programs — and none
    // of it is needed to understand how the product is used. Replays keep
    // layout, clicks and errors; the content stays in Supabase.
    session_recording: {
      maskAllInputs: true,
      // Every text node renders as asterisks in the replay...
      maskTextSelector: "*",
      // ...except the UI's own words — step titles, button verbs, field
      // captions — marked `replayUnmask()` in the source. An allowlist:
      // unmarked text, a name included, stays masked. See replay-unmask.ts.
      maskTextFn: maskReplayText,
      // Profile photos and program crests become grey placeholders.
      blockSelector: "img",
    },
    // Autocapture records that a roster row was clicked, not whose name it held.
    mask_all_text: true,
    mask_all_element_attributes: true,
    // A click that changes nothing on screen — no navigation, no DOM change,
    // no scroll within a beat — as `$dead_click`. The daily UX report needs
    // it to find buttons that look pressable but are not; rage clicks only
    // catch the ones somebody hammered. Rides the same masking as autocapture.
    capture_dead_clicks: true,
    // Console output is attached to replays unmasked, and the app logs ids and
    // Supabase errors there.
    enable_recording_console_log: false,
    // Auth links carry one-time credentials in the query string, and every
    // pageview records the URL.
    mask_personal_data_properties: true,
    custom_personal_data_properties: [
      "token",
      "token_hash",
      "code",
      "access_token",
      "refresh_token",
    ],
  });
}

// Attribution for sign-up's $set_once UTM properties — see analytics.ts.
rememberLandingUtms();
