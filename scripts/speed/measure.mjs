#!/usr/bin/env node
// Measures how fast the changed pages are, for /pr-check Stage 3c.
//
//   node scripts/speed/measure.mjs --dir <checkout> --state <storage-state.json> \
//     --out head.json "/dashboard/team/roster/<id>?tab=visualizations::All serves*::Filters::T"
//   node scripts/speed/measure.mjs --compare head.json base.json
//
// Serves the PRODUCTION build already in <checkout>/.next (`npm run build`
// first; `next dev` numbers mean nothing here) on a free port, opens each path
// signed in, and records per page: time to first byte, time until the page
// settles, the document's bytes, and the requests the SERVER sent to Supabase
// (count-fetches.mjs). Then each click in order: how long until the page is
// quiet, whether it made the server render the same page again, and its own
// database requests. Loads run three times and the median is kept; a first
// throwaway load warms the server.
//
// Paths are eyes-on paths (scripts/eyes-on/path-spec.mjs): a `team:` prefix or
// anything under /dashboard/team runs in EYES_ON_TEAM_WORKSPACE, and `::`
// separates clicks. A click names a button, tab, link or radio exactly, or by
// its first words when it ends with `*`; `Escape` presses the key. Clicks may
// only open, switch or filter, never act on data: the account and its data
// are real, and the same names capture.mjs refuses are refused here.
//
// --state is the storage-state.json a capture.mjs run writes, so there is one
// sign-in and this script never sees a password. It is a credential: delete it
// after.
//
// Exit codes: 0 pass or warn, 1 fail (or could not run), 2 no storage state
// or setup missing ("BLOCKED-ENV:").

import { spawn } from "node:child_process";
import {
  existsSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

import { loadEnvLocal } from "../lib/env.ts";
import { BLOCKED, launchChromium, serverEnv } from "../eyes-on/environment.mjs";
import { ACTS_ON_DATA, parsePathSpec } from "../eyes-on/path-spec.mjs";
import { compareRuns, median, verdictOf } from "./compare.mjs";

const HERE = dirname(fileURLToPath(import.meta.url));
const ROOT = resolve(HERE, "..", "..");
const RUNS = 3;
const TIMEOUT = 45_000;
/** How long a click looks for its control. */
const CLICK_TIMEOUT = 10_000;
/** How long nothing may be in flight before a page counts as settled. */
const QUIET_MS = 500;

function stopWith(message, code = 1) {
  console.error(`measure: ${message}`);
  process.exit(code);
}

// ── args ───────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
if (argv[0] === "--compare") {
  const [head, base] = argv
    .slice(1, 3)
    .map((f) => JSON.parse(readFileSync(f, "utf8")));
  if (!head) stopWith("--compare takes <head.json> [base.json]");
  const findings = compareRuns(head, base ?? null);
  for (const f of findings)
    console.log(`${f.level}  ${f.path} · ${f.step}: ${f.message}`);
  const verdict = verdictOf(findings);
  console.log(`SPEED: ${verdict}`);
  process.exit(verdict === "fail" ? 1 : 0);
}

let dir = ROOT;
let state = "";
let out = "";
const specs = [];
for (let i = 0; i < argv.length; i++) {
  if (argv[i] === "--dir") dir = resolve(argv[++i] ?? "");
  else if (argv[i] === "--state") state = argv[++i] ?? "";
  else if (argv[i] === "--out") out = argv[++i] ?? "";
  else specs.push(argv[i]);
}
if (!out) stopWith("--out <file.json> is required");
if (specs.length === 0) stopWith("give at least one path");
if (!existsSync(state))
  stopWith("--state <storage-state.json> is required (run capture.mjs)", 2);
if (!existsSync(join(dir, ".next", "BUILD_ID")))
  stopWith(`no production build in ${dir} — run npm run build there`);
const parsed = specs.map((spec) => {
  const p = parsePathSpec(spec);
  if (!p) stopWith(`not a path: ${spec}`);
  if (p.labeller) stopWith("labeller paths are not measured");
  if (p.guest) stopWith("signed-out paths are not measured");
  const refused = p.clicks.find((c) => ACTS_ON_DATA.test(c));
  if (refused)
    stopWith(`refusing to press "${refused}": clicks may only open or switch`);
  return p;
});

loadEnvLocal(ROOT);
// Without it the counter counts nothing, and nothing compares equal to nothing.
const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL?.trim();
if (!supabaseUrl) stopWith(`${BLOCKED} NEXT_PUBLIC_SUPABASE_URL unset`, 2);
const dbHost = new URL(supabaseUrl).host;

// ── server ─────────────────────────────────────────────────────────────────
function freePort() {
  return new Promise((done, fail) => {
    const srv = createServer();
    srv.on("error", fail);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => done(port));
    });
  });
}

