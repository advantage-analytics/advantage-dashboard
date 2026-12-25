import { expect, test, type Page } from "@playwright/test";
import {
  boundaryErrors,
  openHarness,
  serveHarness,
} from "./fixtures/admin-team-harness-server";

/**
 * A card on either label board opens its match in a dialog: what is left, the
 * match's details, Publish and the check. The real boards and dialog in a
 * browser on a made-up match, with every server action mocked. The harness has
 * no stylesheet, so a press goes through the element, not the pointer.
 */

let harness: Awaited<ReturnType<typeof serveHarness>>;

test.beforeAll(async () => {
  harness = await serveHarness("tests/fixtures/label-match-dialog-harness.tsx");
});
test.afterAll(async () => {
  await harness?.close();
});

const press = (page: Page, selector: string) =>
  page.locator(selector).first().dispatchEvent("click");

const calls = (page: Page) =>
  page.evaluate(
    () =>
      (window as unknown as { __labelCalls?: unknown[][] }).__labelCalls ?? [],
  );

/** What was written: the boards read their matches on their own. */
const writes = async (page: Page) =>
  (await calls(page)).filter(([name]) => name !== "read");
const readsOf = async (page: Page, sessionId: string) =>
  (await calls(page)).filter(
    ([name, id]) => name === "read" && id === sessionId,
  ).length;

const refuse = (page: Page, name: string, sentence: string) =>
  page.evaluate(
    ([key, text]) => {
      (window as unknown as { __labelRefusal: object }).__labelRefusal = {
        [key]: text,
      };
    },
    [name, sentence],
  );

const openCard = (page: Page, job: string) =>
  press(page, `[data-labels-job="${job}"] [data-open-card]`);

/** The pointer rests on a card, which reads its match. */
const hoverCard = async (page: Page, job: string, sessionId: string) => {
  await page
    .locator(`[data-labels-job="${job}"] [data-open-card]`)
    .dispatchEvent("pointerover");
  await expect.poll(() => readsOf(page, sessionId)).toBe(1);
  await page.waitForTimeout(300);
};

const dialog = (page: Page) => page.locator("[data-match-dialog]");

test("a card opens what is left, each line a link to its first point", async ({
  page,
}) => {
  const errors: string[] = [];
  await openHarness(page, harness.origin, errors);
  await openCard(page, "board-4");

  await expect(dialog(page)).toContainText("Maya Okafor vs Sofia Lindqvist");
  const rows = page.locator("[data-match-left-row]");
  await expect(rows.first()).toContainText("Set 2 doesn’t add up");
  await expect(rows.first()).toHaveAttribute(
    "href",
    /^\/admin\/labels\/board-s4\?point=p-\d+$/,
  );
  await expect(page.locator("[data-match-open]")).toHaveAttribute(
    "href",
    "/admin/labels/board-s4?view=label",
  );
  await expect(dialog(page)).toContainText("Lena Kovac, no work in 3 days.");
  await expect(
    dialog(page).getByRole("link", { name: "Player report" }),
  ).toHaveAttribute("href", "/admin/matches/board-m4");
  // Reading is all it did, once.
  expect(await writes(page)).toEqual([]);
  expect(await readsOf(page, "board-s4")).toBe(1);
  expect(errors).toEqual([]);
  expect(await boundaryErrors(page)).toEqual([]);
});

test("a match the board has already read is there the moment it opens", async ({
  page,
}) => {
  await openHarness(page, harness.origin, []);
  await hoverCard(page, "board-4", "board-s4");
  // Pressed and looked at in one go, so nothing can load in between.
  const seen = await page.evaluate(async () => {
    document
      .querySelector<HTMLElement>(
        '[data-labels-job="board-4"] [data-open-card]',
      )!
      .click();
    await new Promise(requestAnimationFrame);
    return {
      rows: document.querySelectorAll("[data-match-left-row]").length,
      loading: document.querySelectorAll('[aria-label="Loading the match"]')
        .length,
    };
  });
  expect(seen.rows).toBeGreaterThan(0);
  expect(seen.loading).toBe(0);
  expect(await readsOf(page, "board-s4")).toBe(1);
});

test("an admin's board reads no match until the pointer rests on a card", async ({
  page,
}) => {
  await openHarness(page, harness.origin, []);
  await page.waitForTimeout(500);
  expect(await calls(page)).toEqual([]);
  // Only crossed: gone before it counts as resting.
  await page.evaluate(() => {
    const card = document.querySelector("[data-open-card]")!;
    card.dispatchEvent(new PointerEvent("pointerover", { bubbles: true }));
    card.dispatchEvent(new PointerEvent("pointerout", { bubbles: true }));
  });
  await page.waitForTimeout(300);
  expect(await calls(page)).toEqual([]);
});

