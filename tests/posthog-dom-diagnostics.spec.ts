import { expect, test } from "@playwright/test";
import type { CaptureResult } from "posthog-js";

import {
  type DiagnosticDocument,
  type DiagnosticElement,
  withDomDiagnostics,
} from "../src/lib/posthog-dom-diagnostics";

/**
 * PostHog issue 01a25eea: React threw "Cannot read properties of null
 * (reading 'removeChild')" removing a hoisted head tag that something else had
 * already taken out of the document. The `before_send` step adds a snapshot
 * of the head to that exception, and to nothing else, and never drops one.
 */

function exception(value: string, type = "TypeError"): CaptureResult {
  return {
    uuid: "00000000-0000-0000-0000-000000000000",
    event: "$exception",
    properties: { $exception_list: [{ type, value }] },
  } as CaptureResult;
}

function element(
  tagName: string,
  attributes: Record<string, string> = {},
  options: { react?: boolean; id?: string } = {},
): DiagnosticElement {
  const node: DiagnosticElement & Record<string, unknown> = {
    tagName,
    id: options.id ?? "",
    getAttribute: (name) => attributes[name] ?? null,
  };
  if (options.react) node["__reactFiber$abc123"] = {};
  return node;
}

function page(): DiagnosticDocument {
  return {
    head: {
      children: [
        element("META", { name: "viewport" }, { react: true }),
        element("TITLE", {}, { react: true }),
        element("LINK", { rel: "icon" }, { react: true }),
        element("LINK", { rel: "stylesheet", href: "/_next/static/a.css" }),
        ...Array.from({ length: 90 }, () =>
          element("SCRIPT", { src: "/_next/static/chunks/a.js" }),
        ),
        // Appended last, where an extension puts its own.
        element("STYLE", { id: "some-extension" }),
      ],
    },
    body: {
      children: [
        ...Array.from({ length: 45 }, () => element("SCRIPT")),
        element("DIV", {}, { react: true }),
        element("GRAMMARLY-DESKTOP-INTEGRATION"),
        element("DIV", {}, { id: "extension-root" }),
        element("SCRIPT"),
      ],
    },
    documentElement: {
      lang: "en",
      classList: { contains: (token) => token === "translated-ltr" },
    },
    // Only the HTML namespace is asked for: an SVG's <title> is not a second one.
    getElementsByTagNameNS: (namespace, name) => ({
      length:
        namespace === "http://www.w3.org/1999/xhtml" && name === "title"
          ? 2
          : 0,
    }),
  };
}

test("adds the head snapshot to a detached removeChild crash", () => {
  const event = withDomDiagnostics(
    exception("Cannot read properties of null (reading 'removeChild')"),
    page(),
  );
  expect(event?.properties).toMatchObject({
    dom_title_count: 2,
    dom_head_nodes: ["meta[viewport]", "title", "link[icon]", "*style"],
    dom_foreign_body_roots: [
      "grammarly-desktop-integration",
      "div#extension-root",
    ],
    dom_translated: true,
    dom_html_lang: "en",
  });
  // The exception itself still goes out unchanged.
  expect(event?.properties?.$exception_list).toEqual([
    {
      type: "TypeError",
      value: "Cannot read properties of null (reading 'removeChild')",
    },
  ]);
});

test("recognises Safari's wording of the same crash", () => {
  const event = withDomDiagnostics(
    exception("null is not an object (evaluating 'e.parentNode.removeChild')"),
    page(),
  );
  expect(event?.properties?.dom_title_count).toBe(2);
});

test("recognises Firefox's wording of the same crash", () => {
  const event = withDomDiagnostics(
    exception(`can't access property "removeChild", e.parentNode is null`),
    page(),
  );
  expect(event?.properties?.dom_title_count).toBe(2);
});

test("adds the same snapshot to a hydration mismatch", () => {
  // PostHog issue 01a285d4: the production message, verbatim up to its args.
  for (const value of [
    "Minified React error #418; visit https://react.dev/errors/418?args[]=HTML&args[]= for the full message or use the non-minified dev environment for full errors and additional helpful warnings.",
    "Hydration failed because the server rendered HTML didn't match the client. As a result this tree will be regenerated on the client.",
  ]) {
    const event = withDomDiagnostics(exception(value, "Error"), page());
    expect(event?.properties).toMatchObject({
      dom_foreign_body_roots: [
        "grammarly-desktop-integration",
        "div#extension-root",
      ],
      dom_translated: true,
    });
    expect(event?.properties?.$exception_list).toEqual([
      { type: "Error", value },
    ]);
  }
});

test("leaves every other event untouched", () => {
  for (const event of [
    exception("Cannot read properties of null (reading 'appendChild')"),
    exception("Failed to execute 'removeChild' on 'Node'", "NotFoundError"),
    // Another minified React error, whose number only starts with 418.
    exception(
      "Minified React error #4180; visit https://react.dev/errors/4180",
      "Error",
    ),
    {
      uuid: "1",
      event: "$pageview",
      properties: { $current_url: "/dashboard/team/roster" },
    } as CaptureResult,
  ]) {
    expect(withDomDiagnostics(event, page())).toBe(event);
  }
});

test("passes null through and needs a document to add anything", () => {
  expect(withDomDiagnostics(null, page())).toBeNull();
  const event = exception(
    "Cannot read properties of null (reading 'removeChild')",
  );
  expect(withDomDiagnostics(event, undefined)).toBe(event);
});

test("sends the event as it came when the snapshot throws", () => {
  const event = exception(
    "Cannot read properties of null (reading 'removeChild')",
  );
  const broken = {
    ...page(),
    getElementsByTagNameNS: () => {
      throw new Error("detached document");
    },
  };
  expect(withDomDiagnostics(event, broken)).toBe(event);
});
