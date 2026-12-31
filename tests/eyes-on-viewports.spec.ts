import { existsSync, globSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { expect, test } from "@playwright/test";

import {
  gateArea,
  gateVerdict,
  INTERNAL_AREAS,
  OPEN_ON_PHONES,
  openOnPhones,
  parseWidths,
  widthsFor,
} from "../scripts/eyes-on/viewports.mjs";

test.describe("eyes-on screen sizes", () => {
  test("a dashboard page opens at 1440, 1024 and 768", () => {
    for (const path of ["/dashboard", "/dashboard/matches?q=a", "/admin/teams"])
      expect(widthsFor(path)).toEqual([1440, 1024, 768]);
  });

  test("a page phones can read opens at 390 too", () => {
    for (const path of ["/login", "/m/abc?view=video", "/dashboard/ask"])
      expect(widthsFor(path)).toEqual([1440, 1024, 768, 390]);
  });

  test("an unchanged page opens at 1440 only", () => {
    expect(widthsFor("/dashboard/matches", { unchanged: true })).toEqual([
      1440,
    ]);
    expect(widthsFor("/login", { unchanged: true })).toEqual([1440]);
  });

  test("a name that only starts like a gated area is not in it", () => {
    expect(gateArea("/labels")).toBeNull();
    expect(gateArea("/label/guide")).toBe("/label");
    expect(gateArea("/dashboard/asking")).toBe("/dashboard");
  });

  test("the gate is judged on the page asked for", () => {
    expect(gateVerdict("/dashboard", "/dashboard", true)).toBe("shown");
    expect(gateVerdict("/dashboard", "/dashboard", false)).toBe("missing");
    expect(gateVerdict("/dashboard/ask", "/dashboard/ask", false)).toBe("none");
    expect(gateVerdict("/login", "/login", true)).toBe("unexpected");
    expect(gateVerdict("/design", "/design", false)).toBeNull();
  });

  test("a page that redirects across the gate's line is not judged", () => {
    // An onboarded reader is sent on to the dashboard, where the gate belongs.
    expect(gateVerdict("/onboarding", "/dashboard", true)).toBe("not checked");
    expect(gateVerdict("/dashboard", "/terms-update", false)).toBe(
      "not checked",
    );
    expect(gateVerdict("/request-access", "https://example.com/", false)).toBe(
      "not checked",
    );
  });

  test("--viewports takes widths, widest first", () => {
    expect(parseWidths("768, 1440,768")).toEqual([1440, 768]);
    for (const bad of ["", "768,", "phone", "100", "768x1024"])
      expect(parseWidths(bad)).toBeNull();
  });
});

/**
 * viewports.mjs repeats what the app decides: which layouts mount the gate and
 * which pages it lets through. These read the app and fail when the two part.
 */
test.describe("which pages a phone can open, from the app's own code", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  const pages = globSync("src/app/**/page.tsx");

  /** `src/app/(auth)/login/page.tsx` → `/login`. */
  const routeOf = (file: string) =>
    "/" +
    dirname(file)
      .split("/")
      .slice(2)
      .filter((part) => !/^\(.*\)$/.test(part))
      .join("/");

  /** Does a layout above this page mount the gate, itself or in the shell? */
  const underGate = (file: string) => {
    for (let dir = dirname(file); dir !== "src"; dir = dirname(dir)) {
      const layout = join(dir, "layout.tsx");
      if (
        existsSync(layout) &&
        /<(MobileGate|DashboardShell)\b/.test(read(layout))
      )
        return true;
    }
    return false;
  };

  test("the pages the gate lets through are the ones it names", () => {
    const gate = read("src/components/dashboard/mobile-gate.tsx");
    const named = [...gate.matchAll(/pathname === "([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(named.sort()).toEqual([...OPEN_ON_PHONES].sort());
    expect(read("src/components/dashboard/dashboard-shell.tsx")).toContain(
      "<MobileGate />",
    );
  });

  test("every page is gated here exactly when its layout gates it", () => {
    expect(pages.length).toBeGreaterThan(80);
    const wrong = pages.filter((file) => {
      const route = routeOf(file);
      const gated = underGate(file) && !OPEN_ON_PHONES.includes(route);
      return gated !== (gateArea(route) !== null);
    });
    expect(wrong).toEqual([]);
  });

  test("our own tools stay off the phone list", () => {
    for (const area of INTERNAL_AREAS) {
      expect(pages.some((file) => routeOf(file) === area)).toBe(true);
      expect(openOnPhones(area)).toBe(false);
    }
  });
});
