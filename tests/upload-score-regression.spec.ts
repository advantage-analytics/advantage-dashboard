import { expect, test, type Page } from "@playwright/test";
import ExcelJS from "exceljs";

import { startUploadJourneyHarness } from "./fixtures/upload-journey-harness-server";

/**
 * The score grid's rules, on the actual UploadMatchFlow and not on copied
 * score-state logic: which sets survive to the saved match, where focus goes,
 * and when Save stops to ask.
 *
 * It runs over `fixtures/upload-journey-harness.tsx`, the wizard in a bundle
 * with its server actions answered in the page, so CI runs it with no server
 * and no keys. It used to need a dev server (`WIZARD_REPRODUCTION_BASE_URL`),
 * which CI never had, so it was skipped and drifted from the wizard.
 *
 * One test did not come across: a one-set schedule line keeping newly typed
 * sets. That mount is a schedule line in a personal workspace, which the
 * wizard now refuses (`uploadEligibility()`: a line belongs to a program), so
 * it needs a team workspace harness first.
 */
let baseURL: string;
let close: () => Promise<void>;

test.describe("upload score regression reproduction", () => {
  test.beforeAll(async () => {
    ({ origin: baseURL, close } = await startUploadJourneyHarness());
  });
  test.afterAll(async () => {
    await close?.();
  });

  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      localStorage.clear();
      const payload = btoa(
        JSON.stringify({ sub: "wizard-reproduction-user", exp: 4_102_444_800 }),
      )
        .replaceAll("+", "-")
        .replaceAll("/", "_")
        .replaceAll("=", "");
      const session = JSON.stringify({
        access_token: `eyJhbGciOiJub25lIn0.${payload}.fixture`,
        refresh_token: "fixture-refresh-token",
        token_type: "bearer",
        expires_at: 4_102_444_800,
        expires_in: 60 * 60,
        user: { id: "wizard-reproduction-user" },
      });
      const getItem = Storage.prototype.getItem;
      Storage.prototype.getItem = function (key) {
        return String(key).endsWith("-auth-token")
          ? session
          : getItem.call(this, key);
      };
    });
    await blockExternalBoundaries(page);
  });

  test("one-set SwingVision import retains sets 2 and 3 at submission", async ({
    page,
  }) => {
    const submissions: unknown[] = [];
    await captureMatchSubmission(page, submissions);
    await openWizard(page);

    await chooseSource(page, "SwingVision export");
    await page
      .locator('input[type="file"]')
      .setInputFiles(await oneSetExport());
    await expect(page.getByText(/XLSX.*read/)).toBeVisible();
    await page.locator("[data-wizard-continue]").click();
    await setFormat(page, "Best of 3");
    await enterSecondAndThirdSets(page, "Riley Reproduction", "Casey Opponent");

    expect(
      await observeScores(page, "Riley Reproduction", "Casey Opponent"),
    ).toEqual({
      player: ["6", "3", "6"],
      opponent: ["4", "6", "2"],
    });

    await answerPlayerStyles(page);

    await page.locator("[data-wizard-continue]").click();
    await expect.poll(() => submissions.length).toBe(1);
    expect(submissions[0]).toMatchObject({
      score: { player1: [6, 3, 6], player2: [4, 6, 2] },
    });
  });

  test("a SwingVision import saves without asking whether it ended early", async ({
    page,
  }) => {
    const submissions: unknown[] = [];
    await captureMatchSubmission(page, submissions);
    await openWizard(page);

    await chooseSource(page, "SwingVision export");
    await page
      .locator('input[type="file"]')
      .setInputFiles(await oneSetExport());
    await expect(page.getByText(/XLSX.*read/)).toBeVisible();
    await page.locator("[data-wizard-continue]").click();
    // 6-4 in a best of 3 decides nothing — the score a typed entry is asked about.
    await setFormat(page, "Best of 3");
    await answerPlayerStyles(page);

    await page.locator("[data-wizard-continue]").click();
    await expect.poll(() => submissions.length).toBe(1);
    await expect(
      page.getByText("This score doesn’t finish the match."),
    ).toHaveCount(0);
    expect(submissions[0]).toMatchObject({
      score: { player1: [6], player2: [4] },
    });
  });

  test("score cells keep corrections, ghost sets, tiebreaks, and the final cell focused", async ({
    page,
  }) => {
    await openWizard(page);
    await chooseSource(page, "SwingVision export");
    await page
      .locator('input[type="file"]')
      .setInputFiles(await oneSetExport());
    await expect(page.getByText(/XLSX.*read/)).toBeVisible();
    await page.locator("[data-wizard-continue]").click();
    await setFormat(page, "Best of 3");

    const player = "Riley Reproduction";
    const opponent = "Casey Opponent";
    const playerFirst = page.getByLabel(`${player}, set 1`);
    const opponentFirst = page.getByLabel(`${opponent}, set 1`);

    await playerFirst.click();
    await expect
      .poll(() =>
        playerFirst.evaluate((input) => {
          const scoreInput = input as HTMLInputElement;
          return (
            scoreInput.selectionStart === 0 && scoreInput.selectionEnd === 1
          );
        }),
      )
      .toBe(true);
    await playerFirst.press("Backspace");
    await expect(playerFirst).toBeFocused();
    await playerFirst.press("8");
    await expect(playerFirst).toBeFocused();
    await playerFirst.press("Tab");
    await playerFirst.click();
    await playerFirst.press("6");
    await expect(opponentFirst).toBeFocused();

    await opponentFirst.press("Backspace");
    await expect(opponentFirst).toHaveValue("");
    await expect(opponentFirst).toBeFocused();
    await opponentFirst.press("4");
    const playerSecond = page.getByLabel(`${player}, set 2`);
    const opponentSecond = page.getByLabel(`${opponent}, set 2`);
    await expect(playerSecond).toBeFocused();
    await playerSecond.press("3");
    await expect(opponentSecond).toBeFocused();
    // 6-4, 3-6: the sets are split, so set 3 opens by itself and takes focus.
    await expect(page.getByLabel(`${player}, set 3`)).toHaveCount(0);
    await opponentSecond.press("6");

    const playerThird = page.getByLabel(`${player}, set 3`);
    const opponentThird = page.getByLabel(`${opponent}, set 3`);
    await expect(playerThird).toBeFocused();
    await playerThird.press("6");
    await expect(opponentThird).toBeFocused();
    await opponentThird.press("2");
    await expect(opponentThird).toBeFocused();
    await opponentThird.press("Enter");
    await expect(opponentThird).toBeFocused();

    await playerFirst.click();
    await playerFirst.press("7");
    await expect(opponentFirst).toBeFocused();
    await opponentFirst.press("Backspace");
    await expect(opponentFirst).toHaveValue("");
    await opponentFirst.press("6");

    const playerTiebreak = page.getByLabel(`${player}, set 1 tiebreak`);
    const opponentTiebreak = page.getByLabel(`${opponent}, set 1 tiebreak`);
    await expect(playerTiebreak).toBeFocused();
    await playerTiebreak.press("1");
    await expect(playerTiebreak).toBeFocused();
    await playerTiebreak.press("0");
    await expect(playerTiebreak).toHaveValue("10");
    await expect(playerTiebreak).toBeFocused();
    await playerTiebreak.press("Enter");
    await expect(opponentTiebreak).toBeFocused();
    await opponentTiebreak.press("8");
    await expect(opponentTiebreak).toBeFocused();
    await opponentTiebreak.press("Enter");
    await expect(playerSecond).toBeFocused();
  });

  test("Tab follows the digit path through a tiebreak set, then leaves the grid", async ({
    page,
  }) => {
    await openWizard(page);
    await chooseSource(page, "SwingVision export");
    await page
      .locator('input[type="file"]')
      .setInputFiles(await oneSetExport());
    await expect(page.getByText(/XLSX.*read/)).toBeVisible();
    await page.locator("[data-wizard-continue]").click();
    await setFormat(page, "Best of 3");

    const player = "Riley Reproduction";
    const opponent = "Casey Opponent";
    const focused = () =>
      page.evaluate(() => document.activeElement?.getAttribute("aria-label"));

    // The import typed 6-4; Tab moves down the set, not along the row.
    await page.getByLabel(`${player}, set 1`, { exact: true }).click();
    await page.keyboard.press("Tab");
    await expect.poll(focused).toBe(`${opponent}, set 1`);

    // 6-7 opens the tiebreak column, and the digit lands on the player's box.
    await page.keyboard.press("7");
    await expect.poll(focused).toBe(`${player}, set 1 tiebreak`);
    await page.keyboard.press("Tab");
    await expect.poll(focused).toBe(`${opponent}, set 1 tiebreak`);
    await page.keyboard.press("Tab");
    await expect.poll(focused).toBe(`${player}, set 2`);

    // Shift+Tab is the browser's: back along the DOM, into set 1's tiebreak.
    await page.keyboard.press("Shift+Tab");
    await expect.poll(focused).toBe(`${player}, set 1 tiebreak`);

    // From the last reachable cell Tab is not intercepted and leaves the grid.
    await page.getByLabel(`${player}, set 2`, { exact: true }).click();
    await page.keyboard.press("Tab");
    await expect.poll(focused).toBe(`${opponent}, set 2`);
    await page.keyboard.press("Tab");
    await expect.poll(focused).toBe(`${player}, add set 3`);
    await page.keyboard.press("Tab");
    await expect.poll(focused).toBe(`${opponent}, add set 3`);
    await page.keyboard.press("Tab");
    await expect
      .poll(async () => (await focused()) ?? "")
      .not.toMatch(new RegExp(`^(${player}|${opponent}), `));
  });

  test("reducing format keeps entered scores until the loss is confirmed", async ({
    page,
  }) => {
    const submissions: unknown[] = [];
    await captureMatchSubmission(page, submissions);
    await openWizard(page);

    await chooseSource(page, "SwingVision export");
    await page
      .locator('input[type="file"]')
      .setInputFiles(await oneSetExport());
    await expect(page.getByText(/XLSX.*read/)).toBeVisible();
    await page.locator("[data-wizard-continue]").click();
    await setFormat(page, "Best of 3");
    await enterSecondAndThirdSets(page, "Riley Reproduction", "Casey Opponent");

    await page
      .getByRole("button", { name: "Best of 3", exact: true })
      .first()
      .click();
    // The format menu's options are radio menu items.
    await page
      .getByRole("menuitemradio", { name: "Best of 1", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Remove entered set scores?" }),
    ).toBeVisible();
    await page.getByRole("button", { name: "Keep current format" }).click();

    await expect(page.getByLabel("Riley Reproduction, set 3")).toHaveValue("6");
    await expect(page.getByLabel("Casey Opponent, set 3")).toHaveValue("2");
    expect(submissions).toHaveLength(0);

    await page
      .getByRole("button", { name: "Best of 3", exact: true })
      .first()
      .click();
    // The format menu's options are radio menu items.
    await page
      .getByRole("menuitemradio", { name: "Best of 1", exact: true })
      .click();
    await page.getByRole("button", { name: "Remove set scores" }).click();

    await expect(page.getByLabel("Riley Reproduction, set 1")).toHaveValue("6");
    await expect(page.getByLabel("Riley Reproduction, set 2")).toHaveCount(0);
    await answerPlayerStyles(page);
    await page.locator("[data-wizard-continue]").click();
    await expect.poll(() => submissions.length).toBe(1);
    expect(submissions[0]).toMatchObject({
      score: { player1: [6], player2: [4] },
    });
  });

  test("reducing an unpopulated format needs no confirmation", async ({
    page,
  }) => {
    await openWizard(page);
    await chooseSource(page, "SwingVision export");
    await page
      .locator('input[type="file"]')
      .setInputFiles(await oneSetExport());
    await expect(page.getByText(/XLSX.*read/)).toBeVisible();
    await page.locator("[data-wizard-continue]").click();
    await setFormat(page, "Best of 3");

    await page
      .getByRole("button", { name: "Best of 3", exact: true })
      .first()
      .click();
    // The format menu's options are radio menu items.
    await page
      .getByRole("menuitemradio", { name: "Best of 1", exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: "Remove entered set scores?" }),
    ).toHaveCount(0);
    await expect(page.getByLabel("Riley Reproduction, set 1")).toHaveValue("6");
  });

  test("video form retains sets 2 and 3 and submits them", async ({ page }) => {
    const submissions: unknown[] = [];
    await mockVideoMetadata(page);
    await page.addInitScript(() =>
      localStorage.setItem(
        "uploadFormData",
        JSON.stringify({ playerName: "Riley Reproduction" }),
      ),
    );
    await captureMatchSubmission(page, submissions);
    await openWizard(page);

    await chooseSource(page, "Advantage Intelligence");
    await page.locator('input[type="file"]').setInputFiles({
      name: "match.mp4",
      mimeType: "video/mp4",
      buffer: Buffer.from("fixture-video"),
    });
    await expect(page.getByText(/checked/)).toBeVisible();
    await page.locator("[data-wizard-continue]").click();
    await page.getByRole("radio", { name: "Fixed" }).click();
    await page.getByRole("radio", { name: "Top of frame" }).click();
    await page.locator("[data-wizard-continue]").click();
    await page
      .getByRole("textbox", { name: "Opponent", exact: true })
      .fill("Casey Opponent");
    await page
      .getByRole("button", { name: /New opponent.*Casey Opponent/ })
      .click();
    await page.getByRole("button", { name: "Choose", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Ad", exact: true }).click();
    await page.getByLabel("Riley Reproduction, set 1").fill("6");
    await expect(page.getByLabel("Casey Opponent, set 1")).toBeFocused();
    await page.getByLabel("Casey Opponent, set 1").fill("4");
    await expect(page.getByLabel("Riley Reproduction, set 2")).toBeFocused();
    await enterSecondAndThirdSets(page, "Riley Reproduction", "Casey Opponent");
    expect(
      await observeScores(page, "Riley Reproduction", "Casey Opponent"),
    ).toEqual({
      player: ["6", "3", "6"],
      opponent: ["4", "6", "2"],
    });

    await answerPlayerStyles(page);

    await page.locator("[data-wizard-continue]").click();
    await expect.poll(() => submissions.length).toBe(1);
    expect(submissions[0]).toMatchObject({
      score: { player1: [6, 3, 6], player2: [4, 6, 2] },
    });
  });

  /** A video upload walked to the score step, opponent and scoring answered. */
  async function openVideoScoreStep(page: Page, submissions: unknown[]) {
    await mockVideoMetadata(page);
    await page.addInitScript(() =>
      localStorage.setItem(
        "uploadFormData",
        JSON.stringify({ playerName: "Riley Reproduction" }),
      ),
    );
    await captureMatchSubmission(page, submissions);
    await openWizard(page);

    await chooseSource(page, "Advantage Intelligence");
    await page.locator('input[type="file"]').setInputFiles({
      name: "match.mp4",
      mimeType: "video/mp4",
      buffer: Buffer.from("fixture-video"),
    });
    await expect(page.getByText(/checked/)).toBeVisible();
    await page.locator("[data-wizard-continue]").click();
    await page.getByRole("radio", { name: "Fixed" }).click();
    await page.getByRole("radio", { name: "Top of frame" }).click();
    await page.locator("[data-wizard-continue]").click();
    await page
      .getByRole("textbox", { name: "Opponent", exact: true })
      .fill("Casey Opponent");
    await page
      .getByRole("button", { name: /New opponent.*Casey Opponent/ })
      .click();
    await page.getByRole("button", { name: "Choose", exact: true }).click();
    await page.getByRole("menuitemradio", { name: "Ad", exact: true }).click();
  }

  test("saving a score nobody won asks whether the match ended early", async ({
    page,
  }) => {
    const submissions: unknown[] = [];
    await openVideoScoreStep(page, submissions);
    await page.getByLabel("Riley Reproduction, set 1").fill("6");
    await page.getByLabel("Casey Opponent, set 1").fill("4");
    await answerPlayerStyles(page);

    const question = page.getByText("This score doesn’t finish the match.");
    const save = page.locator("[data-wizard-continue]");
    await expect(question).toHaveCount(0);

    // Save asks instead of saving, and holds until there is an answer.
    await save.click();
    await expect(question).toBeVisible();
    await expect(save).toBeDisabled();
    expect(submissions).toHaveLength(0);

    // "No" hands the score back rather than recording anything.
    await page
      .getByRole("button", { name: "No, I’ll finish the score" })
      .click();
    await expect(question).toHaveCount(0);
    await expect(page.getByLabel("Riley Reproduction, set 2")).toBeFocused();

    await save.click();
    await page.getByRole("button", { name: "Yes, a player retired" }).click();
    // Retired has a winner, so it is not an answer until it names who stopped.
    await expect(page.getByText("Who retired?")).toBeVisible();
    await expect(save).toBeDisabled();
    await page
      .getByRole("button", { name: "Casey Opponent retired", exact: true })
      .click();
    await expect(
      page.getByText("Marked as retired by Casey Opponent."),
    ).toBeVisible();
    await expect(save).toBeEnabled();

    await save.click();
    await expect.poll(() => submissions.length).toBe(1);
    expect(submissions[0]).toMatchObject({
      result: "Retired",
      score: { player1: [6], player2: [4], winner: "player1" },
    });
  });

  test("finishing the score skips an earlier set's blank tiebreak box", async ({
    page,
  }) => {
    const submissions: unknown[] = [];
    await openVideoScoreStep(page, submissions);
    // Set 1 went to a tiebreak whose points nobody typed; set 2 is half done.
    await page
      .getByLabel("Riley Reproduction, set 1", { exact: true })
      .fill("7");
    await page.getByLabel("Casey Opponent, set 1", { exact: true }).fill("6");
    await expect(
      page.getByLabel("Riley Reproduction, set 1 tiebreak"),
    ).toHaveValue("");
    await page
      .getByLabel("Riley Reproduction, set 2", { exact: true })
      .fill("6");
    await answerPlayerStyles(page);

    await page.locator("[data-wizard-continue]").click();
    await page
      .getByRole("button", { name: "No, I’ll finish the score" })
      .click();
    // The empty cell of the unfinished set — not set 1's tiebreak box, which
    // comes first on the card and is just as empty.
    await expect(
      page.getByLabel("Casey Opponent, set 2", { exact: true }),
    ).toBeFocused();
  });
});

