#!/usr/bin/env node
// Carries splitstep-integration to main once it is green. Run by
// .github/workflows/auto-release.yml; the rule is decide.mjs.
//
//   GITHUB_REPOSITORY=owner/name AUTO_RELEASE_ENABLED=true \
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
const DRY_RUN = process.argv.includes("--dry-run");

const gh = (args, input) =>
  execFileSync("gh", args, {
    encoding: "utf8",
    maxBuffer: 64 << 20,
    ...(input === undefined ? {} : { input: JSON.stringify(input) }),
  }).trim();
const api = (path) => JSON.parse(gh(["api", `repos/${REPO}/${path}`]));
const send = (method, path, body) =>
  JSON.parse(
    gh(["api", "-X", method, `repos/${REPO}/${path}`, "--input", "-"], body),
  );
const isHeld = (pr) => pr.labels.some((label) => label.name === HOLD_LABEL);

// ── what there is to release ───────────────────────────────────────────────
const tip = api(`commits/${HEAD}`);
const main = api(`commits/${BASE}`);
const say = ({ action, why }) =>
  console.log(`${action}: ${why} (${tip.sha.slice(0, 9)})`);
// By SHA, not by name: a push between two reads must not change the list.
const compare = api(`compare/${main.sha}...${tip.sha}`);

// The push run of CI on this commit and nothing else: any PR whose head is
// this commit, a fork's included, puts a `verify` on it too.
const run = api(
  `actions/workflows/ci.yml/runs?head_sha=${tip.sha}&event=push&branch=${HEAD}&per_page=100`,
).workflow_runs.sort((a, b) => b.id - a.id)[0];

const facts = {
  enabled: process.env.AUTO_RELEASE_ENABLED === "true",
  ahead: compare.ahead_by,
  released: tip.commit.tree.sha === main.commit.tree.sha,
  verify: run ? (run.conclusion ?? run.status) : null,
};

// Before the lookups: one request per commit is a lot to spend on a skip.
const early = decide({ ...facts, cleared: false, byHand: false, reasons: [] });
if (early.action === "skip") {
  say(early);
  process.exit(0);
}

// ── why a person might be asked ────────────────────────────────────────────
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

// Every PR a commit came from, however it was merged, and not only into HEAD:
// a held PR may arrive inside another one.
const prs = new Map();
for (const commit of compare.commits) {
  try {
    for (const pr of api(`commits/${commit.sha}/pulls`))
      if (pr.merged_at && pr.base.ref !== BASE) prs.set(pr.number, pr);
  } catch {
    unknown.push(`The PR behind ${commit.sha.slice(0, 9)} could not be read.`);
  }
}
const heldPrs = [...prs.values()].filter(isHeld).map((pr) => pr.number);
const { reasons, byHand } = holdReasons({
  files: compare.files.flatMap((file) =>
    file.previous_filename
      ? [file.filename, file.previous_filename]
      : [file.filename],
  ),
  heldPrs,
  unknown,
});

// Our own open release PR. A fork's branch may carry the same name.
let pr =
  api(`pulls?state=open&base=${BASE}&head=${OWNER}:${HEAD}`).find(
    (open) => open.head.repo?.full_name === REPO && open.head.ref === HEAD,
  ) ?? null;

/** Whether these reasons, for this very tip, were already put to a person. */
const marker = holdMarker(tip.sha, reasons);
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
      (comment) => comment.user.login === BOT && comment.body.includes(marker),
    );

const decision = decide({
  ...facts,
  cleared: process.env.HOLD_CLEARED === tip.sha && asked,
  byHand,
  reasons,
});
say(decision);
if (decision.action === "skip" || DRY_RUN) process.exit(0);

// ── carrying it out ────────────────────────────────────────────────────────
if (pr === null)
  pr = send("POST", "pulls", {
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
const { number } = pr;

if (decision.action === "hold") {
  const next = byHand
    ? "Merge this PR by hand, with a merge commit, to release."
    : `Take the \`${HOLD_LABEL}\` label off to release this commit.`;
  if (!asked)
    send("POST", `issues/${number}/comments`, {
      body: `Held for a person at ${tip.sha.slice(0, 9)}. ${decision.why}\n\n${next}\n${marker}`,
    });
  // Creates the label when the repository has none.
  if (!isHeld(pr))
    send("POST", `issues/${number}/labels`, { labels: [HOLD_LABEL] });
  process.exit(0);
}

// GitHub works out whether a new PR merges a moment after it is opened.
for (let i = 0; i < 10 && api(`pulls/${number}`).mergeable === null; i++)
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 3000);

// Read again, last: a label, a draft or a push since is a person's answer. By
// number, which is known to be ours: a list may not have a new PR yet.
const newlyHeld = [...prs.keys()]
  .filter((n) => !heldPrs.includes(n))
  .some((n) => isHeld(api(`pulls/${n}`)));
pr = api(`pulls/${number}`);
if (
  pr.state !== "open" ||
  pr.draft ||
  isHeld(pr) ||
  newlyHeld ||
  pr.head.sha !== tip.sha
) {
  console.log("the release is held, a draft or has moved: not merged");
  process.exit(0);
}
send("PUT", `pulls/${number}/merge`, { merge_method: "merge", sha: tip.sha });
console.log(`merged #${number} at ${tip.sha.slice(0, 9)}`);
