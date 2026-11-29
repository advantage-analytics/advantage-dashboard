// What the auto-release workflow does next, as a pure rule a spec can drive.
// `auto-release.mjs` reads the facts from GitHub and carries the answer out.

import { createHash } from "node:crypto";

/** The label that stops a release: on the release PR, or on any PR in it. */
export const HOLD_LABEL = "hold";

/**
 * Paths a person confirms before they reach production, whatever the tests
 * say: money, the database, code that runs from what is deployed rather than
 * from git (Edge Functions), how the site is served, and this release itself.
 */
export const CONFIRM_PATHS = [
  /^supabase\/(migrations|functions)\//,
  /^src\/app\/api\/(billing|credits|create-checkout-session|cron|webhooks)\//,
  /^src\/app\/dashboard\/settings\/(plan|subscription)\//,
  /^src\/lib\/(services\/)?(billing|credits)\//,
  /^src\/lib\/stripe\//,
  /^src\/lib\/data\/credits-server\.ts$/,
  /^src\/components\/dashboard\/(billing|credits)\//,
  /^src\/proxy\.ts$/,
  /^(vercel\.json|next\.config\.ts)$/,
  /^scripts\/release\//,
];

/** GITHUB_TOKEN may not merge a change to a workflow file. */
const BY_HAND = /^\.github\/workflows\//;

const listed = (files) => {
  const shown = files.slice(0, 5).map((f) => `\`${f}\``);
  const more = files.length - shown.length;
  return `${shown.join(", ")}${more > 0 ? ` and ${more} more` : ""}`;
};

/**
 * Why this range waits for a person, as sentences; empty when it does not.
 * `byHand`: the bot cannot merge it at all, confirmed or not.
 *
 * @param {{ files: string[], heldPrs: number[], unknown?: string[] }} range
 */
export function holdReasons({ files, heldPrs, unknown = [] }) {
  const reasons = [...unknown];
  for (const n of heldPrs)
    reasons.push(`#${n} carries the \`${HOLD_LABEL}\` label.`);
  const confirm = files.filter((f) => CONFIRM_PATHS.some((p) => p.test(f)));
  if (confirm.length > 0)
    reasons.push(`It changes ${listed(confirm)}, which a person confirms.`);
  const workflows = files.filter((f) => BY_HAND.test(f));
  if (workflows.length > 0)
    reasons.push(
      `It changes ${listed(workflows)}, which GitHub does not let this workflow merge: merge it by hand.`,
    );
  return { reasons, byHand: workflows.length > 0 };
}

/**
 * `{ action, why }`, where action is:
 *   skip     nothing to do now
 *   hold     open the release PR if there is none, and label it
 *   release  open it if there is none, and merge it at exactly `tip`
 *
 * `cleared` is that a person took the hold label off the release PR at this
 * tip, after the reasons for THIS tip had been posted on it. A later push is
 * another run, which holds again.
 */
export function decide({
  enabled,
  ahead,
  released,
  verify,
  cleared,
  byHand,
  reasons,
}) {
  if (!enabled) return { action: "skip", why: "auto-release is off" };
  if (released || ahead === 0)
    return { action: "skip", why: "main already has this code" };
  if (verify !== "success")
    return {
      action: "skip",
      why: `verify is ${verify ?? "missing"} on the tip`,
    };
  if (reasons.length > 0 && (byHand || !cleared))
    return { action: "hold", why: reasons.join(" ") };
  return { action: "release", why: "verify passed on the tip" };
}

/**
 * The line a hold comment carries: the commit and the reasons it gave, so a
 * clear answers those and no others.
 *
 * @param {string} sha
 * @param {string[]} reasons
 */
export const holdMarker = (sha, reasons) => {
  const said = createHash("sha256")
    .update([...reasons].sort().join("\n"))
    .digest("hex")
    .slice(0, 16);
  return `<!-- auto-release hold ${sha} ${said} -->`;
};