test("an older reading shows at once, and Publish waits for the new one", async ({
  page,
}) => {
  await page.addInitScript(() => {
    const real = Date.now;
    Date.now = () =>
      real() + ((window as unknown as { __later?: number }).__later ?? 0);
  });
  await openHarness(page, harness.origin, []);
  await hoverCard(page, "board-4", "board-s4");
  const seen = await page.evaluate(async () => {
    (window as unknown as { __later: number }).__later = 60_000;
    // The dialog as it first lands in the page, before anything can answer.
    const first = new Promise<{ rows: number; waits: boolean }>((done) => {
      const watch = new MutationObserver(() => {
        const publish = document.querySelector<HTMLButtonElement>(
          "[data-match-publish]",
        );
        if (!publish) return;
        watch.disconnect();
        done({
          rows: document.querySelectorAll("[data-match-left-row]").length,
          waits: publish.disabled,
        });
      });
      watch.observe(document.body, { childList: true, subtree: true });
    });
    document
      .querySelector<HTMLElement>(
        '[data-labels-job="board-4"] [data-open-card]',
      )!
      .click();
    return first;
  });
  expect(seen.rows).toBeGreaterThan(0);
  expect(seen.waits).toBe(true);
  await expect(page.locator("[data-match-publish]")).toBeEnabled();
  expect(await readsOf(page, "board-s4")).toBe(2);
});

test("an unreadable match offers another try, and never Publish", async ({
  page,
}) => {
  await page.addInitScript(() => {
    (window as unknown as { __labelRefusal: object }).__labelRefusal = {
      read: "This match could not be read.",
    };
  });
  await openHarness(page, harness.origin, []);
  await openCard(page, "board-4");

  await expect(dialog(page)).toContainText("This match could not be read.");
  await expect(page.locator("[data-match-publish]")).toBeDisabled();
  await refuse(page, "none", "");
  await dialog(page)
    .getByRole("button", { name: "Try again" })
    .dispatchEvent("click");
  await expect(page.locator("[data-match-left-row]").first()).toBeVisible();
});

test("details save one field, then read the match again", async ({ page }) => {
  await openHarness(page, harness.origin, []);
  await openCard(page, "board-4");
  await press(page, "[data-match-details-toggle]");
  await expect(page.locator("[data-match-details] > li")).toHaveCount(8);

  await press(page, '[data-match-detail="court"] button');
  await page
    .getByRole("menuitemradio", { name: "Clay" })
    .first()
    .dispatchEvent("click");
  await expect.poll(() => readsOf(page, "board-s4")).toBe(2);
  const [[name, sessionId, fields]] = await writes(page);
  expect([name, sessionId]).toEqual(["saveMatch", "board-s4"]);
  expect(Object.keys(fields as object)).toEqual(["court_type"]);
});

test("Publish waits while a detail saves, whether or not it is refused", async ({
  page,
}) => {
  await openHarness(page, harness.origin, []);
  for (const refusal of ["", "Could not save the match."]) {
    await page.reload();
    await openCard(page, "board-4");
    await press(page, "[data-match-details-toggle]");
    if (refusal) await refuse(page, "saveMatch", refusal);
    await expect(page.locator("[data-match-publish]")).toBeEnabled();
    await press(page, '[data-match-detail="court"] button');
    await page.evaluate(() => {
      const publish = document.querySelector("[data-match-publish]")!;
      new MutationObserver(() => {
        document.body.dataset.publishWaited = "true";
      }).observe(publish, { attributeFilter: ["disabled"] });
    });
    await page
      .getByRole("menuitemradio", { name: "Clay" })
      .first()
      .dispatchEvent("click");
    await expect(page.locator("body[data-publish-waited]")).toBeAttached();
    await expect(page.locator("[data-match-publish]")).toBeEnabled();
  }
});

test("a handed-in match reads only, as its console does", async ({ page }) => {
  await openHarness(page, harness.origin, []);
  await openCard(page, "board-6");
  await press(page, "[data-match-details-toggle]");
  await expect(dialog(page)).toContainText("Reopen the match to change these.");
  await expect(page.locator("[data-match-details] button")).toHaveCount(0);
});

