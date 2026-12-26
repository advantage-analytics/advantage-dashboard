import { expect, test, type Page, type Route } from "@playwright/test";
import ExcelJS from "exceljs";
import { resolve } from "node:path";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";
import type { UploadActionCall } from "./fixtures/upload-journey-actions-mock";

/**
 * Uploading a match, start to finish, in a real browser: a player picks a
 * source, gives the wizard a file, answers its questions and saves, and the
 * finish screen says what happened. Once for a SwingVision export and once
 * for a video sent to Advantage Intelligence.
 *
 * The wizard's pieces are covered without a browser (`upload-*.spec.ts`) and
 * its trim step with one (`trim-step-navigation.spec.ts`). The only specs that
 * walked it end to end (`upload-score-regression.spec.ts`) need a dev server,
 * so CI skips them and nothing there clicked from the first step to the last.
 *
 * This does, over `fixtures/upload-journey-harness.tsx`: the real
 * `UploadMatchFlow` with its server actions answered in the page
 * (`upload-journey-actions-mock.ts`) and every request answered or refused
 * here. It runs in CI with no keys. Nothing is written anywhere: the Supabase
 * host is under `.test`, the "blob" the video goes to is this spec's own
 * server, and a request this file does not know fails the test.
 *
 * What it does not prove is anything past the browser: the routes that sign
 * the upload and hand the video to the vendor, and the import's parsing on
 * the server, have their own specs.
 *
 * The players, the export and the video are made up for this file.
 */

const PLAYER = "Riley Reproduction";
const OPPONENT = "Casey Opponent";
const USER_ID = "wizard-reproduction-user";
const JOB_ID = "00000000-0000-4000-8000-00000000j0b1";
const VIDEO_KEY = "videos/synthetic/match.mp4";

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/upload-journey-harness.tsx",
    {
      alias: Object.fromEntries(
        [
          "@/lib/wizard/actions",
          "@/lib/wizard/duplicate-match",
          "@/lib/workspace/actions",
          "@/lib/schedule/actions",
          "@/components/dashboard/team/roster-actions",
          "@/app/admin/uploads/new/target-actions",
          // Imported by a relative path as well, which only a file path matches.
          resolve("src/components/dashboard/team/roster-actions.ts"),
        ].map((module) => [
          module.startsWith("@/") ? `${module}$` : module,
          resolve("tests/fixtures/upload-journey-actions-mock.ts"),
        ]),
      ),
    },
  ));
});
test.afterAll(async () => {
  await close?.();
});

/** One request the wizard made, as the test reads it back. */
type Sent = { method: string; path: string; body: unknown };

/**
 * Answers every request the wizard makes and records the writes. Reads of
 * the player's own rows come back as a new account's would: a name, no usage
 * and no credits. Anything not listed is refused and named in `unexpected`.
 */