/**
 * Both players' hand and backhand are required. Answer them the way a person
 * does: the trigger, then the row. Save stays pressable while they are blank
 * (since 2026-11-16 it marks what is missing instead of greying out), which
 * `upload-journey-browser.spec.ts` checks.
 */
async function answerPlayerStyles(page: Page) {
  const picks: [string, string][] = [
    ["Player hand", "Right"],
    ["Player backhand", "Two-handed"],
    ["Opponent hand", "Left"],
    ["Opponent backhand", "One-handed"],
  ];
  for (const [trigger, option] of picks) {
    await page.getByRole("button", { name: trigger, exact: true }).click();
    await page.getByRole("menuitemradio", { name: option }).click();
    // A menu fades out: opened during that, the next one's "Left" is there twice.
    await expect(page.getByRole("menuitemradio")).toHaveCount(0);
  }
}

/** The wizard, loaded and ready for its first click. */
async function openWizard(page: Page) {
  await page.goto(`${baseURL}/dashboard/matches/new`);
  await expect
    .poll(() => page.locator("html").getAttribute("data-hydrated"))
    .toBe("true");
}

async function chooseSource(page: Page, name: string) {
  await page.getByRole("button", { name: /Source:|Choose a source/ }).click();
  await page.getByRole("option", { name }).click();
  await page.locator("[data-wizard-continue]").click();
}

