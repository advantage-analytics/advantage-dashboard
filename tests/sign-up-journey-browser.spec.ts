import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";
import type { SignUpCall } from "./fixtures/sign-up-journey-supabase-mock";

/**
 * The sign-up journey in a real browser: a visitor fills the real
 * `SignUpForm`, submits it, and lands on the "check your email" page.
 *
 * The form's rules are covered without a browser
 * (`auth-attempt-analytics.spec.ts`) and the signed-in card with one
 * (`signed-in-auth.spec.ts`); nothing typed into the fields and pressed
 * Create Account. This does, over `fixtures/sign-up-journey-harness.tsx`
 * with the Supabase client replaced by a recording stand-in, so it runs in
 * CI with no keys, no database and no account made anywhere.
 *
 * The address and password are synthetic: `example.edu` is reserved, and
 * the password is made up for this file.
 */

const EMAIL = "riley.journey@example.edu";
const PASSWORD = "Journey-2026!";

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/sign-up-journey-harness.tsx",
    {
      alias: {
        "@/lib/supabase/client$": resolve(
          "tests/fixtures/sign-up-journey-supabase-mock.ts",
        ),
        "next/link$": resolve("tests/fixtures/next-link-browser-mock.tsx"),
      },
    },
  ));
});
test.afterAll(async () => {
  await close?.();
});

async function open(page: Page, query = "") {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/sign-up${query}`);
  await expect
    .poll(() => page.locator("html").getAttribute("data-hydrated"))
    .toBe("true");
  await expect(
    page.getByRole("heading", { name: "Create your account." }),
  ).toBeVisible();
  return errors;
}

async function fill(
  page: Page,
  { confirm = PASSWORD, agree = true }: { confirm?: string; agree?: boolean },
) {
  await page.getByLabel("Email", { exact: true }).fill(EMAIL);
  await page.getByLabel("Password", { exact: true }).fill(PASSWORD);
  await page.getByLabel("Confirm password", { exact: true }).fill(confirm);
  if (agree) {
    // The box itself is visually hidden; its 16px label is what is drawn.
    await page.locator('label[for="consent"]').click();
    await expect(
      page.getByRole("checkbox", {
        name: "Agree to the Terms and Privacy Policy",
      }),
    ).toBeChecked();
  }
}

const submit = (page: Page) =>
  page.getByRole("button", { name: "Create Account" }).click();

const signUps = (page: Page): Promise<SignUpCall[]> =>
  page.evaluate(() => window.__signUps ?? []);

test("a visitor signs up and lands on the check-your-email page", async ({
  page,
}) => {
  const errors = await open(page);
  await fill(page, {});
  await submit(page);

  await expect
    .poll(() => new URL(page.url()).pathname)
    .toBe("/sign-up-success");
  expect(new URL(page.url()).search).toBe("");

  // One account asked for, with what was typed, the versions the consent
  // sentence linked to, and a confirmation link that comes back here.
  expect(await signUps(page)).toEqual([
    {
      email: EMAIL,
      password: PASSWORD,
      options: {
        emailRedirectTo: `${origin}/confirm?next=${encodeURIComponent("/dashboard")}`,
        data: {
          legal_terms_version: LEGAL_VERSIONS.terms,
          legal_privacy_version: LEGAL_VERSIONS.privacy,
        },
      },
    },
  ]);
  expect(errors).toEqual([]);
});

test("signing up from a join link carries the invitation through the confirmation mail", async ({
  page,
}) => {
  const next = "/join/abc123";
  await open(page, `?next=${encodeURIComponent(next)}`);
  await expect(page.getByRole("link", { name: "Sign in" })).toHaveAttribute(
    "href",
    `/login?next=${encodeURIComponent(next)}`,
  );
  await fill(page, {});
  await submit(page);

  await expect
    .poll(() => new URL(page.url()).pathname)
    .toBe("/sign-up-success");
  expect(new URL(page.url()).searchParams.get("next")).toBe(next);
  const [call] = await signUps(page);
  expect(call.options?.emailRedirectTo).toBe(
    `${origin}/confirm?next=${encodeURIComponent(next)}`,
  );
});

test("an off-site next never reaches the confirmation link", async ({
  page,
}) => {
  await open(page, `?next=${encodeURIComponent("https://evil.example/x")}`);
  await fill(page, {});
  await submit(page);

  await expect
    .poll(() => new URL(page.url()).pathname)
    .toBe("/sign-up-success");
  const [call] = await signUps(page);
  expect(call.options?.emailRedirectTo).toBe(
    `${origin}/confirm?next=${encodeURIComponent("/dashboard")}`,
  );
});

test("passwords that differ are refused on the form, and no account is asked for", async ({
  page,
}) => {
  await open(page);
  await fill(page, { confirm: "Journey-2027!" });
  await submit(page);

  await expect(page.getByText("Both passwords have to match.")).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/sign-up");
  expect(await signUps(page)).toEqual([]);
});

test("without the consent box ticked the form says so and sends nothing", async ({
  page,
}) => {
  await open(page);
  await fill(page, { agree: false });
  await submit(page);

  await expect(
    page.getByText("Agree to the Terms and Privacy Policy to continue."),
  ).toBeVisible();
  expect(await signUps(page)).toEqual([]);
});

test("an address that already has an account stays on the form with the sentence", async ({
  page,
}) => {
  await open(page, "?answer=taken");
  await fill(page, {});
  await submit(page);

  await expect(
    page.getByText("That email already has an account. Sign in instead."),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/sign-up");
  // What was typed is still there, and the button is live for another try.
  await expect(page.getByLabel("Email", { exact: true })).toHaveValue(EMAIL);
  await expect(
    page.getByRole("button", { name: "Create Account" }),
  ).toBeEnabled();
  expect(await signUps(page)).toHaveLength(1);
});

test("a request that never arrives says to check the connection", async ({
  page,
}) => {
  await open(page, "?answer=offline");
  await fill(page, {});
  await submit(page);

  await expect(
    page.getByText(
      "Couldn't reach the server. Check your connection and try again.",
    ),
  ).toBeVisible();
  expect(new URL(page.url()).pathname).toBe("/sign-up");
});
