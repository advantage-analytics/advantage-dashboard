import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";

/**
 * The beta welcome dialog's allowance lines. A team's hours come back every
 * month; a player's December hours are the last, so the dialog must not
 * promise a reset that will not happen.
 */
const passthrough = ({ children }: { children?: React.ReactNode }) =>
  React.createElement("div", null, children);

function render(terms: object): string {
  const { BetaWelcomeDialog } = createLoader({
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
      "next/link": { default: passthrough, __esModule: true },
      "@/components/dashboard/workspace-provider": { useWorkspace: () => ({}) },
      "@/components/dashboard/shared/dialog-close": { DialogClose: () => null },
      "@/components/ui/confirm-dialog": { ConfirmAside: passthrough },
      "@/components/ui/live-dots": { LiveDots: () => null },
    },
  }).load("src/components/dashboard/beta-welcome-dialog.tsx") as {
    BetaWelcomeDialog: React.ComponentType<Record<string, unknown>>;
  };
  return renderToStaticMarkup(
    React.createElement(BetaWelcomeDialog, {
      open: true,
      onOpenChange: () => {},
      terms,
    }),
  )
    .replace(/<[^>]+>/g, " ")
    .replace(/\s+/g, " ");
}

test("a player's last month says this month and when it ends", () => {
  const words = render({ hours: 2, tier: "beta", resets: false });
  expect(words).toContain("your account gets this month.");
  expect(words).toContain("analysis, this month");
  expect(words).toContain("Ends December 31");
  expect(words).not.toMatch(/every month|Resets on the 1st/);
});

test("a team's hours still come back every month", () => {
  const words = render({ hours: 75, tier: "pilot", resets: true });
  expect(words).toContain("your team gets every month.");
  expect(words).toContain("analysis, every month");
  expect(words).toContain("Resets on the 1st");
});
