#!/usr/bin/env node
// Keeps one release PR (splitstep-integration → main) open and current. Run by
// .github/workflows/release-pr.yml. It opens it as a draft and rewrites its
// own block of the description; it never merges, marks ready or labels.
//
//   GITHUB_REPOSITORY=owner/name \
//     node scripts/release/update-release-pr.mjs --dry-run

import { execFileSync } from "node:child_process";

import { releaseBlock, withBlock } from "./body.mjs";

const REPO = process.env.GITHUB_REPOSITORY;
const OWNER = REPO.split("/")[0];
const HEAD = "splitstep-integration";
const BASE = "main";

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

const tip = api(`commits/${HEAD}`);
const main = api(`commits/${BASE}`);
if (tip.commit.tree.sha === main.commit.tree.sha) {
  console.log("main already has this code");
  process.exit(0);
}

// Only the push run of CI on this commit: a PR whose head is the same commit,
// a fork's included, puts a `verify` on it too.
const run = api(
  `actions/workflows/ci.yml/runs?head_sha=${tip.sha}&event=push&branch=${HEAD}&per_page=100`,
).workflow_runs.sort((a, b) => b.id - a.id)[0];
if (run?.conclusion !== "success") {
  console.log(`verify is ${run?.conclusion ?? run?.status ?? "missing"}`);
  if (!process.argv.includes("--dry-run")) process.exit(0);
}

const compare = api(`compare/${main.sha}...${tip.sha}`);
const notes = [];
// `compare` lists 300 files and 250 commits at most.
if (
  compare.files.length >= 300 ||
  compare.total_commits > compare.commits.length
)
  notes.push("too large for GitHub to list in full: this list is short");
if (compare.merge_base_commit.commit.tree.sha !== main.commit.tree.sha)
  notes.push("`main` has changes of its own, so this combination is untested");

// Every PR a commit came from, however it was merged.
const prs = new Map();
for (const commit of compare.commits)
  for (const pr of api(`commits/${commit.sha}/pulls`))
    if (pr.merged_at && pr.base.ref !== BASE) prs.set(pr.number, pr);

const block = releaseBlock({
  prs: [...prs.values()].sort((a, b) => a.number - b.number),
  files: compare.files.flatMap((file) =>
    file.previous_filename
      ? [file.filename, file.previous_filename]
      : [file.filename],
  ),
  tip: tip.sha,
  notes,
});

// Our own open release PR. A fork's branch may carry the same name.
const open = api(`pulls?state=open&base=${BASE}&head=${OWNER}:${HEAD}`).find(
  (pr) => pr.head.repo?.full_name === REPO && pr.head.ref === HEAD,
);
if (process.argv.includes("--dry-run")) {
  console.log(open ? `would update #${open.number}` : "would open a draft");
  console.log(block);
  process.exit(0);
}
if (open) {
  const body = withBlock(open.body, block);
  if (body !== open.body) send("PATCH", `pulls/${open.number}`, { body });
  console.log(`#${open.number} is current at ${tip.sha.slice(0, 9)}`);
} else {
  const pr = send("POST", "pulls", {
    base: BASE,
    head: HEAD,
    title: "Production updates",
    body: block,
    draft: true,
  });
  console.log(`opened #${pr.number} at ${tip.sha.slice(0, 9)}`);
}
