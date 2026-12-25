import { expect, test, type Page } from "@playwright/test";

import {
  notesPlace,
  notesWhilePlaying,
  type RoomStackObject,
} from "@/components/dashboard/matches/match-detail/film/film-room-notes";
import { NOTES_ON_STORAGE_KEY } from "@/components/dashboard/matches/match-detail/film/film-room-prefs";

import { NOTE_READ_AFTER_MS } from "@/components/dashboard/matches/match-detail/film/use-read-point-notes";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * A point's notes over the film (`film-room-notes.tsx`): when each is up
 * while the point plays, where they sit in the room's stack, and the bubbles
 * and field in a real browser (`fixtures/film-room-overlays-harness.tsx`).
 */

/** The distinct sets of notes up through a point, in order. */
function through(count: number, duration: number): string[] {
  const steps: string[] = [];
  for (let t = 0; t < duration; t += 0.05) {
    const [from, to] = notesWhilePlaying(count, duration, t);
    const up = Array.from({ length: to - from }, (_, i) => from + i + 1).join();
    if (steps.at(-1) !== up) steps.push(up);
  }
  return steps;
}

test.describe("while the point plays", () => {
  test("three come in one by one, the third pushing the first out", () => {
    expect(through(3, 10)).toEqual(["", "1", "1,2", "2,3", ""]);
  });

  test("never more than two, and none left at the end of any point", () => {
    for (const duration of [1, 2, 3.5, 6, 10, 25, 60])
      for (const count of [1, 2, 3, 5, 12]) {
        const steps = through(count, duration);
        expect(Math.max(...steps.map((s) => s.split(",").length))).toBeLessThan(
          3,
        );
        expect(steps.at(-1), `${count} in ${duration}s`).toBe("");
        // The newest is always among them.
        expect(steps.at(-2)!.split(",").at(-1)).toBe(String(count));
      }
  });

  test("a short point shows only the newest", () => {
    expect(through(5, 3)).toEqual(["", "5", ""]);
    expect(through(5, 6)).toEqual(["", "4", "4,5", ""]);
  });

  test("no notes, nothing", () => {
    expect(through(0, 10)).toEqual([""]);
  });
});

test.describe("where they sit", () => {
  const room = { width: 1280, height: 700 };
  const board: RoomStackObject = {
    anchor: "top-left",
    position: { left: 24, top: 24 },
    size: { width: 236, height: 146 },
  };
  const court: RoomStackObject = {
    anchor: "top-left",
    position: { left: 24, top: 198 },
    size: { width: 168, height: 296 },
  };

  test("under the court, or under the board with the court off", () => {
    expect(notesPlace({ board, court }, room)?.style).toEqual({
      top: 514,
      left: 24,
    });
    expect(notesPlace({ board, court: null }, room)?.style).toEqual({
      top: 190,
      left: 24,
    });
  });

  test("on the right edge of a right column, and above a court at the bottom", () => {
    const right: RoomStackObject = {
      ...board,
      anchor: "top-right",
      position: { left: 1020, top: 58 },
    };
    expect(notesPlace({ board: right, court: null }, room)?.style).toEqual({
      top: 224,
      right: 24,
    });
    const low: RoomStackObject = {
      ...court,
      anchor: "bottom-left",
      position: { left: 24, top: 260 },
    };
    expect(notesPlace({ board, court: low }, room)?.style).toEqual({
      bottom: 460,
      left: 24,
    });
  });

  test("nowhere until the board is measured", () => {
    expect(notesPlace({ board: null, court: null }, room)).toBeNull();
  });
});

