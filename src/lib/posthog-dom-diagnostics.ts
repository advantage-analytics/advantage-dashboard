import type { CaptureResult } from "posthog-js";

import { exceptionEntries } from "@/lib/posthog-noise";

/**
 * What the page's `<head>` held when React failed to remove a node.
 *
 * PostHog issue 01a25eea (2026-12-10, /dashboard/team/roster, Chrome 139 on
 * Windows): "TypeError: Cannot read properties of null (reading
 * 'removeChild')", thrown 0.6s after `roster_player_added` while React
 * committed the refreshed page. Every frame is React DOM's deletion traversal
 * and the throwing frame is its first switch case, the hoistable one
 * (`<title>`, `<meta>`, `<link>`): React calls
 * `node.parentNode.removeChild(node)` there outside any try, so the message
 * means the element was already out of the document before React removed it.
 * The only hoistables on that page are Next's metadata tags, and nothing in
 * this repo touches `<head>`, so something else took it out: a browser
 * extension, a translator, or a React/Next bug. The exception alone can't say
 * which, and the node is gone by the time it is reported.
 *
 * So the next report carries what is still there to see. Tag names and the
 * attributes that say what a head tag is for, never text, classes or values
 * that could name a person:
 *
 * - `dom_title_count`: `<title>` elements in the document. Next renders one;
 *   two means something injected its own.
 * - `dom_head_nodes`: each `<head>` child as `tag[rel|name|property]`, with
 *   `*` marking one React does not own (no `__reactFiber$` / `__reactMarker$`
 *   key on it). A tag not marked React's was put there by something else.
 * - `dom_foreign_body_roots`: `<body>` children React does not own, as
 *   `tag#id`. Extensions mount their UI here (`grammarly-desktop-integration`
 *   and the like); React's root and its portals are owned.
 * - `dom_translated`: Google Translate's `translated-ltr`/`-rtl` class on
 *   `<html>`, and `dom_html_lang` for the language it claims.
 *
 * Nothing is dropped: every event passes through, with or without these.
 */

/** Chrome's wording, and Safari's ("null is not an object (evaluating 'a.parentNode.removeChild')"). */
const DETACHED_REMOVE = /reading 'removeChild'|evaluating '[^']*\.removeChild'/;

/** The parts of `document` the snapshot reads — injectable so a spec needs no browser. */
export type DiagnosticElement = {
  tagName: string;
  id?: string;
  getAttribute(name: string): string | null;
};

export type DiagnosticDocument = {
  head: { children: ArrayLike<DiagnosticElement> } | null;
  body: { children: ArrayLike<DiagnosticElement> } | null;
  documentElement: {
    lang?: string;
    classList?: { contains(token: string): boolean };
  } | null;
  getElementsByTagName(name: string): { length: number };
};

/** Bounded, so a page an extension has flooded cannot bloat the event. */
const MAX_NODES = 40;

function reactOwned(element: DiagnosticElement): boolean {
  return Object.keys(element).some(
    (key) =>
      key.startsWith("__reactFiber$") || key.startsWith("__reactMarker$"),
  );
}

function headLabel(element: DiagnosticElement): string {
  const tag = element.tagName.toLowerCase();
  const purpose =
    element.getAttribute("rel") ??
    element.getAttribute("name") ??
    element.getAttribute("property") ??
    element.getAttribute("http-equiv");
  const label = purpose ? `${tag}[${purpose.slice(0, 40)}]` : tag;
  return reactOwned(element) ? label : `*${label}`;
}

function bodyLabel(element: DiagnosticElement): string {
  const tag = element.tagName.toLowerCase();
  return element.id ? `${tag}#${element.id.slice(0, 40)}` : tag;
}

/** Filtered before it is cut, so dozens of skipped nodes cannot push out a kept one. */
function firstN(
  list: ArrayLike<DiagnosticElement> | undefined,
  keep: (element: DiagnosticElement) => boolean = () => true,
) {
  return Array.from(list ?? [])
    .filter(keep)
    .slice(0, MAX_NODES);
}

/** True for the exception this module exists to explain. */
export function isDetachedRemoveChild(event: CaptureResult): boolean {
  return (
    event.event === "$exception" &&
    exceptionEntries(event).some(
      ({ value }) => typeof value === "string" && DETACHED_REMOVE.test(value),
    )
  );
}

export function domSnapshot(doc: DiagnosticDocument): Record<string, unknown> {
  const html = doc.documentElement;
  return {
    dom_title_count: doc.getElementsByTagName("title").length,
    dom_head_nodes: firstN(doc.head?.children).map(headLabel),
    // Next streams its RSC payload as inline <script>s outside React's tree;
    // they are expected, so they would only crowd out what is not.
    dom_foreign_body_roots: firstN(
      doc.body?.children,
      (element) =>
        !reactOwned(element) && element.tagName.toLowerCase() !== "script",
    ).map(bodyLabel),
    dom_translated:
      html?.classList?.contains("translated-ltr") === true ||
      html?.classList?.contains("translated-rtl") === true,
    dom_html_lang: html?.lang ?? null,
  };
}

/**
 * posthog-js `before_send` step: add the snapshot to a detached-removeChild
 * exception. Never throws and never drops — a failure here sends the event as
 * it came.
 */
export function withDomDiagnostics(
  event: CaptureResult | null,
  doc: DiagnosticDocument | undefined = typeof document === "undefined"
    ? undefined
    : document,
): CaptureResult | null {
  if (!event || !doc || !isDetachedRemoveChild(event)) return event;
  try {
    return {
      ...event,
      properties: { ...event.properties, ...domSnapshot(doc) },
    };
  } catch {
    return event;
  }
}
