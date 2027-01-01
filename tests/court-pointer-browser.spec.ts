import { expect, test } from "@playwright/test";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The analysts' court pointer: a ring for the hit or a dot for the landing with
 * four short lines around it, in place of the system's plus, centred on the spot a click saves.
 */
let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/court-pointer-harness.tsx",
  ));
});

test.afterAll(async () => {
  await close?.();
});

test("the court's pointer is the mark's own shape, with no plus over it", async ({
  page,
}) => {
  await page.goto(origin);
  const court = page.locator("[data-clean-court]");
  const circle = page.locator("[data-clean-court-pointer]");
  const cursor = () => court.evaluate((el) => getComputedStyle(el).cursor);
  const end = () => circle.getAttribute("data-clean-court-pointer");
  const box = (await court.boundingBox())!;
  const spot = (x: number, y: number) =>
    [box.x + box.width * x, box.y + box.height * y] as const;

  // One half is the hit, the other the landing, and Shift swaps them.
  await page.mouse.move(...spot(0.4, 0.8));
  await expect(circle).toHaveCount(1);
  expect(await cursor()).toBe("none");
  const near = await end();
  await page.keyboard.down("Shift");
  await expect.poll(end).not.toBe(near);
  await page.keyboard.up("Shift");
  await expect.poll(end).toBe(near);
  await page.mouse.move(...spot(0.4, 0.2));
  await expect.poll(end).not.toBe(near);

  // Centred on the pointer.
  const [x, y] = spot(0.4, 0.2);
  const at = (await circle.boundingBox())!;
  expect(Math.abs(at.x + at.width / 2 - x)).toBeLessThan(1);
  expect(Math.abs(at.y + at.height / 2 - y)).toBeLessThan(1);

  // Held down, the mark itself follows; let go, the circle is back without
  // waiting for the mouse to move, and its word comes with the next move.
  await page.mouse.down();
  await expect(circle).toHaveCount(0);
  expect(await cursor()).toBe("none");
  await page.mouse.up();
  await expect(circle).toHaveCount(1);
  expect(await cursor()).toBe("none");
  const hover = page.locator("[data-clean-court-hover]");
  await expect(hover).toHaveText("");
  await page.mouse.move(x + 20, y);
  await expect(hover).not.toHaveText("");

  // Off the court it is gone, and a press let go out there leaves none behind.
  await page.mouse.down();
  await page.mouse.move(box.x + box.width + 40, y);
  await page.mouse.up();
  await expect(circle).toHaveCount(0);
});