async function answerNetwork(page: Page) {
  const sent: Sent[] = [];
  const unexpected: string[] = [];
  const json = (route: Route, body: unknown, status = 200) =>
    route.fulfill({ status, json: body });
  /** PostgREST answers `.single()` with an object and a list otherwise. */
  const rows = (route: Route, row: Record<string, unknown>) =>
    json(
      route,
      (route.request().headers()["accept"] ?? "").includes("vnd.pgrst.object")
        ? row
        : [row],
    );

  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const method = request.method();
    const path = url.pathname;
    const local = url.origin === origin;
    const record = () => {
      let body: unknown = null;
      try {
        body = request.postDataJSON();
      } catch {
        body = request.postData()?.slice(0, 80) ?? null;
      }
      sent.push({ method, path, body });
    };

    if (local && method === "GET") return route.continue();
    if (local && path === "/api/validate-file")
      return json(route, { success: true });
    if (local && path === "/api/upload") {
      sent.push({ method, path, body: null });
      return json(route, { success: true });
    }
    if (local && path === "/api/splitstep/upload-url") {
      record();
      return json(route, {
        // Same origin as the page, so the block upload needs no CORS answer.
        uploadUrl: `${origin}/synthetic-blob/match.mp4?sig=synthetic`,
        videoObjectKey: VIDEO_KEY,
      });
    }
    if (local && path === "/synthetic-blob/match.mp4" && method === "PUT") {
      sent.push({
        method,
        path: `${path}?comp=${url.searchParams.get("comp")}`,
        body: null,
      });
      return route.fulfill({ status: 201, body: "" });
    }
    if (local && path === "/api/splitstep/jobs") {
      record();
      return json(route, { ok: true, jobId: JOB_ID });
    }

    if (url.hostname === "upload-journey.supabase.test") {
      if (path.endsWith("/auth/v1/user"))
        return json(route, {
          id: USER_ID,
          aud: "authenticated",
          role: "authenticated",
          email: "wizard-reproduction@example.test",
          email_confirmed_at: "2026-09-10T00:00:00.000Z",
        });
      if (path.endsWith("/rest/v1/users") && method === "GET")
        return rows(route, { first_name: "Riley", last_name: "Reproduction" });
      if (
        method === "GET" &&
        /\/rest\/v1\/(processing_usage|video_credits)$/.test(path)
      )
        return json(route, []);
      if (path.endsWith("/rest/v1/matches") && method === "POST") {
        record();
        const body = request.postDataJSON() as { id?: string };
        return rows(route, { id: body.id ?? "synthetic-match" });
      }
      if (path.endsWith("/rest/v1/processing_jobs")) {
        if (method === "POST") {
          record();
          return rows(route, { id: JOB_ID });
        }
        if (method === "PATCH") {
          record();
          return rows(route, { id: JOB_ID });
        }
        // The uploader asks whether its job is still the live one.
        if (method === "GET")
          return rows(route, { id: JOB_ID, status: "uploading" });
      }
    }

    unexpected.push(`${method} ${url.host}${path}`);
    return route.abort("blockedbyclient");
  });
  return { sent, unexpected };
}

async function open(page: Page) {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto(`${origin}/dashboard/matches/new`);
  await expect
    .poll(() => page.locator("html").getAttribute("data-hydrated"))
    .toBe("true");
  await expect(page.getByText("Step 1 of 4")).toBeVisible();
  return errors;
}

const next = (page: Page) => page.locator("[data-wizard-continue]").click();

async function chooseSource(page: Page, name: string) {
  await page.getByRole("button", { name: /Source:|Choose a source/ }).click();
  await page.getByRole("option", { name }).click();
  await next(page);
}

/**
 * The four style answers Save waits for, given the way a person gives them:
 * the trigger, then the row. Save is pressed with them blank first: since
 * 2026-11-16 it stays pressable on this step and marks what is missing, so
 * the press must name the blanks and send nothing.
 */
async function answerPlayerStyles(page: Page, sent: Sent[]) {
  const before = sent.length;
  await next(page);
  await expect(page.getByText("Pick a hand to continue")).toBeVisible();
  await expect(page.getByText("Pick their backhand to continue")).toBeVisible();
  for (const [trigger, option] of [
    ["Player hand", "Right"],
    ["Player backhand", "Two-handed"],
    ["Opponent hand", "Left"],
    ["Opponent backhand", "One-handed"],
  ]) {
    await page.getByRole("button", { name: trigger, exact: true }).click();
    await page.getByRole("menuitemradio", { name: option }).click();
  }
  await expect(page.getByText(/to continue$/)).toHaveCount(0);
  expect(sent.length).toBe(before);
}

const actions = (page: Page): Promise<UploadActionCall[]> =>
  page.evaluate(() => window.__uploadActionCalls ?? []);

