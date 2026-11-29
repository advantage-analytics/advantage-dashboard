#!/usr/bin/env node
// Carries splitstep-integration to main once it is green. Run by
// .github/workflows/auto-release.yml; the rule is decide.mjs.
//
//   GITHUB_REPOSITORY=owner/name AUTO_RELEASE_ENABLED=true \\
//     node scripts/release/auto-release.mjs --dry-run   # says what it would do
//
// Everything is read from GitHub at the tip of splitstep-integration, never
// from the event that started the run, so a late or repeated run is harmless:
// the merge is pinned to the commit whose `verify` was read. The repository is
// public: a PR or a check is trusted only when it is known to be ours.

import { execFileSync } from "node:child_process";

import { HOLD_LABEL, decide, holdMarker, holdReasons } from "./decide.mjs";

const REPO = process.env.GITHUB_REPOSITORY;
const OWNER = REPO.split("/")[0];
const HEAD = "splitstep-integration";
const BASE = "main";
const BOT = "github-actions[bot]";

const gh = (args, input) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 64 << 20,
    ...(input === undefined ? {} : { input: JSON.stringify(input) }),
  }).trim();
const api = (path) => JSON.parse(gh(["api", `repos/${REPO}/${path}`]));
const post = (path, body) =>
  JSON.parse(
    gh(["api", "-X", "POST", `repos/${REPO}/${path}`, "--input", "-"], body),
  );

const tip = api(`commits/${HEAD}`);
const main = api(`commits/${BASE}`);
// By SHA, not by name: a push between two reads must not change the list.
const compare = api(`compare/${main.sha}...${tip.sha}`);

// The push run of CI on this commit and nothing else: any PR whose head is
// this commit, a fork's included, puts a `verify` on it too.
const run = api(
  `actions/workflows/ci.yml/runs?head_sha=${tip.sha}&event=push&branch=${HEAD}&per_page=100`,
).workflow_runs.sort((a, b) => b.id - a.id)[0];

const unknown = [];
// `compare` lists 300 files and 250 commits at most.
if (
  compare.files.length >= 300 ||
  compare.total_commits > compare.commits.length
)
  unknown.push("It is too large for GitHub to list in full.");
if (compare.merge_base_commit.commit.tree.sha !== main.commit.tree.sha)
  unknown.push(
    "`main` has changes of its own, so this combination was never tested.",
  );

// Every PR a commit came from, however it was merged.
const prs = new Map();
for (const commit of compare.commits) {
  try {
    for (const pr of api(`commits/${commit.sha}/pulls`))
      if (pr.merged_at && pr.base.ref === HEAD) prs.set(pr.number, pr);
  } catch {
    unknown.push(`The PR behind ${commit.sha.slice(0, 9)} could not be read.`);
  }
}
const { reasons, byHand } = holdReasons({
  files: compare.files.flatMap((file) =>
    file.previous_filename
      ? [file.filename, file.previous_filename]
      : [file.filename],
  ),
  heldPrs: [...prs.values()]
    .filter((pr) => pr.labels.some((label) => label.name === HOLD_LABEL))
    .map((pr) => pr.number),
  unknown,
});

/** Our own open release PR. A fork's branch may carry the same name. */
const releasePr = () =>
  api(`pulls?state=open&base=${BASE}&head=${OWNER}:${HEAD}`).find(
    (pr) => pr.head.repo?.full_name === REPO && pr.head.ref === HEAD,
  ) ?? null;
const isHeld = (pr) => pr.labels.some((label) => label.name === HOLD_LABEL);

let pr = releasePr();
/** Whether the reasons for this very tip were already put to a person. */
const asked =
  pr !== null &&
  JSON.parse(
    gh([
      "api",
      "--paginate",
      "--slurp",
      `repos/${REPO}/issues/${pr.number}/comments?per_page=100`,
    ]),
  )
    .flat()
    .some(
      (comment) =>
        comment.user.login === BOT &&
        comment.body.includes(holdMarker(tip.sha)),
    );

const { action, why } = decide({
  enabled: process.env.AUTO_RELEASE_ENABLED === "true",
  ahead: compare.ahead_by,
  released: tip.commit.tree.sha === main.commit.tree.sha,
  verify: run ? (run.conclusion ?? run.status) : null,
  cleared: process.env.HOLD_CLEARED === tip.sha && asked,
  byHand,
  reasons,
});
console.log(`${action}: ${why} (${tip.sha.slice(0, 9)})`);
if (action === "skip" || process.argv.includes("--dry-run")) process.exit(0);

if (pr === null)
  pr = post("pulls", {
    base: BASE,
    head: HEAD,
    title: "Production updates",
    body: [
      `Promotes \`${HEAD}\` to production.`,
      "",
      ...[...prs.values()].map((p) => `- ${p.title} (#${p.number})`),
      "",
      `Opened by \`.github/workflows/auto-release.yml\`. It merges by itself once \`verify\` has passed on it, unless it is a draft or carries \`${HOLD_LABEL}\`. Taking that label off a green commit releases that commit.`,
    ].join("\n"),
  });

if (action === "hold") {
  if (!asked)
    post(`issues/${pr.number}/comments`, {
      body: `Held for a person at ${tip.sha.slice(0, 9)}. ${why}\n\n${byHand ? "Merge this PR by hand to release." : `Take the \`${HOLD_LABEL}\` label off to release this commit.`}\n${holdMarker(tip.sha)}`,
    });
  // Creates the label when the repository has none.
  if (!isHeld(pr)) post(`issues/${pr.number}/labels`, { labels: [HOLD_LABEL] });
  process.exit(0);
}

// Read again, last: a label, a draft or a push since is a person's answer.
pr = releasePr();
if (pr === null || pr.draft || isHeld(pr) || pr.head.sha !== tip.sha) {
  console.log("the release PR is held, a draft or has moved: not merged");
  process.exit(0);
}
// GitHub works out whether a new PR merges a moment after it is opened.
for (let i = 0; i < 10 && api(`pulls/${pr.number}`).mergeable === null; i++)
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);
gh([
  "api",
  "-X",
  "PUT",
  `repos/${REPO}/pulls/${pr.number}/merge`,
  "-f",
  "merge_method=merge",
  "-f",
  `sha=${tip.sha}`,
]);
console.log(`merged #${pr.number} at ${tip.sha.slice(0, 9)}`);
