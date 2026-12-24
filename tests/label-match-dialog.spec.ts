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
  // Reading is all it did.
  expect(await calls(page)).toEqual([["read", "board-s4"]]);
  expect(errors).toEqual([]);
  expect(await boundaryErrors(page)).toEqual([]);
});

test("an unreadable match offers another try, and never Publish", async ({
  page,
}) => {
  await openHarness(page, harness.origin, []);
  await refuse(page, "read", "This match could not be read.");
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
  await expect
    .poll(async () => (await calls(page)).map(([name]) => name))
    .toEqual(["read", "saveMatch", "read"]);
  expect((await calls(page))[1][1]).toBe("board-s4");
  expect(Object.keys((await calls(page))[1][2] as object)).toEqual([
    "court_type",
  ]);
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
  await expect.poll(() => calls(page)).toEqual([["assign", "board-s4", "dev"]]);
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
