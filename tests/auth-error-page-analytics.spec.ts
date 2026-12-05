import { expect, test } from "@playwright/test";
import {
  capturedEvents,
  openHarness,
  serveHarness,
} from "./fixtures/admin-team-harness-server";
import { authErrorPageReason } from "../src/lib/auth/auth-error-reason";
import { MISSING_TOKEN_ERROR, errorHref } from "../src/lib/auth/confirm-link";
import { toAuthError } from "../src/lib/auth/error-messages";
import {
  EXPIRED_AUTHORIZATION_ERROR,
  MISSING_AUTHORIZATION_ERROR,
  OAUTH_UNAVAILABLE_ERROR,
  UNKNOWN_CLIENT_ERROR,
  UNREADABLE_AUTHORIZATION_ERROR,
} from "../src/lib/auth/oauth-consent";

/**
 * `auth_error_shown`: the auth `/error` page sent nothing, so the only new
 * sign-up on 2026-12-02 (a confirmation link reopened on a second device,
 * "That link has expired", then 2 m 19 s to sign in by password) showed up
 * only in a replay. One event per sentence shown, with a fixed slug for it;
 * the sentence rides in the address, so its text is never sent.
 */

let harness: Awaited<ReturnType<typeof serveHarness>>;

test.beforeAll(async () => {
  harness = await serveHarness("tests/fixtures/auth-error-page-harness.tsx");
});

test.afterAll(async () => {
  await harness?.close();
});

const shown = async (page: import("@playwright/test").Page) =>
  (await capturedEvents(page)).filter(
    (entry) => entry.event === "auth_error_shown",
  );

const EXPIRED = toAuthError(
  new Error("Email link is invalid or has expired"),
).message;

test("an expired confirmation link is recorded once, as link_expired", async ({
  page,
}) => {
  const errors: string[] = [];
  await openHarness(page, harness.origin, errors, errorHref(EXPIRED));

  await expect(page.getByText(EXPIRED)).toBeVisible();
  await expect
    .poll(() => shown(page))
    .toEqual([
      { event: "auth_error_shown", properties: { reason: "link_expired" } },
    ]);
  expect(errors).toEqual([]);
});

test("a hand-typed sentence is recorded as other, never its text", async ({
  page,
}) => {
  const typed = "my-email@example.com secret";
  await openHarness(page, harness.origin, [], errorHref(typed));

  await expect(page.getByText(typed)).toBeVisible();
  await expect
    .poll(() => shown(page))
    .toEqual([{ event: "auth_error_shown", properties: { reason: "other" } }]);
});

test("a bare /error is recorded as none", async ({ page }) => {
  await openHarness(page, harness.origin, [], "/error");

  await expect(page.getByText("An unspecified error occurred")).toBeVisible();
  await expect
    .poll(() => shown(page))
    .toEqual([{ event: "auth_error_shown", properties: { reason: "none" } }]);
});

test("every sentence a writer of /error sends has a slug of its own", () => {
  const cases: [string, string][] = [
    [EXPIRED, "link_expired"],
    [toAuthError(new Error("Token has expired")).message, "link_expired"],
    [MISSING_TOKEN_ERROR, "link_missing_token"],
    [
      toAuthError(new Error("For security purposes, wait")).message,
      "rate_limited",
    ],
    [toAuthError(new Error("fetch failed")).message, "network"],
    [toAuthError(new Error("something unforeseen")).message, "auth_failed"],
    [MISSING_AUTHORIZATION_ERROR, "oauth_missing_authorization"],
    [UNKNOWN_CLIENT_ERROR, "oauth_unknown_client"],
    [EXPIRED_AUTHORIZATION_ERROR, "oauth_link_expired"],
    [OAUTH_UNAVAILABLE_ERROR, "oauth_unavailable"],
    [UNREADABLE_AUTHORIZATION_ERROR, "oauth_unreadable"],
    [`  ${EXPIRED}  `, "link_expired"],
    ["", "none"],
    ["That link has expired", "other"],
  ];
  for (const [message, reason] of cases) {
    expect(authErrorPageReason(message), message).toBe(reason);
  }
  expect(authErrorPageReason(null)).toBe("none");
});