test("a refused save says why in the dialog", async ({ page }) => {
  await openHarness(page, harness.origin, []);
  await openCard(page, "board-4");
  await press(page, "[data-match-details-toggle]");
  await refuse(page, "saveMatch", "Could not save the match.");
  await press(page, '[data-match-detail="court"] button');
  await page
    .getByRole("menuitemradio", { name: "Clay" })
    .first()
    .dispatchEvent("click");
  await expect(dialog(page).getByRole("alert")).toHaveText(
    "Could not save the match.",
  );
});

test("Publish asks once, closes on success and stays open on a refusal", async ({
  page,
}) => {
  await openHarness(page, harness.origin, []);
  await openCard(page, "board-5");
  await expect(dialog(page)).toContainText("Ready to publish");
  await refuse(page, "publish", "Not published: try again.");
  await press(page, "[data-match-publish]");
  const confirm = page.getByRole("alertdialog");
  await confirm
    .getByRole("button", { name: "Publish anyway" })
    .dispatchEvent("click");
  await expect(dialog(page)).toContainText("Not published: try again.");

  await refuse(page, "none", "");
  await press(page, "[data-match-publish]");
  await confirm
    .getByRole("button", { name: "Publish anyway" })
    .dispatchEvent("click");
  await expect(dialog(page)).toHaveCount(0);
  expect((await calls(page)).filter(([name]) => name === "publish")).toEqual([
    ["publish", "board-s5"],
    ["publish", "board-s5"],
  ]);
});

test("a published match reads only, and Mark checked closes it", async ({
  page,
}) => {
  await openHarness(page, harness.origin, []);
  await openCard(page, "board-8");
  await expect(dialog(page)).toContainText("Published by Lena Kovac");
  await expect(page.locator("[data-match-publish]")).toHaveCount(0);
  await press(page, "[data-match-details-toggle]");
  await expect(dialog(page)).toContainText("Reopen the match to change these.");
  await expect(page.locator("[data-match-details] button")).toHaveCount(0);

  await press(page, '[data-match-dialog] [data-labels-check="board-s8"]');
  await expect(dialog(page)).toHaveCount(0);
  expect(await calls(page)).toContainEqual(["check", "board-s8"]);
  // The board reads itself again without the row, and offers one Undo.
  await page.evaluate(() =>
    (window as unknown as { __checkedRow: (id: string) => void }).__checkedRow(
      "board-s8",
    ),
  );
  await press(page, '[data-labels-just-checked="board-s8"] button');
  await expect(page.locator("[data-labels-just-checked]")).toHaveCount(0);
  expect(await calls(page)).toContainEqual(["uncheck", "board-s8"]);
});

test("a card's own controls never open the match", async ({ page }) => {
  await openHarness(page, harness.origin, []);
  await press(page, '[data-labels-assign="board-s4"]');
  await expect(
    page.getByRole("menuitemradio", { name: /Dev Patel/ }),
  ).toContainText("Free");
  await expect(dialog(page)).toHaveCount(0);
  await page
    .getByRole("menuitemradio", { name: /Dev Patel/ })
    .dispatchEvent("click");
  await expect
    .poll(() => writes(page))
    .toEqual([["assign", "board-s4", "dev"]]);
});

test("a labeller's match names nobody and publishes as theirs", async ({
  page,
}) => {
  await openHarness(page, harness.origin, [], "/?labeller");
  await press(page, "[data-open-card]");
  await expect(dialog(page)).toContainText("Your match");
  await expect(page.locator("[data-match-left-row]").first()).toHaveAttribute(
    "href",
    /^\/label\/mine\?point=/,
  );
  const report = dialog(page).getByRole("link", { name: "Player report" });
  await expect(report).toHaveCount(0);

  await press(page, "[data-match-details-toggle]");
  // No event and no date; the score, court and format only read.
  await expect(page.locator("[data-match-details] > li")).toHaveCount(6);
  await expect(page.locator('[data-match-detail="score"] button')).toHaveCount(
    0,
  );
  await expect(dialog(page)).not.toContainText("Okafor");
  await expect(dialog(page)).not.toContainText("Northfield");

  await press(page, "[data-match-publish]");
  await page
    .getByRole("alertdialog")
    .getByRole("button", { name: "Publish", exact: true })
    .dispatchEvent("click");
  await expect(page.locator("[data-label-just-published]")).toContainText(
    "The player can see it now.",
  );
  expect(await calls(page)).toContainEqual(["submit", "mine"]);
});
