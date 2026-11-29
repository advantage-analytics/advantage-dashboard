// What the auto-release workflow does next, as a pure rule a spec can drive.
// `auto-release.mjs` reads the facts from GitHub and carries the answer out.

/** The label that stops a release: on the release PR, or on any PR in it. */
export const HOLD_LABEL = "hold";

/**
 * Paths a person confirms before they reach production, whatever the tests
 * say: money, the database, and code that runs from what is deployed rather
 * than from git (Edge Functions).
 */
export const CONFIRM_PATHS = [
  /^supabase\/migrations\//,
  /^supabase\/functions\//,
  /^src\/app\/api\/(billing|credits|create-checkout-session|webhooks\/stripe)\//,
  /^src\/lib\/(services\/)?billing\//,
  /^src\/lib\/stripe\//,
  /^src\/components\/dashboard\/billing\//,
];

/** Why this range waits for a person, as sentences; empty when it does not. */
export function holdReasons({ files, heldPrs }) {
  const reasons = heldPrs.map(
    (n) => `#${n} carries the \`${HOLD_LABEL}\` label.`,
  );
  const confirm = files.filter((f) => CONFIRM_PATHS.some((p) => p.test(f)));
  if (confirm.length > 0) {
    const shown = confirm.slice(0, 5).map((f) => `\`${f}\``);
    const more = confirm.length - shown.length;
    reasons.push(
      `It changes ${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}: billing, the database or an Edge Function.`,
    );
  }
  return reasons;
}

/**
 * `{ action, why }`, where action is:
 *   skip     nothing to do now
 *   hold     open the release PR if there is none, and label it
 *   release  open it if there is none, and merge it at exactly `tip`
 *
 * `cleared` is that this run was started by a person taking the hold label off
 * the release PR: they confirm the tip as it stands. A later push is another
 * run, which holds again.
 */
export function decide({ enabled, ahead, verify, cleared, released, reasons }) {
  if (!enabled) return { action: "skip", why: "auto-release is off" };
  if (released || ahead === 0)
    return { action: "skip", why: "main already has this code" };
  if (verify !== "success")
    return {
      action: "skip",
      why: `verify is ${verify ?? "missing"} on the tip`,
    };
  if (reasons.length > 0 && !cleared)
    return { action: "hold", why: reasons.join(" ") };
  return { action: "release", why: "verify passed on the tip" };
}