test.describe("in the browser", () => {
  let origin: string;
  let close: () => Promise<void>;
  test.beforeAll(async () => {
    ({ origin, close } = await startStyledHarness(
      "tests/fixtures/film-room-overlays-harness.tsx",
    ));
  });
  test.afterAll(async () => {
    await close?.();
  });

  async function open(page: Page): Promise<string[]> {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1320, height: 900 });
    await page.goto(origin);
    await expect(room(page)).toBeVisible();
    return errors;
  }
  const room = (page: Page) => page.getByTestId("notes");
  const bubbles = (page: Page) => room(page).locator("[data-room-note]");
  const field = (page: Page) =>
    room(page).getByRole("textbox", { name: "Add a note" });
  const add = (page: Page) =>
    room(page).getByRole("button", { name: "Add a note" });
  const film = (page: Page, at: Parameters<Window["__film"]>[0]) =>
    page.evaluate((a) => window.__film(a), at);
  const ids = (page: Page) =>
    bubbles(page).evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-room-note")),
    );

  test("a point is read once its notes have been up a moment", async ({
    page,
  }) => {
    await open(page);
    const unread = page.getByTestId("unread");
    await page.waitForTimeout(NOTE_READ_AFTER_MS + 300);
    await expect(unread).toHaveText("1");
    await film(page, { elapsed: 2 });
    await expect(bubbles(page)).not.toHaveCount(0);
    await expect(unread).toHaveText("1");
    await expect(unread).toHaveText("0");
  });

  test("come and go with the point, everyone on the left", async ({ page }) => {
    const errors = await open(page);
    await expect(bubbles(page)).toHaveCount(0);
    await film(page, { elapsed: 1 });
    await expect.poll(() => ids(page)).toEqual(["n1"]);
    await expect(bubbles(page)).toContainText("Giacomo Revelli");
    await film(page, { elapsed: 4 });
    await expect.poll(() => ids(page)).toEqual(["n1", "n2"]);
    // The viewer's own is marked, on the same edge.
    await expect(bubbles(page).nth(1)).toContainText("You");
    await film(page, { elapsed: 7 });
    await expect.poll(() => ids(page)).toEqual(["n2", "n3"]);
    // Out of the way as the film plays: no field.
    await expect(add(page)).toHaveCount(0);
    await film(page, { elapsed: 9.5 });
    await expect.poll(() => ids(page)).toEqual([]);
    expect(errors).toEqual([]);
  });

  test("a press between them is a press on the film", async ({ page }) => {
    await open(page);
    await film(page, { elapsed: 1 });
    const bubble = bubbles(page).first();
    await expect(bubble).toBeVisible();
    const box = (await bubble.boundingBox())!;
    await page.mouse.click(box.x + 60, box.y + 12);
    expect(await page.evaluate(() => window.__filmPressed)).toBe(1);
  });

  test("paused: the newest stay with the button, one more with the court away", async ({
    page,
  }) => {
    await open(page);
    await film(page, { elapsed: 9.5, playing: false });
    await expect.poll(() => ids(page)).toEqual(["n2", "n3"]);
    await expect(field(page)).toHaveCount(0);
    // All of it above the transport.
    const box = (await add(page).boundingBox())!;
    const frame = (await room(page).boundingBox())!;
    expect(box.y + box.height).toBeLessThan(frame.y + frame.height - 60);

    await room(page)
      .getByRole("button", { name: "Show the court — on" })
      .click();
    await expect.poll(() => ids(page)).toEqual(["n1", "n2", "n3"]);
  });

  test("Add a note brings the whole conversation to the middle", async ({
    page,
  }) => {
    await open(page);
    await film(page, { elapsed: 5, playing: false });
    await add(page).click();
    await expect(field(page)).toBeFocused();
    await expect.poll(() => ids(page)).toEqual(["n1", "n2", "n3"]);
    await page.waitForTimeout(500);
    const frame = (await room(page).boundingBox())!;
    const first = (await bubbles(page).first().boundingBox())!;
    const box = (await field(page).boundingBox())!;
    expect(first.x).toBeGreaterThan(frame.x + 300);
    const middle = (first.y + box.y + box.height) / 2 - frame.y;
    expect(Math.abs(middle - (24 + 670) / 2)).toBeLessThan(12);

    // It stays for the next one.
    await field(page).fill("Seen it.");
    await field(page).press("Enter");
    expect(await page.evaluate(() => window.__notesSent)).toEqual([
      "p1: Seen it.",
    ]);
    await expect(field(page)).toHaveValue("");
    await expect(field(page)).toBeFocused();
  });

  test("Escape, a press on the film, or playing sends it back", async ({
    page,
  }) => {
    await open(page);
    // The room's own Escape would leave full screen.
    await page.evaluate(() =>
      window.addEventListener("keydown", (e) => {
        if (e.key === "Escape") document.title = "left";
      }),
    );
    await film(page, { elapsed: 5, playing: false });
    await add(page).click();
    await page.keyboard.press("Escape");
    await expect(field(page)).toHaveCount(0);
    await expect(add(page)).toBeFocused();
    expect(await page.title()).not.toBe("left");
    await expect.poll(() => ids(page)).toEqual(["n2", "n3"]);

    await add(page).click();
    await expect(field(page)).toBeFocused();
    const frame = (await room(page).boundingBox())!;
    await page.mouse.click(frame.x + 1200, frame.y + 60);
    await expect(field(page)).toHaveCount(0);
    expect(await page.evaluate(() => window.__filmPressed)).toBe(0);

    await add(page).click();
    await film(page, { playing: true });
    await expect(field(page)).toHaveCount(0);
    await film(page, { playing: false });
    await expect(add(page)).toBeVisible();
    await expect(field(page)).toHaveCount(0);
  });

  test("one that did not send offers Try again", async ({ page }) => {
    await open(page);
    await film(page, { count: 4, playing: false });
    await expect.poll(() => ids(page)).toEqual(["n3", "n4"]);
    await room(page).getByRole("button", { name: "Try again" }).click();
    expect(await page.evaluate(() => window.__notesResent)).toEqual(["n4"]);
  });

  test("Show notes hides them, and is remembered", async ({ page }) => {
    await open(page);
    await film(page, { playing: false });
    await expect(add(page)).toBeVisible();
    await room(page).getByRole("button", { name: "Show notes — on" }).click();
    await expect(add(page)).toHaveCount(0);
    await expect(bubbles(page)).toHaveCount(0);
    expect(
      await page.evaluate((k) => localStorage.getItem(k), NOTES_ON_STORAGE_KEY),
    ).toBe("0");
    await page.reload();
    await expect(
      room(page).getByRole("button", { name: "Show notes — off" }),
    ).toHaveAttribute("aria-pressed", "false");
  });
});