const port = await freePort();
const base = `http://localhost:${port}`;
const fetchLog = join(tmpdir(), `speed-fetches-${process.pid}.log`);
writeFileSync(fetchLog, "");
/** Requests the page under way sent to Supabase from the browser. */
let browserDb = 0;
/** Every request to Supabase so far, the server's and the browser's. */
const dbCount = () => statSync(fetchLog).size + browserDb;

// `next start` directly, not through npx: one process, so stopping it stops
// the server and never somebody else's.
const server = spawn(
  process.execPath,
  [
    join(dir, "node_modules", "next", "dist", "bin", "next"),
    "start",
    "-p",
    String(port),
  ],
  {
    cwd: dir,
    stdio: "ignore",
    env: {
      ...serverEnv(process.env),
      SPEED_FETCH_LOG: fetchLog,
      SPEED_FETCH_HOST: supabaseUrl,
      NODE_OPTIONS: [
        process.env.NODE_OPTIONS,
        `--import=${pathToFileURL(join(HERE, "count-fetches.mjs")).href}`,
      ]
        .filter(Boolean)
        .join(" "),
    },
  },
);
const stopServer = () => {
  server.kill("SIGTERM");
  rmSync(fetchLog, { force: true });
};
process.on("exit", stopServer);
for (const sig of ["SIGINT", "SIGTERM"]) process.on(sig, () => process.exit(1));

const deadline = Date.now() + 60_000;
for (;;) {
  if (server.exitCode !== null) stopWith("next start exited before it was up");
  if (Date.now() > deadline) stopWith("next start did not answer in 60s");
  if (
    await fetch(`${base}/robots.txt`).then(
      () => true,
      () => false,
    )
  )
    break;
  await new Promise((done) => setTimeout(done, 200));
}

// ── measuring ──────────────────────────────────────────────────────────────
/** A soft navigation's own request, not a link prefetch. */
const isServerRender = (request, pathname) => {
  const url = new URL(request.url());
  const headers = request.headers();
  return (
    url.origin === base &&
    url.pathname === pathname &&
    headers["rsc"] === "1" &&
    headers["next-router-prefetch"] === undefined
  );
};

/** Requests in flight and when the last one ended, link prefetches left out:
 *  a page that is drawn is not waiting on them. */
function watch(page) {
  const inFlight = new Set();
  let lastEnd = Date.now();
  page.on("request", (request) => {
    const url = new URL(request.url());
    // A storage object (a photo, a crest) is a file, not a query.
    const db = url.host === dbHost && !url.pathname.startsWith("/storage/");
    if (db) browserDb++;
    const prefetch = request.headers()["next-router-prefetch"] !== undefined;
    if (db || (!prefetch && url.origin === base)) inFlight.add(request);
  });
  const done = (request) => {
    if (inFlight.delete(request)) lastEnd = Date.now();
  };
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return {
    /** When the page last did anything, once it has been quiet. */
    async quiet(from) {
      const end = Date.now() + TIMEOUT;
      let busyAt = from;
      for (;;) {
        const busy =
          inFlight.size > 0 ||
          (await page
            .evaluate(
              () =>
                document.querySelector(
                  'template[id^="B:"], [aria-busy="true"]',
                ) !== null,
            )
            .catch(() => true));
        if (busy) busyAt = Date.now();
        const quietFrom = Math.max(busyAt, lastEnd);
        if (!busy && Date.now() - quietFrom >= QUIET_MS) return quietFrom;
        if (Date.now() > end) throw new Error("never settled");
        await page.waitForTimeout(30);
      }
    },
  };
}

const escapeRegExp = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function controlNamed(page, click) {
  const name = click.endsWith("*")
    ? new RegExp(`^${escapeRegExp(click.slice(0, -1))}`)
    : click;
  const exact = !click.endsWith("*");
  return ["button", "tab", "link", "radio"]
    .map((role) => page.getByRole(role, { name, exact }))
    .reduce((all, one) => all.or(one))
    .filter({ visible: true })
    .first();
}

/** Prefetches and analytics settle after the page does; a click's count must
 *  not pay for the load before it. */
async function dbSettled(page) {
  let seen = dbCount();
  for (let calm = 0; calm < 3;) {
    await page.waitForTimeout(400);
    const now = dbCount();
    calm = now === seen ? calm + 1 : 0;
    seen = now;
  }
  return seen;
}

