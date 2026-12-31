#!/usr/bin/env node
// Eyes-on capture harness for /pr-check Stage 3b.
//
// Signs in to a local dev server as the dedicated verifier account and
// screenshots each path it is given, writing PNGs plus a report.json that
// records the final URL, console errors and failed requests per page. The
// ui-verifier agent reads those files; this script makes no judgment.
//
//   node scripts/eyes-on/capture.mjs --out <dir> /dashboard /dashboard/matches …
//
// Screen sizes. A dashboard page is opened at 1440, 1024 and 768 wide. A page a
// phone user can read (Ask, sign-in, a share link: anything the "Built for the
// bigger screen" gate does not cover) is opened at 390 too. The gate itself is
// checked at 390 once per area the run touches. "--unchanged <path>" opens a
// page at 1440 only: use it for one the branch did not change, such as an index
// page needed for its links. "--viewports 768,1440" replaces the sizes. Each size
// is its own load, its own report entry (`width`) and, below 1440, its own file
// ("<page>@768.png"). viewports.mjs holds the rules.
//
// A page that scrolls sideways at any size fails the run (exit 4), as does a
// phone that gets past the gate. Both are listed under `failures` in the
// report, and every file is still written.
//
// A path may carry clicks: "/dashboard/team/roster::Invite::Join link" loads
// the page, then presses the button or tab named "Invite", then "Join link"
// (exact accessible names, in order), and screenshots what is on screen after
// the last one. This is how a dialog, popover or tab that no URL opens gets
// looked at. Name only controls that OPEN or SWITCH something — never one that
// sends, saves, deletes or confirms; the account is real and so is its data.
//
// Every address is also opened once more to screenshot it WHILE it loads, at
// the widest size only ("<page>.loading.png", `loadingScreenshot` in the
// report): the skeleton, to hold against the settled page. Null means none was
// on screen long enough.
//
// A path under /dashboard/team runs in the team workspace automatically; prefix
// any other path with "team:" to run it there too: "team:/dashboard/opponents".
//
// A path under /label signs in as the LABELLER account instead (EYES_ON_LABELLER_*
// below), in its own browser context and storage-state file; prefix any other
// path with "labeller:" to open it as that account too: "labeller:/dashboard".
// A "[sessionId]" segment in a labeller path is replaced with
// EYES_ON_LABELLER_SESSION_ID, so "labeller:/label/[sessionId]" opens the
// session scripts/eyes-on/seed-labeller-session.ts seeded. Paths without the
// prefix outside /label are untouched by any of this.
//
// "guest:/login" opens a path signed out, in a context with no session. Use it
// for the sign-in, sign-up and claim pages, which look different signed in.
//
// Environment (from the shell, as in a cloud session, or the checkout's
// .env.local via scripts/lib/env.ts — never pass the values on a command
// line, and never print them):
//   EYES_ON_EMAIL / EYES_ON_PASSWORD   the verifier account. Unset → exit 2.
//   EYES_ON_BASE_URL                   optional. Attach to a running loopback
//                                      dev server instead of starting one.
//   EYES_ON_TEAM_WORKSPACE             optional. A program id the account
//                                      belongs to; selected (by cookie) for
//                                      every /dashboard/team path, so team
//                                      routes do not bounce to personal Home.
//   EYES_ON_LABELLER_EMAIL /           the labeller account (an is_labeller
//   EYES_ON_LABELLER_PASSWORD          test user). Needed only when a labeller
//                                      path is asked for; unset then → exit 2.
//   EYES_ON_LABELLER_SESSION_ID        optional. Fills "[sessionId]" in
//                                      labeller paths.
//   EYES_ON_SHARE_TOKEN                optional. Fills "[token]" in /m/[token].
//
// Dev server: without EYES_ON_BASE_URL the script starts `next dev` on a free
// port and stops it on exit. Next 16 allows one dev server per checkout; if it
// reports an existing one, that server's URL is used instead. `.next/dev` is
// left alone either way — it may belong to the user's own server.
//
// Exit codes: 0 captured (other findings live in report.json, not the exit
// code), 4 captured but a page scrolls sideways or the phone gate failed,
// 2 setup missing (stderr has one "BLOCKED-ENV:" line naming it: a variable, the
// Supabase host, a browser), 3 sign-in failed, 1 anything else.