/** A one-set SwingVision workbook: the two sheets the reader needs. */
async function oneSetExport() {
  const workbook = new ExcelJS.Workbook();
  const settings = workbook.addWorksheet("Settings");
  settings.addRow([
    "Start Time",
    "End Time",
    "Host Team",
    "Guest Team",
    "Ad Scoring",
  ]);
  settings.addRow([
    "2026-09-10T10:00:00",
    "2026-09-10T10:30:00",
    PLAYER,
    OPPONENT,
    true,
  ]);
  const sets = workbook.addWorksheet("Sets");
  sets.addRow([
    "Set",
    "Host Score",
    "Guest Score",
    "Host Tiebreak",
    "Guest Tiebreak",
    "Set Winner",
    "Duration",
  ]);
  sets.addRow([1, 6, 4, null, null, "host", "00:30:00"]);
  return {
    name: "one-set-swingvision.xlsx",
    mimeType:
      "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    buffer: Buffer.from(await workbook.xlsx.writeBuffer()),
  };
}

/**
 * A video element that reports a two-minute 1080p file as soon as it is
 * given a source. The bytes handed to the wizard are not a real video, and
 * the step only asks the element for its size and length.
 */
async function pretendVideoMetadata(page: Page) {
  await page.addInitScript(() => {
    Object.defineProperties(HTMLVideoElement.prototype, {
      videoWidth: { configurable: true, get: () => 1920 },
      videoHeight: { configurable: true, get: () => 1080 },
      duration: { configurable: true, get: () => 120 },
    });
    const descriptor = Object.getOwnPropertyDescriptor(
      HTMLMediaElement.prototype,
      "src",
    );
    Object.defineProperty(HTMLMediaElement.prototype, "src", {
      configurable: true,
      get() {
        return descriptor?.get?.call(this) ?? "";
      },
      set(value) {
        descriptor?.set?.call(this, value);
        queueMicrotask(() => this.dispatchEvent(new Event("loadedmetadata")));
      },
    });
    Object.defineProperty(HTMLMediaElement.prototype, "play", {
      configurable: true,
      value: () => Promise.resolve(),
    });
    Object.defineProperty(HTMLMediaElement.prototype, "pause", {
      configurable: true,
      value: () => undefined,
    });
  });
}

test("a SwingVision export: source, file, score read from it, saved, and the finish screen", async ({
  page,
}) => {
  const { sent, unexpected } = await answerNetwork(page);
  const errors = await open(page);

  await chooseSource(page, "SwingVision export");
  await expect(page.getByText("Step 2 of 3")).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles(await oneSetExport());
  await expect(page.getByText(/XLSX.*read/)).toBeVisible();
  await next(page);

  // The names and the score came out of the file.
  await expect(page.getByText("Step 3 of 3")).toBeVisible();
  await expect(page.getByLabel(`${PLAYER}, set 1`)).toHaveValue("6");
  await expect(page.getByLabel(`${OPPONENT}, set 1`)).toHaveValue("4");
  await answerPlayerStyles(page, sent);
  expect(sent.filter((s) => s.path.endsWith("/matches"))).toEqual([]);
  await next(page);

  await expect(page.getByText("Match saved").first()).toBeVisible();
  await expect(
    page.getByText(`${PLAYER} vs ${OPPONENT} · Won 6-4`),
  ).toBeVisible();
  await expect(
    page.getByRole("link", { name: "Back to matches" }),
  ).toBeVisible();

  const matches = sent.filter((s) => s.path.endsWith("/rest/v1/matches"));
  expect(matches).toHaveLength(1);
  expect(matches[0].body).toMatchObject({
    player1_id: USER_ID,
    player1_name: PLAYER,
    player2_name: OPPONENT,
    program_id: null,
    score: { player1: [6], player2: [4] },
  });
  // The export itself went to the import route, once, and no video did.
  expect(sent.filter((s) => s.path === "/api/upload")).toHaveLength(1);
  expect(sent.filter((s) => s.path.includes("processing_jobs"))).toEqual([]);
  expect((await actions(page)).map((call) => call.action)).toContain(
    "findDuplicateMatch",
  );
  expect(unexpected).toEqual([]);
  expect(errors).toEqual([]);
});

