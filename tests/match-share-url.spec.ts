import { expect, test } from "@playwright/test";

import { matchPageUrl, matchShareUrl } from "@/lib/data/match-share-url";

/**
 * A shared match link is built on the address it is handed out from. The
 * Share popover passes the address its reader is on, so a dev server opened
 * from a phone on the network (`http://192.168.1.20:3000`) hands out a link
 * that phone can open, rather than the configured `localhost:3000`. With no
 * address given (the MCP connector, which has no reader's page), it is the
 * configured site.
 */
test.describe("match share links", () => {
  test("are built on the address they are handed out from", () => {
    expect(matchShareUrl("abc", "http://192.168.1.20:3000")).toBe(
      "http://192.168.1.20:3000/m/abc",
    );
    expect(matchPageUrl("m-1", "https://app.advantage-analytics.com")).toBe(
      "https://app.advantage-analytics.com/dashboard/matches/m-1",
    );
  });

  test("fall back to the configured site, and escape the token", () => {
    const configured = process.env.NEXT_PUBLIC_SITE_URL;
    process.env.NEXT_PUBLIC_SITE_URL = "https://app.example.com/";
    try {
      expect(matchShareUrl("a/b")).toBe("https://app.example.com/m/a%2Fb");
    } finally {
      if (configured === undefined) delete process.env.NEXT_PUBLIC_SITE_URL;
      else process.env.NEXT_PUBLIC_SITE_URL = configured;
    }
  });
});