async function setFormat(page: Page, label: string) {
  await page.locator("button").filter({ hasText: "Best of 1" }).last().click();
  // The format menu is a MenuSelect: its options are radio menu items.
  await page.getByRole("menuitemradio", { name: label, exact: true }).click();
  // The menu fades out, then hands the focus back to its trigger: a field
  // clicked in between would lose the focus again.
  await expect(
    page.locator('button[aria-haspopup="menu"]').filter({ hasText: label }),
  ).toBeFocused();
}

async function enterSecondAndThirdSets(
  page: Page,
  player: string,
  opponent: string,
) {
  // A split — 6-4, 3-6 — is what opens set 3; straight sets would end at two.
  await page.getByLabel(`${player}, set 2`).fill("3");
  await expect(page.getByLabel(`${opponent}, set 2`)).toBeFocused();
  await page.getByLabel(`${opponent}, set 2`).fill("6");
  const playerThirdSet = `${player}, set 3`;
  await expect(page.getByLabel(playerThirdSet)).toBeFocused();
  await page.getByLabel(playerThirdSet).fill("6");
  const thirdSet = `${opponent}, set 3`;
  await expect(page.getByLabel(thirdSet)).toBeFocused();
  await page.getByLabel(thirdSet).fill("2");
}

async function observeScores(page: Page, player: string, opponent: string) {
  const thirdSet = (name: string) =>
    page.getByLabel(`${name}, set 3`).or(page.getByLabel(`${name}, add set 3`));
  return {
    player: await Promise.all(
      [
        page.getByLabel(`${player}, set 1`),
        page.getByLabel(`${player}, set 2`),
        thirdSet(player),
      ].map((input) => input.inputValue()),
    ),
    opponent: await Promise.all(
      [
        page.getByLabel(`${opponent}, set 1`),
        page.getByLabel(`${opponent}, set 2`),
        thirdSet(opponent),
      ].map((input) => input.inputValue()),
    ),
  };
}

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
    "Riley Reproduction",
    "Casey Opponent",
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

