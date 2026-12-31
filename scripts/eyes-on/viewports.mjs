// Which screen sizes scripts/eyes-on/capture.mjs opens a path at. No side
// effects, so a spec can import it without a browser.

/** The size every run had before there were several, and the one a page that
 * did not change is still opened at. Its files keep their plain names. */
export const REFERENCE_WIDTH = 1440;
/** Below the dashboard's 768px gate; opened as a touch device. */
export const PHONE_WIDTH = 390;

const HEIGHTS = { 390: 844, 768: 1024, 1024: 768, 1440: 900 };

/** Widest first: the reference size decides whether the others are worth it. */
export const DESKTOP_WIDTHS = [1440, 1024, 768];

export function viewportOf(width) {
  return { width, height: HEIGHTS[width] ?? 900 };
}

/** Areas whose layout mounts `MobileGate`. tests/eyes-on-viewports.spec.ts
 * reads the layouts and fails when this list and they disagree. */
export const GATED_AREAS = ["/dashboard", "/admin", "/label"];
/** The pages `MobileGate` lets through (`isAsk` in mobile-gate.tsx). */
export const OPEN_ON_PHONES = ["/dashboard/ask", "/dashboard/team/ask"];
/** Our own tools: outside the gate, but no phone user is sent to them. */
export const INTERNAL_AREAS = ["/design", "/wizard-reproduction"];

const under = (area, path) => path === area || path.startsWith(`${area}/`);

/** The area whose gate covers this path on a phone, or null when none does. */
export function gateArea(path) {
  const { pathname } = new URL(path, "http://localhost");
  if (OPEN_ON_PHONES.includes(pathname)) return null;
  return GATED_AREAS.find((area) => under(area, pathname)) ?? null;
}

/** Can a phone user read this page, rather than the gate? */
export function openOnPhones(path) {
  const { pathname } = new URL(path, "http://localhost");
  return (
    gateArea(path) === null &&
    !INTERNAL_AREAS.some((area) => under(area, pathname))
  );
}

/**
 * What the gate did on a phone: "shown" or "missing" where it belongs, "none"
 * or "unexpected" where it does not, and null for our own tools. It is judged
 * on the page asked for only. One that sent the reader across the gate's line
 * (/onboarding to /dashboard, once onboarded) is "not checked".
 */
export function gateVerdict(path, finalUrl, covered) {
  const gated = gateArea(path) !== null;
  if (!gated && !openOnPhones(path)) return null;
  // `finalUrl` keeps its origin when the page left this site.
  const landedAlike =
    finalUrl.startsWith("/") &&
    (gated ? gateArea(finalUrl) !== null : openOnPhones(finalUrl));
  if (!landedAlike) return "not checked";
  if (gated) return covered ? "shown" : "missing";
  return covered ? "unexpected" : "none";
}

/** The sizes a path is opened at when nobody names any. */
export function widthsFor(path, { unchanged = false } = {}) {
  if (unchanged) return [REFERENCE_WIDTH];
  return openOnPhones(path)
    ? [...DESKTOP_WIDTHS, PHONE_WIDTH]
    : [...DESKTOP_WIDTHS];
}

/** `--viewports 768,1440` as widths, widest first; null when it is not that. */
export function parseWidths(value) {
  const parts = value.split(",").map((part) => part.trim());
  if (!parts.every((part) => /^\d{3,4}$/.test(part))) return null;
  const widths = [...new Set(parts.map(Number))];
  if (widths.some((width) => width < 320)) return null;
  return widths.sort((a, b) => b - a);
}
