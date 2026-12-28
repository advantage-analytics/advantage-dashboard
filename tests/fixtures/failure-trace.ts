/**
 * When a failed test leaves a Playwright trace behind.
 *
 * A trace records everything the page did: DOM snapshots, request headers,
 * cookies and the test's own output. CI uploads those files, and this repo is
 * public, so anyone signed in to GitHub can download them. That is safe only
 * because CI's `Test` step holds no keys: everything a trace can record there
 * is already in the repo. So traces are recorded in CI alone, and not when a
 * real key or sign-in is in the environment.
 *
 * To trace a local run, pass `--trace retain-on-failure`. The file stays on
 * your machine.
 */

/** Upper case only: npm fills the environment with `npm_config_*` names. */
const CREDENTIAL_NAME =
  /(^|_)(KEY|SECRET|TOKEN|PASSWORD|CREDENTIALS|DATABASE_URL|SUPABASE_URL)(_|$)/;

/** Names, never values: this list may be printed. */
export function credentialNames(
  env: Record<string, string | undefined>,
): string[] {
  return Object.keys(env)
    .filter((name) => CREDENTIAL_NAME.test(name) && env[name])
    .sort();
}

export function failureTrace(
  env: Record<string, string | undefined>,
): "retain-on-failure" | "off" {
  return env.CI && credentialNames(env).length === 0
    ? "retain-on-failure"
    : "off";
}