async function blockExternalBoundaries(page: Page) {
  await page.route("**/*", async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const local = url.origin === baseURL;
    if (
      local &&
      (request.method() === "GET" || url.pathname.startsWith("/_next/"))
    )
      return route.continue();
    if (local && url.pathname === "/api/validate-file")
      return route.fulfill({ json: { success: true } });
    if (local && url.pathname === "/api/upload")
      return route.fulfill({ json: { success: true } });
    if (url.pathname.includes("/auth/v1/user")) {
      return route.fulfill({
        json: {
          id: "wizard-reproduction-user",
          aud: "authenticated",
          role: "authenticated",
          email: "wizard-reproduction@example.test",
          email_confirmed_at: "2026-09-10T00:00:00.000Z",
        },
      });
    }
    if (url.pathname.includes("/auth/v1/token")) {
      return route.fulfill({
        json: {
          access_token:
            "eyJhbGciOiJub25lIn0.eyJzdWIiOiJ3aXphcmQtcmVwcm9kdWN0aW9uLXVzZXIiLCJleHAiOjQxMDI0NDQ4MDB9.fixture",
          refresh_token: "fixture-refresh-token",
          token_type: "bearer",
          expires_at: 4_102_444_800,
          expires_in: 60 * 60,
          user: { id: "wizard-reproduction-user" },
        },
      });
    }
    if (url.pathname.includes("/rest/v1/users"))
      return route.fulfill({
        json: [{ first_name: "Riley", last_name: "Reproduction" }],
      });
    if (/\/rest\/v1\/(processing_usage|video_credits)$/.test(url.pathname))
      return route.fulfill({ json: [] });
    return route.abort("blockedbyclient");
  });
}

async function captureMatchSubmission(page: Page, submissions: unknown[]) {
  await page.route("**/rest/v1/matches*", async (route) => {
    const request = route.request();
    if (request.method() === "POST") {
      submissions.push(request.postDataJSON());
      return route.fulfill({ json: [{ id: "wizard-reproduction-match" }] });
    }
    return route.abort("blockedbyclient");
  });
}

async function mockVideoMetadata(page: Page) {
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
