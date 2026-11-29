#!/usr/bin/env node
// Carries splitstep-integration to main once it is green. Run by
// .github/workflows/auto-release.yml; the rule is decide.mjs.
//
//   GITHUB_REPOSITORY=owner/name AUTO_RELEASE_ENABLED=true \
//     node scripts/release/auto-release.mjs --dry-run   # says what it would do
//
// Everything is read from GitHub at the tip of splitstep-integration, never
// from the event that started the run, so a late or repeated run is harmless:
// the merge is pinned to the commit whose `verify` was read.

import { execFileSync } from "node:child_process";

import { HOLD_LABEL, decide, holdReasons } from "./decide.mjs";

const REPO = process.env.GITHUB_REPOSITORY;
const HEAD = "splitstep-integration";
const BASE = "main";
/** The app whose checks count: GitHub Actions, as in the rulesets. */
const ACTIONS_APP = 15368;

const gh = (...args) =>
  execFileSync("gh", args, { encoding: "utf8", maxBuffer: 64 << 20 }).trim();
const api = (path) => JSON.parse(gh("api", `repos/${REPO}/${path}`));

const tip = api(`commits/${HEAD}`);
const main = api(`commits/${BASE}`);
const compare = api(`compare/${BASE}...${HEAD}`);

// `compare` lists 300 files and 250 commits at most. A range past either is
// not one to release unseen.
const truncated =
  compare.files.length >= 300 || compare.total_commits > compare.commits.length;

const verify = api(
  `commits/${tip.sha}/check-runs?check_name=verify&per_page=100`,
)
  .check_runs.filter((run) => run.app.id === ACTIONS_APP)
  .sort((a, b) => b.id - a.id)[0];

const merged = compare.commits.flatMap((commit) => {
  const pr = /^Merge pull request #(\d+) /.exec(commit.commit.message);
  return pr ? [Number(pr[1])] : [];
});
const prs = merged.map((n) => api(`pulls/${n}`));
const heldPrs = prs
  .filter((pr) => pr.labels.some((label) => label.name === HOLD_LABEL))
  .map((pr) => pr.number);

const reasons = holdReasons({
  files: compare.files.map((file) => file.filename),
  heldPrs,
});
if (truncated) reasons.push("It is too large for GitHub to list in full.");

const { action, why } = decide({
  enabled: process.env.AUTO_RELEASE_ENABLED === "true",
  ahead: compare.ahead_by,
  released: tip.commit.tree.sha === main.commit.tree.sha,
  verify: verify?.conclusion ?? verify?.status ?? null,
  cleared: process.env.HOLD_CLEARED === tip.sha,
  reasons,
});
console.log(`${action}: ${why} (${tip.sha.slice(0, 9)})`);
if (action === "skip" || process.argv.includes("--dry-run")) process.exit(0);

const body = [
  `Promotes \`${HEAD}\` to production.`,
  "",
  ...prs.map((pr) => `- ${pr.title} (#${pr.number})`),
  "",
  `Opened by \`.github/workflows/auto-release.yml\`. It merges by itself once \`verify\` passes, unless it carries \`${HOLD_LABEL}\`. Taking that label off releases the commit it is on.`,
].join("\n");

const open = JSON.parse(
  gh(
    "pr",
    "list",
    "--repo",
    REPO,
    "--state",
    "open",
    "--base",
    BASE,
    "--head",
    HEAD,
    "--json",
    "number,labels",
  ),
)[0];
const number = open
  ? String(open.number)
  : gh(
      "pr",
      "create",
      "--repo",
      REPO,
      "--base",
      BASE,
      "--head",
      HEAD,
      "--title",
      "Production updates",
      "--body",
      body,
    )
      .split("/")
      .pop();

if (action === "hold") {
  const held = open?.labels.some((label) => label.name === HOLD_LABEL);
  if (!held) {
    gh("pr", "edit", number, "--repo", REPO, "--add-label", HOLD_LABEL);
    gh(
      "pr",
      "comment",
      number,
      "--repo",
      REPO,
      "--body",
      `Held for a person. ${why}\n\nTake the \`${HOLD_LABEL}\` label off to release.`,
    );
  }
  process.exit(0);
}

// A label somebody put on the release PR by hand, with nothing in it to hold.
const manual = open?.labels.some((label) => label.name === HOLD_LABEL);
if (manual) {
  console.log(`#${number} carries ${HOLD_LABEL}: not merged`);
  process.exit(0);
}
const draft = JSON.parse(
  gh("pr", "view", number, "--repo", REPO, "--json", "isDraft"),
).isDraft;
if (draft) {
  console.log(`#${number} is a draft: not merged`);
  process.exit(0);
}
gh(
  "pr",
  "merge",
  number,
  "--repo",
  REPO,
  "--merge",
  "--match-head-commit",
  tip.sha,
);
console.log(`merged #${number} at ${tip.sha.slice(0, 9)}`);
