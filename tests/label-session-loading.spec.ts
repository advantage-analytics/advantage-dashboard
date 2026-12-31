import { expect, test } from "@playwright/test";
import { existsSync, readFileSync } from "node:fs";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader } from "./fixtures/vm-modules";

/**
 * A labeller's match (`/label/[sessionId]`) takes seconds to load, and the
 * route had no `loading.tsx`: the "Assigned to you" row on `/label` showed no
 * sign its click had landed, so labellers rage-clicked it and went back to the
 * board (PostHog, 2026-11-20). The route now draws the console's black full
 * screen while it loads.
 *
 * Offline: the skeleton is loaded from source and rendered to static markup.
 * What is asserted is the loading contract
 * (`.skills/advantage-analytics-design/reference/empty-and-loading.md`), not
 * pixels.
 */

const FILE = "src/app/label/[sessionId]/loading.tsx";
const loader = createLoader({ stubs: {} });

function render(): string {
  const { default: Loading } = loader.load(FILE) as {
    default: React.ComponentType;
  };
  return renderToStaticMarkup(React.createElement(Loading));
}

test("the label session route has its own loading.tsx", () => {
  expect(existsSync(FILE)).toBe(true);
});

test("it draws the console's black full screen with labelled status regions", () => {
  const html = render();
  expect(html).toContain("data-label-session-loading");
  expect(html).toContain("bg-black");
  const labels = [...html.matchAll(/role="status" aria-label="([^"]+)"/g)].map(
    (m) => m[1],
  );
  expect(labels).toEqual(["Loading the match", "Loading the points"]);
});

test("every bar is the shared PendingBar in its dark tone", () => {
  const html = render();
  const bars = html.match(/data-pending-bar=""/g) ?? [];
  expect(bars.length).toBeGreaterThan(3);
  expect(html).not.toContain("bg-[var(--surface-skeleton)]");
  expect(html).toContain("bg-white/[0.08]");
});

test("the court is upright and the rows run past the window's foot", () => {
  const html = render();
  const box = /data-court-pending="" class="absolute" style="([^"]+)"/.exec(
    html,
  )?.[1];
  expect(box).toBeTruthy();
  const pct = (name: string) =>
    Number(new RegExp(`${name}:([\\d.]+)%`).exec(box!)![1]);
  const ratio = Number(/aspect-ratio:([\d.]+)/.exec(html)![1]);
  expect(pct("height")).toBeGreaterThan(pct("width") * ratio);
  expect(html.match(/h-\[52px\]/g)!.length * 52).toBeGreaterThan(1440);
  expect(html).toContain("h-[46px]");
  // A match being checked: two flag counts, then Undo, Redo, the shortcuts and
  // the ⋯. A published one drops Undo and Redo, which moves nothing after them.
  expect(html.match(/data-flag-count-pending/g)).toHaveLength(2);
  expect(html.match(/data-header-button-pending/g)).toHaveLength(4);
  expect(html).not.toContain("data-grip-pending");
  // Publish sits in a footer under the points, not in the header.
  expect(html).toMatch(/data-label-footer-pending[\s\S]*h-8 w-\[68px\]/);
  // The arrow keys come before the way out, on both, at the same width.
  expect(html).toMatch(
    /data-label-footer-pending[\s\S]*data-move-keys-pending="" class="[^"]*@min-\[480px\]:inline-flex[\s\S]*h-8 w-\[68px\]/,
  );
  expect(
    readFileSync("src/components/admin/labels/label-black-rail.tsx", "utf8"),
  ).toMatch(/data-move-keys=""\s+className="[^"]*@min-\[480px\]:inline-flex/);
  expect(html).not.toContain("w-[60px]");
  // 2 m and 4 m behind each baseline.
  expect(html.match(/data-court-guide-pending/g)).toHaveLength(4);
});

test("the header keeps one width for the points checked, loading and loaded", () => {
  // The buttons before it moved by up to 14px as a match landed.
  expect(render()).toContain("w-[54px]");
  expect(
    readFileSync("src/components/admin/labels/label-black-rail.tsx", "utf8"),
  ).toMatch(/data-label-rail-progress=""[\s\S]{0,600}min-w-\[54px\]/);
});