test("a video: file checked, trim and camera answered, score typed, uploaded and handed to analysis", async ({
  page,
}) => {
  await pretendVideoMetadata(page);
  await page.addInitScript(
    (name) =>
      localStorage.setItem(
        "uploadFormData",
        JSON.stringify({ playerName: name }),
      ),
    PLAYER,
  );
  const { sent, unexpected } = await answerNetwork(page);
  const errors = await open(page);

  await chooseSource(page, "Advantage Intelligence");
  await expect(page.getByText("Step 2 of 4")).toBeVisible();
  await page.locator('input[type="file"]').setInputFiles({
    name: "match.mp4",
    mimeType: "video/mp4",
    buffer: Buffer.from("synthetic-video"),
  });
  await expect(page.getByText(/1080p.*checked/)).toBeVisible();
  await next(page);

  // The trim step will not move on until both camera questions are answered.
  await expect(page.getByText("Step 3 of 4")).toBeVisible();
  await page.getByRole("radio", { name: "Fixed" }).click();
  await page.getByRole("radio", { name: "Top of frame" }).click();
  await next(page);

  await expect(page.getByText("Step 4 of 4")).toBeVisible();
  await page
    .getByRole("textbox", { name: "Opponent", exact: true })
    .fill(OPPONENT);
  await page
    .getByRole("button", { name: new RegExp(`New opponent.*${OPPONENT}`) })
    .click();
  await page.getByRole("button", { name: "Choose", exact: true }).click();
  await page.getByRole("menuitemradio", { name: "Ad", exact: true }).click();
  await page.getByLabel(`${PLAYER}, set 1`).fill("6");
  await page.getByLabel(`${OPPONENT}, set 1`).fill("4");
  await page.getByLabel(`${PLAYER}, set 2`).fill("6");
  await page.getByLabel(`${OPPONENT}, set 2`).fill("3");
  await answerPlayerStyles(page, sent);
  // Nothing has left the browser before Save.
  expect(sent).toEqual([]);
  await next(page);

  await expect(
    page.getByText(`${PLAYER} vs ${OPPONENT} · Won 6-4, 6-3`),
  ).toBeVisible();
  await expect
    .poll(() => sent.filter((s) => s.path === "/api/splitstep/jobs").length)
    .toBe(1);

  // In order: the match, its job, a place to put the video, the video, then
  // the hand-off with the answers that decide whose statistics are whose.
  const order = sent
    .filter((s) => !(s.method === "PATCH"))
    .map((s) => `${s.method} ${s.path.replace(/^.*\/rest\/v1\//, "")}`);
  expect(order).toEqual([
    "POST matches",
    "POST processing_jobs",
    "POST /api/splitstep/upload-url",
    "PUT /synthetic-blob/match.mp4?comp=block",
    "PUT /synthetic-blob/match.mp4?comp=blocklist",
    "POST /api/splitstep/jobs",
  ]);
  const body = (path: string) =>
    sent.find((s) => s.method === "POST" && s.path.endsWith(path))?.body;
  expect(body("/matches")).toMatchObject({
    player1_id: USER_ID,
    player1_name: PLAYER,
    player2_name: OPPONENT,
    score: { player1: [6, 6], player2: [4, 3] },
  });
  const matchId = (body("/matches") as { id: string }).id;
  expect(body("/processing_jobs")).toMatchObject({
    match_id: matchId,
    created_by: USER_ID,
    start_time_seconds: 0,
    end_time_seconds: 120,
  });
  expect(body("/api/splitstep/upload-url")).toMatchObject({
    matchId,
    fileName: "match.mp4",
  });
  expect(body("/api/splitstep/jobs")).toMatchObject({
    jobId: JOB_ID,
    initialTopPlayerIsPlayer1: true,
    adScoring: true,
    fixedCamera: true,
  });
  await expect(
    page.getByRole("heading", { name: "Sent for analysis" }),
  ).toBeVisible();
  await expect(page.getByText("Video uploaded")).toBeVisible();
  await expect(page.getByRole("link", { name: "View match" })).toHaveAttribute(
    "href",
    `/dashboard/matches/${matchId}`,
  );
  expect(unexpected).toEqual([]);
  expect(errors).toEqual([]);
});