const browser = await launchChromium().catch((error) =>
  stopWith(error.message, error.message.startsWith(BLOCKED) ? 2 : 1),
);

async function open(spec) {
  const context = await browser.newContext({
    storageState: state,
    viewport: { width: 1440, height: 900 },
  });
  await context.addInitScript(() => {
    try {
      localStorage.setItem("adv:beta-welcome-seen", "1");
      localStorage.setItem("adv:free-match-welcome-seen", "1");
    } catch {
      /* private mode */
    }
  });
  const team = process.env.EYES_ON_TEAM_WORKSPACE?.trim();
  if (spec.team && team)
    await context.addCookies([
      { name: "advantage_workspace", value: team, url: base },
    ]);
  const page = await context.newPage();
  const activity = watch(page);
  const dbBefore = dbCount();
  const from = Date.now();
  const response = await page.goto(`${base}${spec.path}`, {
    waitUntil: "load",
    timeout: TIMEOUT,
  });
  const settledAt = await activity.quiet(from);
  const landed = new URL(page.url()).pathname;
  if (response.status() >= 400) throw new Error(`HTTP ${response.status()}`);
  if (landed !== new URL(`${base}${spec.path}`).pathname)
    throw new Error(`bounced to ${landed}`);
  const timing = await page.evaluate(() => {
    const [nav] = performance.getEntriesByType("navigation");
    return { ttfb: nav.responseStart, bytes: nav.decodedBodySize };
  });
  return {
    context,
    page,
    activity,
    load: {
      ttfbMs: timing.ttfb,
      settledMs: settledAt - from,
      bytes: timing.bytes,
      // Everything the visit cost the database, its link prefetches included.
      dbRequests: (await dbSettled(page)) - dbBefore,
    },
  };
}

const report = { measuredAt: new Date().toISOString(), dir, pages: [] };
for (const [i, spec] of parsed.entries()) {
  const entry = { path: specs[i].split("::")[0], load: null, clicks: [] };
  try {
    await (await open(spec)).context.close(); // warms the server
    const loads = [];
    for (let run = 0; run < RUNS; run++) {
      const visit = await open(spec);
      loads.push(visit.load);
      if (run < RUNS - 1) {
        await visit.context.close();
        continue;
      }
      const { page, activity } = visit;
      for (const click of spec.clicks) {
        const pathname = new URL(page.url()).pathname;
        const dbBefore = dbCount();
        let serverRenders = 0;
        const onRequest = (request) => {
          if (isServerRender(request, pathname)) serverRenders++;
        };
        page.on("request", onRequest);
        let from = 0;
        try {
          const control = click === "Escape" ? null : controlNamed(page, click);
          await control?.waitFor({ timeout: CLICK_TIMEOUT });
          from = Date.now();
          if (control) await control.click({ timeout: CLICK_TIMEOUT });
          else await page.keyboard.press("Escape");
        } catch {
          // The load stands; this click and the ones after it do not.
          page.off("request", onRequest);
          entry.clicks.push({ name: click, error: "no such control" });
          break;
        }
        await page.waitForTimeout(100); // let the click start its requests
        const at = await activity.quiet(from);
        const dbAfter = await dbSettled(page);
        page.off("request", onRequest);
        entry.clicks.push({
          name: click,
          ms: at - from,
          serverRenders,
          dbRequests: dbAfter - dbBefore,
        });
      }
      await visit.context.close();
    }
    entry.load = Object.fromEntries(
      Object.keys(loads[0]).map((key) => [
        key,
        median(loads.map((l) => l[key])),
      ]),
    );
  } catch (error) {
    entry.error = String(error?.message ?? error).split("\n")[0];
  }
  report.pages.push(entry);
  console.log(
    entry.error
      ? `!! ${entry.path} ${entry.error}`
      : `ok ${entry.path} ttfb=${Math.round(entry.load.ttfbMs)}ms settled=${Math.round(entry.load.settledMs)}ms bytes=${entry.load.bytes} db=${entry.load.dbRequests}${entry.clicks.map((c) => `\n   ${c.name}: ${c.error ?? `${c.ms}ms renders=${c.serverRenders} db=${c.dbRequests}`}`).join("")}`,
  );
}
await browser.close();
// A signed-in page always asks the database something.
if (report.pages.some((p) => p.load) && statSync(fetchLog).size === 0)
  stopWith("no server request to Supabase was counted — the counter is broken");
writeFileSync(out, JSON.stringify(report, null, 2));
console.log(out);
process.exit(report.pages.some((p) => p.error) ? 1 : 0);
