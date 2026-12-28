import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader } from "./fixtures/vm-modules";

/**
 * The admin header on one match: "Matches › Avery vs Ellis" where the area's
 * name sits, so the report needs no bar of its own. The link comes from the
 * address and the names from the page (`admin-report-header.tsx`).
 */
const PASS = ({ children }: { children?: React.ReactNode }) =>
  React.createElement(React.Fragment, null, children);

const EMPTY = React.createElement(React.Fragment);

function header(pathname: string, slot: React.ReactNode = null) {
  const { AdminHeader } = createLoader({
    stubs: {
      "next/navigation": { usePathname: () => pathname },
      "next/image": { __esModule: true, default: () => null },
      "next/link": {
        __esModule: true,
        default: (props: object) => React.createElement("a", props),
      },
      "@/components/admin/admin-account-menu": { AdminAccountMenu: () => null },
      "@/components/admin/admin-search": { AdminSearch: () => null },
      "@/components/admin/matches/admin-report-header": {
        reportBackHref: (id: string) => `/admin/matches?id=${id}`,
      },
      "@/components/dashboard/header-slot": {
        EMPTY_SLOT: EMPTY,
        useHeaderSlot: () => slot,
      },
      "@/components/dashboard/loading/pending": {
        PendingBar: () => React.createElement("i", { "data-bar": "" }),
        PendingRegion: PASS,
      },
      "@/components/dashboard/leave-guard-context": {
        useConfirmLeave: () => () => false,
      },
      "@/components/dashboard/shared/chrome-tooltip": { ChromeTooltip: PASS },
    },
  }).load("src/components/admin/admin-header.tsx") as {
    AdminHeader: React.ComponentType<Record<string, unknown>>;
  };
  return renderToStaticMarkup(
    React.createElement(AdminHeader, {
      nav: { tabs: {} },
      viewer: { name: "A", email: "", initials: "A", avatarUrl: null },
    }),
  );
}

test("one match: the way back, then its names", () => {
  const html = header("/admin/matches/m-1", "Avery vs Ellis");
  const trail = html.match(/<nav aria-label="Breadcrumb".*?<\/nav>/)?.[0] ?? "";
  expect(trail).toContain('href="/admin/matches?id=m-1"');
  expect(trail).toContain('aria-keyshortcuts="Escape"');
  expect(trail.replace(/<[^>]+>/g, "")).toBe("MatchesAvery vs Ellis");
});

test("before the names land, the way back already works", () => {
  const html = header("/admin/matches/m-1");
  expect(html).toContain('href="/admin/matches?id=m-1"');
  // The names' place is held, so nothing moves when they arrive.
  expect(html.split("<svg").length - 1).toBe(1);
  expect(html.split("data-bar").length - 1).toBe(1);
});

test("a page with no match to name holds nothing and waits for nothing", () => {
  const html = header("/admin/matches/m-1", EMPTY);
  expect(html).toContain('href="/admin/matches?id=m-1"');
  expect(html).not.toContain("<svg");
  expect(html).not.toContain("data-bar");
});

test("every other admin page says Admin", () => {
  for (const path of ["/admin", "/admin/matches", "/admin/labels/s-1"]) {
    const html = header(path);
    expect(html).not.toContain("Breadcrumb");
    expect(html).toContain("Admin</span>");
  }
});

test("the report's box is a plain string the server page can join", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  expect(read("src/components/admin/matches/admin-report-box.ts")).not.toMatch(
    /^"use client"/m,
  );
  expect(read("src/app/admin/matches/[matchId]/page.tsx")).toContain(
    'import { ADMIN_REPORT_BOX } from "@/components/admin/matches/admin-report-box";',
  );
});
