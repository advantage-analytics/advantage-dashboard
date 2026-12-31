import { readFileSync, readdirSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { credentialNames, failureTrace } from "./fixtures/failure-trace";

/**
 * A failure trace is downloadable by anyone, because the repo is public. These
 * hold the two halves of why that is safe: no trace is recorded where a key is
 * set, and the workflow that uploads traces never holds one.
 */

const WORKFLOWS = path.resolve(__dirname, "../.github/workflows");
const read = (file: string) => readFileSync(path.join(WORKFLOWS, file), "utf8");
/** The workflow without its comments, which talk about secrets freely. */
const code = (file: string) =>
  read(file)
    .split("\n")
    .filter((line) => !line.trim().startsWith("#"))
    .join("\n");

test("a failure is traced in CI, and not on a developer's machine", () => {
  expect(failureTrace({ CI: "true" })).toBe("retain-on-failure");
  expect(failureTrace({})).toBe("off");
});

for (const name of [
  "SUPABASE_SERVICE_ROLE_KEY",
  "NEXT_PUBLIC_SUPABASE_URL",
  "STRIPE_TEST_MODE_SECRET_KEY",
  "EYES_ON_PASSWORD",
  "OPENAI_API_KEY",
  "GITHUB_TOKEN",
]) {
  test(`no trace is recorded while ${name} is set`, () => {
    expect(failureTrace({ CI: "true", [name]: "value" })).toBe("off");
    // An unset secret reaches a step as an empty string.
    expect(failureTrace({ CI: "true", [name]: "" })).toBe("retain-on-failure");
  });
}

test("the CI run itself records traces", () => {
  test.skip(
    !process.env.GITHUB_ACTIONS || process.env.GITHUB_WORKFLOW !== "CI",
    "only the CI workflow uploads traces",
  );
  // Without this, a new variable on the runner could turn traces off unseen.
  expect(credentialNames(process.env)).toEqual([]);
  expect(failureTrace(process.env)).toBe("retain-on-failure");
});

test("the workflow that uploads traces holds no secrets", () => {
  const ci = code("ci.yml");
  expect(ci).toContain("test-results/**/trace.zip");
  expect(ci).not.toMatch(/secrets\s*[.[]|secrets:\s*inherit|github\.token/);
});

test("traces are the only test output uploaded, and are kept three days", () => {
  const ci = code("ci.yml");
  const upload = ci.slice(ci.indexOf("actions/upload-artifact"));
  expect(ci.match(/actions\/upload-artifact/g)).toHaveLength(1);
  expect(upload).toMatch(/^\s+path: test-results\/\*\*\/trace\.zip$/m);
  expect(upload).toMatch(/^\s+retention-days: 3$/m);
});

test("no workflow that holds a secret uploads test output", () => {
  for (const file of readdirSync(WORKFLOWS).filter((f) => /\.ya?ml$/.test(f))) {
    if (!/secrets\s*[.[]/.test(code(file))) continue;
    expect(code(file), file).not.toContain("test-results");
    expect(code(file), file).not.toContain("playwright-report");
  }
});

test("the Stripe run, which holds real test keys, keeps traces off", () => {
  expect(code("stripe-test-mode.yml")).toMatch(/playwright test .*--trace off/);
});
