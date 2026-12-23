import { expect, test, type Page } from "@playwright/test";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The court card's last line: what its marks mean, and the count beside it.
 * It has 148px, and an empty spacer once took a gap of them, so "Contact" and
 * "Bounce" lost their last letters. Asserted by what stands on the line, not
 * by its width: this page has no Inter, and another font measures otherwise.
 */
let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/film-court-key-harness.tsx",
  ));
});
test.afterAll(async () => {
  await close?.();
});

const line = (page: Page, card: string) =>
  page.getByTestId(card).locator("section > div").last().locator("> *");

test("the words and the count, and nothing empty between them", async ({
  page,
}) => {
  await page.goto(origin);
  await expect(line(page, "point")).toHaveText([
    "Contact",
    "Bounce",
    "9 shots",
  ]);
  await expect(line(page, "long")).toHaveText([
    "Contact",
    "Bounce",
    "24 shots",
  ]);
  await expect(line(page, "match")).toHaveText([
    "Reid",
    "Alvarez",
    "114 points",
  ]);
});

test("between points no mark is drawn, so none is explained", async ({
  page,
}) => {
  await page.goto(origin);
  await expect(line(page, "between")).toHaveText(["Not started"]);
});

test("a name too long ends in an ellipsis, and the count is whole", async ({
  page,
}) => {
  await page.goto(origin);
  const [name, , count] = await line(page, "names").all();
  const word = name.getByText("Fernandez-Lopez");
  await expect(word).toHaveCSS("text-overflow", "ellipsis");
  expect(await word.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(
    true,
  );
  expect(await count.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(
    true,
  );
});
