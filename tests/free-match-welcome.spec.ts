import { readFileSync } from "node:fs";
import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";

/**
 * "Your next match is on us", the welcome from January 1: who it is for, and
 * the words it promises them.
 */
const passthrough = ({ children }: { children?: React.ReactNode }) =>
  React.createElement("div", null, children);

const { FreeMatchWelcomeDialog, announcesFreeMatch } = createLoader({
  stubs: {
    "@radix-ui/react-dialog": {
      Root: passthrough,
      Portal: passthrough,
      Overlay: () => null,
      Content: passthrough,
      Title: passthrough,
      Description: passthrough,
    },
    "next/image": { default: () => null, __esModule: true },
    "next/link": {
      default: ({
        href,
        children,
      }: {
        href: string;
        children: React.ReactNode;
      }) => React.createElement("a", { href }, children),
      __esModule: true,
    },
    "next/navigation": { usePathname: () => "/dashboard" },
    "@/components/dashboard/workspace-provider": { useWorkspace: () => ({}) },
    "@/components/dashboard/shared/dialog-close": { DialogClose: () => null },
    "@/components/ui/confirm-dialog": { ConfirmAside: passthrough },
    "@/components/ui/live-dots": { LiveDots: () => null },
  },
}).load("src/components/dashboard/free-match-welcome-dialog.tsx") as {
  FreeMatchWelcomeDialog: React.ComponentType<Record<string, unknown>>;
  announcesFreeMatch: (
    workspace: { id: string; kind: string; plan: string | null },
    hours: { workspaceId: string; freeMatchSeconds?: number } | null,
    now: Date,
  ) => boolean;
};

const JAN_1 = new Date("2027-01-01T00:00:00Z");
const FREE = { id: "u1", kind: "personal", plan: "free" };
const UNUSED = { workspaceId: "u1", freeMatchSeconds: 7200 };

test("a Free player with the match unused is told, from January 1 UTC", () => {
  expect(announcesFreeMatch(FREE, UNUSED, JAN_1)).toBe(true);
  expect(announcesFreeMatch({ ...FREE, plan: null }, UNUSED, JAN_1)).toBe(true);
  expect(
    announcesFreeMatch(FREE, UNUSED, new Date("2026-12-31T23:59:59Z")),
  ).toBe(false);
});

test("nobody else is told", () => {
  const cases: [string, typeof FREE, typeof UNUSED | null][] = [
    ["the match is used", FREE, { workspaceId: "u1" } as typeof UNUSED],
    ["a paid player", { ...FREE, plan: "player" }, UNUSED],
    ["a team", { ...FREE, kind: "team" }, UNUSED],
    ["a failed read", FREE, null],
    ["another workspace's answer", FREE, { ...UNUSED, workspaceId: "p1" }],
  ];
  for (const [name, workspace, hours] of cases)
    expect(announcesFreeMatch(workspace, hours, JAN_1), name).toBe(false);
});

test("the words: one free match, then what stays free", () => {
  const html = renderToStaticMarkup(
    React.createElement(FreeMatchWelcomeDialog, {
      open: true,
      onOpenChange: () => {},
    }),
  );
  const words = html.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
  expect(words).toContain("Your next match is on us.");
  expect(words).toContain("1 free match, up to 2 hours of video");
  expect(words).toContain(
    "Also free SwingVision imports Unlimited Match report and stats With every match Ask about your game 20 questions a month",
  );
  expect(words).toContain(
    "No card or plan needed. After this match, choose a plan or buy hours as you go.",
  );
  // It reaches people who have been here for months, and promises no reset.
  expect(words).not.toMatch(/welcome|beta|every month|resets/i);
  expect(html).toContain('href="/dashboard/matches/new"');
  expect(html).toContain('href="/dashboard/settings/plan"');
});

test("the shell mounts it on every page, and the scripts dismiss it", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  expect(read("src/components/dashboard/dashboard-shell.tsx")).toContain(
    "<FreeMatchWelcome />",
  );
  for (const script of [
    "scripts/eyes-on/capture.mjs",
    "scripts/speed/measure.mjs",
  ])
    expect(read(script)).toContain('"adv:free-match-welcome-seen", "1"');
});
