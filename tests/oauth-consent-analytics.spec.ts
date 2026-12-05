import { expect, test } from "@playwright/test";
import { connectorApp, connectorName } from "@/lib/auth/oauth-consent";
import nextConfig from "../next.config";

/**
 * `oauth_consent_viewed` / `oauth_consent_decided` name the asking app by
 * `connectorApp()`. Under dynamic client registration the client's name is
 * whatever the registrant typed, so the event reads the allowlisted callback
 * instead — these pin that only a fixed enum, or null, can leave the browser.
 */

test("each allowlisted callback names its app", () => {
  expect(connectorApp("https://claude.ai/api/mcp/auth_callback")).toBe(
    "claude",
  );
  expect(connectorApp("https://claude.com/api/mcp/auth_callback")).toBe(
    "claude",
  );
  expect(
    connectorApp("https://chatgpt.com/connector_platform_oauth_redirect"),
  ).toBe("chatgpt");
  expect(connectorApp("https://chatgpt.com/connector/oauth/abc_123")).toBe(
    "chatgpt",
  );
  expect(
    connectorApp("https://oauth-redirect.googleusercontent.com/r/some-app"),
  ).toBe("gemini");
  expect(connectorApp("https://www.cursor.com/agents/mcp/oauth/callback")).toBe(
    "cursor",
  );
  expect(connectorApp("http://localhost:8787/callback")).toBe("local");
  expect(connectorApp("http://127.0.0.1:33418/cb")).toBe("local");
});

test("a callback off the allowlist, or none, is null — never its host", () => {
  expect(connectorApp(null)).toBeNull();
  expect(connectorApp("")).toBeNull();
  expect(connectorApp("https://evil.example/api/mcp/auth_callback")).toBeNull();
  expect(connectorApp("https://claude.ai/somewhere-else")).toBeNull();
  expect(
    connectorApp("cursor://anysphere.cursor-mcp/oauth/callback"),
  ).toBeNull();
  expect(connectorApp("not a url")).toBeNull();
});

/**
 * The consent page's title names the app by `connectorName()`. A hosted app
 * gets this file's own word for its callback; a loopback client gets none,
 * so the page falls back to "an app calling itself…" and never prints a
 * self-chosen name as fact.
 */
test("the page names a hosted app from its callback, and a local one not at all", () => {
  expect(
    connectorName(connectorApp("https://claude.ai/api/mcp/auth_callback")),
  ).toBe("Claude");
  expect(
    connectorName(connectorApp("https://chatgpt.com/connector/oauth/abc_123")),
  ).toBe("ChatGPT");
  expect(
    connectorName(
      connectorApp("https://oauth-redirect.googleusercontent.com/r/some-app"),
    ),
  ).toBe("Gemini");
  expect(
    connectorName(
      connectorApp("https://www.cursor.com/agents/mcp/oauth/callback"),
    ),
  ).toBe("Cursor");
  expect(
    connectorName(connectorApp("http://localhost:8787/callback")),
  ).toBeNull();
  expect(
    connectorName(connectorApp("https://evil.example/api/mcp/auth_callback")),
  ).toBeNull();
  expect(connectorName(null)).toBeNull();
});

/**
 * A consent page that can be framed can be clickjacked: another site draws
 * it under its own artwork and a click lands on Allow. `next.config.ts`
 * forbids framing on every `/oauth/` path, in both the current header and
 * the older one.
 */
test("the consent page cannot be drawn inside another site's frame", async () => {
  const rules = (await nextConfig.headers?.()) ?? [];
  const oauth = rules.find((rule) => rule.source === "/oauth/:path*");
  expect(oauth?.headers).toEqual(
    expect.arrayContaining([
      { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
      { key: "X-Frame-Options", value: "DENY" },
    ]),
  );
});