import { spawn } from "node:child_process";
import { createServer } from "node:net";
import { existsSync, mkdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { loadEnvLocal } from "../lib/env.ts";
import {
  BLOCKED,
  envNeeds,
  launchChromium,
  missingEnv,
  notConfigured,
  serverEnv,
  supabaseProblem,
} from "./environment.mjs";
import {
  ACTS_ON_DATA,
  fillSessionId,
  fillShareToken,
  hideShareToken,
  parsePathSpec,
  pathsToOpen,
} from "./path-spec.mjs";
import { stackedGreyBars } from "./grey-bars.mjs";
import { loadingFrame } from "./loading-frame.mjs";
import { sizeProblems } from "./size-checks.mjs";
import {
  gateArea,
  gateVerdict,
  parseWidths,
  PHONE_WIDTH,
  REFERENCE_WIDTH,
  viewportOf,
  widthsFor,
} from "./viewports.mjs";

/** The checkout this script lives in — .env.local and `next dev` both
 * belong to it, whatever directory the caller happened to be in. */
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");

/** A cold `next dev` compiles each route on first hit. */
const NAV_TIMEOUT = 90_000;
const SETTLE_TIMEOUT = 20_000;
// How long a dev server's own "Local:" line must go unchallenged by Next 16's
// "existing server" refusal before it is trusted (see startDevServer).
const DEV_SERVER_GRACE_MS = 3_000;

function usage(msg) {
  if (msg) console.error(`capture: ${msg}`);
  console.error(
    "usage: node scripts/eyes-on/capture.mjs --out <dir> [--viewports <w,w>] <path> [--unchanged <path>] …\n  <path> = [team:|labeller:|guest:]/route[::<click>…]  (team: runs it in the team workspace;\n           labeller: — implied under /label — signs in as the labeller account;\n           guest: opens it signed out)",
  );
  process.exit(1);
}

// ── args ───────────────────────────────────────────────────────────────────
const argv = process.argv.slice(2);
let out = "";
/** Every path as it was given; `pathsToOpen` settles the repeats. */
const named = [];
/** Sizes named on the command line, for every path. */
let namedWidths = null;
for (let i = 0; i < argv.length; i++) {
  const a = argv[i];
  if (a === "--out") {
    out = argv[++i] ?? "";
  } else if (a.startsWith("--out=")) {
    out = a.slice("--out=".length);
  } else if (a === "--viewports" || a.startsWith("--viewports=")) {
    const value = a === "--viewports" ? (argv[++i] ?? "") : a.split("=")[1];
    namedWidths = parseWidths(value);
    if (!namedWidths) usage(`--viewports takes widths, not "${value}"`);
  } else if (a === "--unchanged") {
    const path = argv[++i] ?? "";
    if (!parsePathSpec(path)) usage("--unchanged takes a path");
    named.push({ spec: path, unchanged: true });
  } else if (parsePathSpec(a)) {
    // "[team:|labeller:|guest:]<path>::<click>::<click>" — see the header.
    named.push({ spec: a, unchanged: false });
  } else {
    usage(
      `unknown argument: ${a} (paths start with "/", "team:/", "labeller:/" or "guest:/")`,
    );
  }
}
/** `unchanged`: paths the branch did not change, so one size is enough. */
const { paths, unchanged } = pathsToOpen(named);
// The header's rule, enforced where it can be: a click whose name reads as an
// action on real data is refused before a browser starts. It cannot catch
// every such control (a dialog's own "Add player" shares the opener's name),
// so the rule in the header still stands for whoever writes the path.
for (const spec of paths) {
  const refused = parsePathSpec(spec).clicks.find((c) => ACTS_ON_DATA.test(c));
  if (refused) {
    usage(
      `refusing to press "${refused}": clicks may only open or switch something`,
    );
  }
}
if (!out) usage("--out <dir> is required");
if (paths.length === 0) usage("give at least one path to capture");
out = resolve(out);
mkdirSync(out, { recursive: true });

// ── env ────────────────────────────────────────────────────────────────────
/** Read the verifier credentials without printing either value. */
function loadEnv() {
  loadEnvLocal(ROOT);
  const get = (name) => process.env[name]?.trim() ?? "";
  return {
    email: get("EYES_ON_EMAIL"),
    password: get("EYES_ON_PASSWORD"),
    baseUrl: get("EYES_ON_BASE_URL"),
    teamWorkspace: get("EYES_ON_TEAM_WORKSPACE"),
    labellerEmail: get("EYES_ON_LABELLER_EMAIL"),
    labellerPassword: get("EYES_ON_LABELLER_PASSWORD"),
    labellerSessionId: get("EYES_ON_LABELLER_SESSION_ID"),
    shareToken: get("EYES_ON_SHARE_TOKEN"),
  };
}

const env = loadEnv();
/** The share link opens a real match, and what this run writes and prints is
 * quoted in public pull requests: the token never goes out with it. */
const hideToken = (text) => hideShareToken(text, env.shareToken);
// Each account is required only for the paths that use it. A run with no
// labeller path checks the verifier exactly as it always has.
const pathSpecs = paths.map((spec) => parsePathSpec(spec));
const wantsVerifier = pathSpecs.some((p) => !p.labeller && !p.guest);
const wantsLabeller = pathSpecs.some((p) => p.labeller);
/** Setup is missing, not the page: name it and stop. */
function blocked(what) {
  console.error(`${BLOCKED} ${what}`);
  process.exit(2);
}
const missing = missingEnv(process.env, {
  verifier: wantsVerifier,
  labeller: wantsLabeller,
});
if (missing.length > 0) blocked(`${missing.join(", ")} unset`);
/** Variables the dev server said it needed while a page was loading. */
const neededByServer = envNeeds();

// ── dev server ─────────────────────────────────────────────────────────────
function assertLoopback(url) {
  const host = new URL(url).hostname;
  if (!/^(localhost|127\.0\.0\.1|\[::1\])$/.test(host)) {
    console.error(`capture: EYES_ON_BASE_URL must be loopback, got ${host}`);
    process.exit(1);
  }
}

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

/** Start `next dev`; resolve with the URL to use and a stop() function. */
function startDevServer(port) {
  return new Promise((done, fail) => {
    // Not through npx: stopping npx can leave the server it started running,
    // and that server holds our pipes open, so this script would never exit.
    const child = spawn(
      process.execPath,
      [
        join(ROOT, "node_modules/next/dist/bin/next"),
        "dev",
        "-p",
        String(port),
      ],
      {
        cwd: ROOT,
        env: { ...serverEnv(process.env), BROWSER: "none" },
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    const log = [];
    let settled = false;
    let graceTimer;
    const stop = () => {
      if (!child.killed) child.kill("SIGTERM");
    };
    const finish = (url) => {
      if (settled) return;
      settled = true;
      clearTimeout(graceTimer);
      done({ url, stop });
    };
    const onLine = (line) => {
      log.push(line);
      if (log.length > 200) log.shift();
      neededByServer.read(line);
      // Next 16: "Another next dev server is already running … existing
      // server at http://localhost:3002". Use that one instead of failing.
      const existing = line.match(
        /existing server at (http:\/\/(?:localhost|127\.0\.0\.1):\d+)/,
      );
      if (existing) {
        stop();
        finish(existing[1]);
        return;
      }
      // Next 16 prints this server's own "Local:" line, and even "Ready",
      // BEFORE it notices another dev server for the checkout and exits. So
      // "Local:" is only a candidate: take it after a grace period in which
      // no "existing server" line arrived. Only the first one counts — the
      // refusal block repeats a "Local:" line naming the other server.
      const local = line.match(
        /Local:\s+(http:\/\/(?:localhost|127\.0\.0\.1):\d+)/,
      );
      if (local && graceTimer === undefined) {
        graceTimer = setTimeout(() => finish(local[1]), DEV_SERVER_GRACE_MS);
      }
    };
    const wire = (stream) => {
      let buf = "";
      stream.on("data", (chunk) => {
        buf += chunk.toString();
        let idx;
        while ((idx = buf.indexOf("\n")) >= 0) {
          onLine(buf.slice(0, idx));
          buf = buf.slice(idx + 1);
        }
      });
    };
    wire(child.stdout);
    wire(child.stderr);
    child.on("exit", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(graceTimer);
      fail(
        new Error(
          `next dev exited (${code}) before it was ready:\n${log.slice(-20).join("\n")}`,
        ),
      );
    });
    setTimeout(() => {
      if (settled) return;
      settled = true;
      stop();
      fail(
        new Error(
          `next dev did not report ready within 120s:\n${log.slice(-20).join("\n")}`,
        ),
      );
    }, 120_000).unref();
  });
}

// ── capture ────────────────────────────────────────────────────────────────
const slugOf = (p) =>
  p
    .replace(/^\//, "")
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/^_+|_+$/g, "") || "root";

/**
 * Fill the login form once React owns it.
 *
 * The inputs are controlled (`useState("")` in `login-form.tsx`). Typed into
 * before hydration, the DOM holds the value but React's state does not, and
 * hydration resets the field to empty — the submit then goes out with no
 * email ("Please fill out this field."), which reads as bad credentials.
 * So: wait for the page to settle, fill, and check the values survived,
 * refilling if a late hydration wiped them.
 */
async function fillSignIn(page, creds) {
  await page
    .waitForLoadState("networkidle", { timeout: SETTLE_TIMEOUT })
    .catch(() => {});
  for (let attempt = 1; attempt <= 3; attempt++) {
    await page.fill("#login-email", creds.email);
    await page.fill("#login-password", creds.password);
    await page.waitForTimeout(300);
    const [email, password] = await Promise.all([
      page.inputValue("#login-email"),
      page.inputValue("#login-password"),
    ]);
    if (email === creds.email && password === creds.password) return;
    await page.waitForTimeout(500 * attempt);
  }
  // Fall through and submit anyway: the sign-in failure path screenshots
  // the form, which says more than an error thrown from here would.
}

/** Wait until React's streamed Suspense boundaries have all resolved. */
async function settle(page) {
  await page
    .waitForLoadState("networkidle", { timeout: SETTLE_TIMEOUT })
    .catch(() => {});
  await page
    .waitForFunction(
      () => document.querySelectorAll('template[id^="B:"]').length === 0,
      undefined,
      { timeout: SETTLE_TIMEOUT },
    )
    .catch(() => {});
  // Let any final paint (charts, images) land.
  await page.waitForTimeout(500);
}

/**
 * Count the page's requests in flight, for `settleAfterClick`. HMR and other
 * dev-server channels never finish, so they are not counted.
 */
const LONG_LIVED = /\/_next\/webpack-hmr|\/__nextjs|turbopack-hmr/;
function trackRequests(page) {
  const inFlight = new Set();
  const done = (request) => inFlight.delete(request);
  page.on("request", (request) => {
    if (!LONG_LIVED.test(request.url())) inFlight.add(request);
  });
  page.on("requestfinished", done);
  page.on("requestfailed", done);
  return inFlight;
}

/**
 * Wait for what a click set off. `settle()` alone is not enough here: after
 * the page load the network is already idle, so `waitForLoadState
 * ("networkidle")` returns at once and the screenshot catches the click's
 * own loading state (a "Show me" still finding its points read as stuck).
 * Instead: give the click a moment to start its requests, wait until none
 * is in flight for half a second and nothing on the page is `aria-busy`,
 * then let the Suspense boundaries and the last paint land as `settle()`
 * does.
 */
async function settleAfterClick(page, inFlight) {
  await page.waitForTimeout(150);
  const deadline = Date.now() + SETTLE_TIMEOUT;
  let quietSince = inFlight.size === 0 ? Date.now() : 0;
  while (Date.now() < deadline) {
    if (inFlight.size > 0) quietSince = 0;
    else if (!quietSince) quietSince = Date.now();
    if (quietSince && Date.now() - quietSince >= 500) break;
    await page.waitForTimeout(100);
  }
  await page
    .waitForFunction(
      () => document.querySelector('[aria-busy="true"]') === null,
      undefined,
      { timeout: Math.max(1, deadline - Date.now()) },
    )
    .catch(() => {});
  await settle(page);
}

async function main() {
  const problem = await supabaseProblem(process.env);
  if (problem) blocked(problem);
  let baseUrl = env.baseUrl;
  let stopServer = () => {};
  if (baseUrl) {
    assertLoopback(baseUrl);
    await fetch(baseUrl, { redirect: "manual" }).catch(() =>
      blocked(
        "EYES_ON_BASE_URL is set but nothing answers there (unset it to have a dev server started)",
      ),
    );
  } else {
    const port = await freePort();
    const started = await startDevServer(port);
    baseUrl = started.url;
    stopServer = started.stop;
  }
  baseUrl = baseUrl.replace(/\/$/, "");
  process.on("exit", stopServer);
  for (const sig of ["SIGINT", "SIGTERM"]) {
    process.on(sig, () => {
      stopServer();
      process.exit(1);
    });
  }

  const browser = await launchChromium();

  const report = {
    baseUrl,
    capturedAt: new Date().toISOString(),
    signIn: wantsVerifier ? "fresh" : "not needed (no verifier paths)",
    // What fails the run: see the exit codes above.
    failures: [],
    // Unset on purpose in a cloud session; see environment.mjs.
    notConfigured: notConfigured(process.env),
    pages: [],
  };

  const attachCollectors = (p, bucket) => {
    p.on("console", (m) => {
      if (m.type() === "error")
        bucket.consoleErrors.push(m.text().slice(0, 500));
    });
    p.on("pageerror", (e) =>
      bucket.consoleErrors.push(String(e).slice(0, 500)),
    );
    p.on("requestfailed", (r) => {
      const why = r.failure()?.errorText ?? "failed";
      // A fetch the page itself cancelled (navigation, unmount) is not a
      // failure of the page.
      if (why === "net::ERR_ABORTED") return;
      bucket.failedRequests.push(`${r.method()} ${r.url()} — ${why}`);
    });
    p.on("response", (r) => {
      if (r.status() >= 400) {
        bucket.failedRequests.push(
          `${r.request().method()} ${r.url()} — ${r.status()}`,
        );
      }
    });
  };

  const reportPath = join(out, "report.json");
  const writeReport = () =>
    writeFileSync(reportPath, hideToken(JSON.stringify(report, null, 2)));

  /**
   * A browser context at one size. The phone one is a touch device, because
   * the gate and the shared report ask about the device as well as the width.
   * `statePath` is null for a signed-out visitor.
   */
  async function openContext(statePath, width) {
    const context = await browser.newContext({
      viewport: viewportOf(width),
      ...(width === PHONE_WIDTH
        ? { screen: viewportOf(width), isMobile: true, hasTouch: true }
        : {}),
      ...(statePath && existsSync(statePath)
        ? { storageState: statePath }
        : {}),
    });
    // Without the pin the sidebar rail starts collapsed and every frame reads
    // narrower than the design. The beta welcome dialog covers every page until
    // dismissed; its legacy "seen" key is honoured and migrated per user
    // (src/components/dashboard/beta-welcome-dialog.tsx), so setting it here
    // is the same as the account having closed it once.
    await context.addInitScript(() => {
      try {
        localStorage.setItem("sidebar:pinned", "1");
        localStorage.setItem("adv:beta-welcome-seen", "1");
        localStorage.setItem("adv:free-match-welcome-seen", "1");
      } catch {
        /* private mode */
      }
    });
    return context;
  }

  /**
   * One browser context per account, each with its own storage-state file,
   * signed in once. The verifier lands on /dashboard as it always has; the
   * labeller is sent to /label, whose gate bounces to `/login?next=/label`,
   * so a successful sign-in lands back on /label.
   *
   * `reportKey` names the report field the outcome is written to
   * (`signIn` for the verifier, as before; `labellerSignIn` otherwise).
   */
  async function openAccount({
    reportKey,
    creds,
    stateFile,
    startPath,
    landed,
    failedShot,
    who,
  }) {
    const statePath = join(out, stateFile);
    const context = await openContext(statePath, REFERENCE_WIDTH);
    const hadStoredState = existsSync(statePath);
    report[reportKey] = hadStoredState ? "reused storage state" : "fresh";

    // ── sign in ──
    const page = await context.newPage();
    const signInBucket = { consoleErrors: [], failedRequests: [] };
    attachCollectors(page, signInBucket);
    await page.goto(`${baseUrl}${startPath}`, {
      waitUntil: "domcontentloaded",
      timeout: NAV_TIMEOUT,
    });
    if (/\/login(\?|$)/.test(page.url())) {
      await fillSignIn(page, creds);
      await page.click('button[type="submit"]');
      try {
        await page.waitForURL(landed, { timeout: NAV_TIMEOUT });
      } catch {
        const shot = join(out, failedShot);
        await page.screenshot({ path: shot, fullPage: true }).catch(() => {});
        report[reportKey] = "failed";
        report[`${reportKey}Errors`] = signInBucket;
        writeReport();
        console.error(
          `capture: ${who} did not reach ${startPath} (landed on ${page.url()}); see ${shot}`,
        );
        await browser.close();
        process.exit(3);
      }
      report[reportKey] = hadStoredState
        ? "reused state expired; signed in again"
        : "signed in";
    } else if (!hadStoredState) {
      report[reportKey] = "already signed in (no login page shown)";
    }
    // The phone context starts from this session, so it never signs in again.
    await context.storageState({ path: statePath });
    return { context, statePath };
  }

  const verifier = wantsVerifier
    ? await openAccount({
        reportKey: "signIn",
        creds: { email: env.email, password: env.password },
        stateFile: "storage-state.json",
        startPath: "/dashboard",
        landed: /\/dashboard/,
        failedShot: "sign-in-failed.png",
        who: "sign-in",
      })
    : null;
  const labellerAccount = wantsLabeller
    ? await openAccount({
        reportKey: "labellerSignIn",
        creds: { email: env.labellerEmail, password: env.labellerPassword },
        stateFile: "storage-state-labeller.json",
        startPath: "/label",
        // Matched on the pathname: `/login?next=%2Flabel` must not count.
        landed: (url) =>
          url.pathname === "/label" || url.pathname.startsWith("/label/"),
        failedShot: "labeller-sign-in-failed.png",
        who: "labeller sign-in",
      })
    : null;

  // ── pages ──
  const guest = { context: null, statePath: null };
  /** The context a path runs in at one size, opened the first time it is asked for. */
  async function contextFor({ labeller, guest: signedOut }, width) {
    const account = signedOut ? guest : labeller ? labellerAccount : verifier;
    const key = width === PHONE_WIDTH ? "phone" : "context";
    account[key] ??= await openContext(account.statePath, width);
    return account[key];
  }

  /** Is the "Built for the bigger screen" gate covering the screen? */
  const gateShown = (page) =>
    page
      .getByRole("alertdialog", { name: "Built for the bigger screen" })
      .isVisible();

  // Every size of a path, one after another, then the gate once per area: it
  // is the layout's, so one page under it answers for them all.
  const jobs = paths.map((spec) => {
    const parsed = parsePathSpec(spec);
    return {
      spec,
      parsed,
      widths:
        namedWidths ??
        widthsFor(parsed.path, { unchanged: unchanged.has(spec) }),
    };
  });
  const gateAreas = new Set();
  if (!namedWidths)
    for (const { spec, parsed } of [...jobs]) {
      const area = gateArea(parsed.path);
      if (!area || parsed.guest || gateAreas.has(area)) continue;
      if (unchanged.has(spec)) continue;
      gateAreas.add(area);
      jobs.push({
        spec,
        parsed: { ...parsed, clicks: [] },
        widths: [PHONE_WIDTH],
        gateOnly: true,
      });
    }

  /** Addresses whose loading frame is taken: clicks do not change it. */
  const loadingShots = new Map();
  for (const { spec, parsed, widths, gateOnly } of jobs) {
    for (const width of widths) {
      const entry = await capturePage(spec, parsed, width, {
        gateOnly,
        withLoading: !gateOnly && width === widths[0],
      });
      report.pages.push(entry);
      const where = `${spec} at ${width}`;
      for (const { scroller, by, widest } of entry.sidewaysScroll)
        report.failures.push(
          `${where} scrolls sideways by ${by}px (${scroller}; sticks out: ${widest || "unknown"})`,
        );
      if (entry.gate === "missing")
        report.failures.push(`${where} is not covered by the phone gate`);
      if (entry.gate === "unexpected")
        report.failures.push(
          `${where} is covered by the phone gate, but phones may open it`,
        );
      // A page that never opened at the widest size will not at the others.
      if (width === widths[0] && /^(bounced|error)/.test(entry.note)) {
        entry.skippedWidths = widths.slice(1);
        break;
      }
    }
  }

  async function capturePage(spec, parsed, width, { gateOnly, withLoading }) {
    const { team: wantTeam, labeller, clicks } = parsed;
    const path = fillShareToken(
      labeller
        ? fillSessionId(parsed.path, env.labellerSessionId)
        : parsed.path,
      env.shareToken,
    );
    const context = await contextFor(parsed, width);
    const suffix = `${gateOnly ? ".gate" : ""}${width === REFERENCE_WIDTH ? "" : `@${width}`}`;
    const entry = {
      path,
      width,
      workspace: parsed.guest
        ? "guest"
        : labeller
          ? "labeller"
          : wantTeam
            ? "team"
            : "personal",
      clicks,
      finalUrl: "",
      status: null,
      screenshot: `${slugOf(spec)}${suffix}.png`,
      // Only the widest size has one; elsewhere the field is left out.
      ...(withLoading ? { loadingScreenshot: null } : {}),
      title: "",
      consoleErrors: [],
      failedRequests: [],
      links: [],
      stackedGreyBars: [],
      sidewaysScroll: [],
      unreachableControls: [],
      clippedText: [],
      note: "",
      // Until it is: a page that bounced or was not found has no gate to see.
      ...(gateOnly ? { gate: "not checked" } : {}),
    };
    const shotPath = join(out, entry.screenshot);
    // The active workspace is a cookie the server re-validates against
    // membership (src/lib/workspace/workspace-cookie.ts). Team paths get the
    // configured program; everything else runs in the personal workspace.
    await context.clearCookies({ name: "advantage_workspace" });
    if (wantTeam && env.teamWorkspace) {
      await context.addCookies([
        { name: "advantage_workspace", value: env.teamWorkspace, url: baseUrl },
      ]);
    } else if (wantTeam) {
      entry.note = `${BLOCKED} EYES_ON_TEAM_WORKSPACE unset; captured in personal workspace`;
    }
    if (labeller && path.includes("[sessionId]")) {
      entry.note = `${BLOCKED} EYES_ON_LABELLER_SESSION_ID unset; [sessionId] left as-is (run scripts/eyes-on/seed-labeller-session.ts)`;
    }
    if (path.startsWith("/m/[token]")) {
      entry.note = `${BLOCKED} EYES_ON_SHARE_TOKEN unset; [token] left as-is`;
    }
    const p = await context.newPage();
    await p.setViewportSize(viewportOf(width));
    attachCollectors(p, entry);
    const inFlight = trackRequests(p);
    neededByServer.clear();
    try {
      const resp = await p.goto(`${baseUrl}${path}`, {
        waitUntil: "domcontentloaded",
        timeout: NAV_TIMEOUT,
      });
      entry.status = resp?.status() ?? null;
      await settle(p);
      entry.finalUrl = p.url().replace(baseUrl, "");
      entry.title = await p.title();
      if (/^\/login/.test(entry.finalUrl) && !/^\/login/.test(path))
        entry.note = "bounced to /login";
      else if (labeller && entry.status === 404 && !entry.note)
        entry.note =
          "404 as the labeller (account not is_labeller, or the session is not assigned to it?)";
      else if (
        path.startsWith("/dashboard/team") &&
        !entry.finalUrl.startsWith("/dashboard/team")
      )
        entry.note = `bounced to ${entry.finalUrl} (workspace not applied?)`;
      else if (/^\/onboarding/.test(entry.finalUrl))
        entry.note = labeller
          ? "bounced to /onboarding (labeller account not onboarded)"
          : "bounced to /onboarding (verifier account not onboarded)";
      // Same-origin links, so the agent can find a detail page's id without
      // guessing. Deduplicated, capped.
      entry.links = await p
        .$$eval("a[href^='/']", (as) =>
          Array.from(new Set(as.map((a) => a.getAttribute("href")))).slice(
            0,
            80,
          ),
        )
        .catch(() => []);
      const opened = !/^bounced/.test(entry.note);
      // A "not found" page is outside the area's layout, so it has no gate.
      if (width === PHONE_WIDTH && opened && (entry.status ?? 0) < 400) {
        const verdict = gateVerdict(path, entry.finalUrl, await gateShown(p));
        if (verdict) entry.gate = verdict;
      }
      for (const label of clicks) {
        const control = p
          .getByRole("button", { name: label, exact: true })
          .or(p.getByRole("tab", { name: label, exact: true }))
          .first();
        await control.click({ timeout: SETTLE_TIMEOUT });
        await settleAfterClick(p, inFlight);
      }
      entry.stackedGreyBars = await p.evaluate(stackedGreyBars);
      await p.screenshot({ path: shotPath, fullPage: true });
      // Last: it scrolls the page. A page that was not the one asked for has
      // nothing to say about it.
      if (opened) Object.assign(entry, await p.evaluate(sizeProblems));
    } catch (e) {
      entry.note = `error: ${String(e).slice(0, 300)}`;
      await p.screenshot({ path: shotPath, fullPage: true }).catch(() => {});
    } finally {
      await p.close();
    }
    // Second, so the route is compiled and the skeleton stays up for the data
    // alone. Its own page: errors here would be the first visit's again.
    const address = `${entry.workspace} ${path}`;
    if (
      withLoading &&
      !loadingShots.has(address) &&
      !/^(bounced|error)/.test(entry.note)
    ) {
      const waiting = await context.newPage();
      await waiting.setViewportSize(viewportOf(width));
      const frame = await loadingFrame(waiting, `${baseUrl}${path}`).catch(
        () => null,
      );
      await waiting.close();
      const name = entry.screenshot.replace(/\.png$/, ".loading.png");
      if (frame) writeFileSync(join(out, name), frame.png);
      loadingShots.set(address, frame ? name : null);
    }
    if (withLoading)
      entry.loadingScreenshot = loadingShots.get(address) ?? null;
    if (neededByServer.notChecked.size > 0)
      entry.notChecked = [...neededByServer.notChecked];
    if (neededByServer.page.size > 0) {
      const names = [...neededByServer.page].join(", ");
      entry.note = [`${BLOCKED} this page needs ${names}`, entry.note]
        .filter(Boolean)
        .join("; ");
    }
    return entry;
  }

  await browser.close();
  stopServer();
  writeReport();
  for (const e of report.pages) {
    /** What the page-side checks found, printed only when they found any. */
    const found = [
      ["stackedGreyBars", e.stackedGreyBars],
      ["unreachable", e.unreachableControls],
      ["clipped", e.clippedText],
    ].filter(([, list]) => list.length > 0);
    const flag = e.note
      ? "!!"
      : e.consoleErrors.length || e.failedRequests.length || found.length
        ? "?"
        : "ok";
    const counts = found
      .map(([name, list]) => ` ${name}=${list.length}`)
      .join("");
    console.log(
      hideToken(
        `${flag.padEnd(2)} ${e.path} @${e.width} → ${e.finalUrl || "-"} (${e.status ?? "-"}) errors=${e.consoleErrors.length} failed=${e.failedRequests.length}${counts}${e.gate ? ` gate=${e.gate}` : ""}${e.note ? ` ${e.note}` : ""}`,
      ),
    );
  }
  for (const failure of report.failures)
    console.error(hideToken(`FAIL ${failure}`));
  console.log(reportPath);
  if (report.failures.length > 0) process.exitCode = 4;
}

main().catch((e) => {
  const message = String(e?.message ?? e);
  if (message.startsWith(BLOCKED)) {
    console.error(message);
    process.exit(2);
  }
  console.error(hideToken(`capture: ${message}`));
  process.exit(1);
});
