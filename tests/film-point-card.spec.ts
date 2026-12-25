import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The "This point" card (Cj 2026-12-25): a point with its notes as a chat, and
 * an open playlist's cover with its message and the replies to it. The real
 * `FilmPointCard` under the real report, playlists and playlist-notes
 * providers (`fixtures/film-point-card-harness.tsx`); playlist writes are held
 * by the mock client until the spec settles them.
 */

let origin: string;
let close: () => Promise<void>;

test.beforeAll(async () => {
  ({ origin, close } = await startStyledHarness(
    "tests/fixtures/film-point-card-harness.tsx",
    {
      alias: {
        "@/lib/supabase/client$": resolve(
          "tests/fixtures/match-playlists-client-browser-mock.ts",
        ),
      },
    },
  ));
});

test.afterAll(async () => {
  await close?.();
});

const NOTE_TEXT =
  "Watch how early you take the backhand when you hit through the middle.";

async function open(page: Page, query = ""): Promise<string[]> {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.setViewportSize({ width: 1280, height: 900 });
  await page.goto(`${origin}/${query}`);
  await expect(card(page)).toBeVisible();
  return errors;
}

const card = (page: Page) =>
  page.getByRole("region", { name: /^This (point|playlist)$/ });
const cover = (page: Page) => card(page).locator("[data-playlist-cover]");
const field = (page: Page) => card(page).locator("[data-note-field] textarea");
const send = (page: Page) => card(page).getByRole("button", { name: "Send" });
const notes = (page: Page) => card(page).locator("[data-note]");
const play = (page: Page) =>
  card(page).getByRole("button", { name: "Play the first point" });
const editMessage = (page: Page) =>
  card(page).getByRole("button", { name: "Edit this message" });

async function settle(page: Page, outcome: "ok" | "refuse"): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.__playlistsQueued()))
    .toBe(1);
  await page.evaluate((o) => window.__playlistsSettle(o), outcome);
  await expect
    .poll(() => page.evaluate(() => window.__playlistsQueued()))
    .toBe(0);
}

const lastWrite = (page: Page) =>
  page.evaluate(() => window.__playlistsSent().at(-1));

/** The field stays on the card's foot, whatever the chat holds. */
async function expectFieldAtFoot(page: Page) {
  const cardBox = (await card(page).boundingBox())!;
  const box = (await card(page).locator("[data-note-field]").boundingBox())!;
  expect(cardBox.y + cardBox.height - (box.y + box.height)).toBeLessThan(20);
}

test.describe("a point", () => {
  test("its result and score, the icons beside, and nothing else in the header", async ({
    page,
  }) => {
    const errors = await open(page);
    const header = card(page).locator("header");
    await expect(header).toContainText(/ · \d+ shots?$/);
    expect(
      await header
        .locator("button")
        .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label"))),
    ).toEqual([
      "Bookmark this point",
      "Add to playlist",
      "Copy link to this point",
    ]);
    await expect(card(page).locator(".eyebrow")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("notes as a chat: theirs named on the left, yours bare on the right", async ({
    page,
  }) => {
    await open(page);
    await expect(notes(page)).toHaveCount(2);
    const [mine, theirs] = [notes(page).nth(0), notes(page).nth(1)];
    await expect(mine).toHaveAttribute("data-note", "mine");
    await expect(theirs).toHaveAttribute("data-note", "theirs");
    await expect(theirs).toContainText(/Jordan Avery · /);
    await expect(mine).not.toContainText("Gia Revelli");

    const chat = (await card(page).locator("[data-notes-list]").boundingBox())!;
    const right = (await mine.locator("[data-note-bubble]").boundingBox())!;
    const left = (await theirs.locator("[data-note-bubble]").boundingBox())!;
    expect(chat.x + chat.width - (right.x + right.width)).toBeLessThan(2);
    expect(left.x - chat.x).toBe(32);
    // The bubble is as wide as its words.
    expect(left.width).toBeLessThan(chat.width / 2);
    await expectFieldAtFoot(page);
  });

  test("Enter sends at once, Shift+Enter breaks the line, Send comes with words", async ({
    page,
  }) => {
    await open(page);
    await expect(send(page)).toHaveCount(0);
    await field(page).fill("Shoulders turned");
    await expect(send(page)).toBeVisible();
    await field(page).press("Shift+Enter");
    await field(page).pressSequentially("early.");
    await field(page).press("Enter");
    await expect(field(page)).toHaveValue("");
    await expect(send(page)).toHaveCount(0);
    await expect(field(page)).toBeFocused();
    expect(await page.evaluate(() => window.__notesSent)).toEqual([
      "Shoulders turned\nearly.",
    ]);
    await expect(notes(page).last()).toContainText("Sent");
  });

  test("a bubble ends where its lines do, with no strip beside them", async ({
    page,
  }) => {
    await open(page);
    await field(page).fill(
      "Tendency to return down the line with the backhand. Loses most points due to errors and gives control to the opponent, so take it early and go crosscourt",
    );
    await field(page).press("Enter");
    const gaps = () =>
      notes(page)
        .last()
        .locator("[data-note-bubble]")
        .evaluate((bubble) => {
          const range = document.createRange();
          range.selectNodeContents(bubble.querySelector("span.block")!);
          const box = bubble.getBoundingClientRect();
          const lines = [...range.getClientRects()];
          const pad = lines[0].left - box.left;
          const gap = (line: DOMRect) => box.right - line.right - pad;
          return {
            lines: new Set(lines.map((line) => Math.round(line.top))).size,
            longest: Math.min(...lines.map(gap)),
            last: gap(lines.at(-1)!),
          };
        });
    // Past the slide in, which draws it slightly small.
    await expect.poll(async () => (await gaps()).longest).toBeLessThan(5);
    const { lines, last } = await gaps();
    expect(lines).toBeGreaterThan(1);
    // The last line is of a length with the rest, not one word on its own.
    expect(last).toBeLessThan(90);
  });

  test("a note that did not send says only Try again", async ({ page }) => {
    await open(page, "?state=empty");
    await field(page).fill("fail");
    await field(page).press("Enter");
    await expect(notes(page)).toHaveText("You: failTry again");
    await notes(page).getByRole("button", { name: "Try again" }).click();
    expect(await page.evaluate(() => window.__notesResent)).toEqual(["fail"]);
  });

  test("no notes: only the field, and not a word about it", async ({
    page,
  }) => {
    await open(page, "?state=empty");
    await expect(field(page)).toHaveAttribute("placeholder", "Add a note…");
    await expect(card(page)).not.toContainText(/no notes/i);
    await expectFieldAtFoot(page);
    const box = (await card(page).locator("[data-note-field]").boundingBox())!;
    expect(box.height).toBe(40);
    // The card is no smaller for being empty.
    expect((await card(page).boundingBox())!.height).toBe(380);
  });

  test("older notes fold behind one line, and it folds them again", async ({
    page,
  }) => {
    await open(page, "?state=long");
    await expect(notes(page)).toHaveCount(3);
    const line = card(page).locator("[data-earlier-notes]");
    await expect(line).toContainText("4 earlier notes");
    await line.click();
    await expect(notes(page)).toHaveCount(7);
    await expect(line).toHaveText("Hide earlier notes");
    // The chat scrolls; the header and the field do not.
    await card(page)
      .locator("[data-card-scroll]")
      .evaluate((el) => el.scrollTo(0, el.scrollHeight));
    await expect(card(page).locator("header")).toBeInViewport();
    await expectFieldAtFoot(page);
    await line.click();
    await expect(notes(page)).toHaveCount(3);
  });

  test("who has seen your newest note, by name on hover", async ({ page }) => {
    await open(page);
    const seen = card(page).locator("[data-seen-by]");
    await expect(seen).toHaveCount(1);
    await expect(notes(page).first().locator("[data-seen-by]")).toHaveCount(1);
    await seen.hover();
    await expect(page.getByRole("tooltip")).toHaveText(
      "Seen by Jordan and Dana",
    );
  });

  test("your own note can be deleted; staff can delete anyone's", async ({
    page,
  }) => {
    await open(page, "?role=player");
    // The coach's has no menu for a player.
    await expect(notes(page).first().getByRole("button")).toHaveCount(0);
    const own = notes(page).last();
    await own.hover();
    await own.getByRole("button", { name: "Note options" }).click();
    await page.getByRole("menuitem", { name: "Delete note" }).click();
    await expect(notes(page)).toHaveCount(1);

    await open(page);
    await notes(page).last().hover();
    await notes(page)
      .last()
      .getByRole("button", { name: "Note options" })
      .click();
    await page.getByRole("menuitem", { name: "Delete note" }).click();
    await expect(notes(page)).toHaveCount(1);
  });

  test("the chat keeps its loading and error states", async ({ page }) => {
    await open(page, "?state=loading");
    await expect(
      card(page).getByRole("status", { name: "Loading notes" }),
    ).toBeVisible();
    await open(page, "?state=error");
    await expect(card(page)).toContainText("Notes didn’t load.");
    await card(page).getByRole("button", { name: "Try again" }).click();
    expect(await page.evaluate(() => window.__notesRetried)).toBe(1);
  });

  test("Copy link answers with a tick, and starts over on the next point", async ({
    page,
  }) => {
    await open(page);
    await page.evaluate(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: async () => {} },
        configurable: true,
      }),
    );
    const copy = card(page).getByRole("button", {
      name: "Copy link to this point",
    });
    await copy.click();
    await expect(copy).toHaveAttribute("data-copied", "");
    await expect(copy).not.toHaveAttribute("data-copied");
    await copy.click();
    await expect(copy).toHaveAttribute("data-copied", "");
    await page.evaluate(() => window.__playPoint(window.__otherPointId));
    await expect(copy).not.toHaveAttribute("data-copied", { timeout: 700 });
  });

  test("a writer's photo is drawn with the note, never after it", async ({
    page,
  }) => {
    await open(page, "?photo=1&role=player");
    const photo = card(page).locator("[data-notes-list] img").first();
    await expect(photo).toHaveAttribute("loading", "eager");
    await expect(photo).toHaveAttribute("decoding", "sync");
  });
});

test.describe("a playlist's cover", () => {
  test("its name, its points and Play, over its message; Play turns it into the point", async ({
    page,
  }) => {
    const errors = await open(page, "?pl=pl-noted&opened=1");
    await expect(
      cover(page).getByRole("heading", { name: "Backhand through the middle" }),
    ).toBeVisible();
    // Counted as what the player won them out of.
    await expect(cover(page).locator("header")).toContainText(
      /Kim won \d of 4/,
    );
    // One writer: no pictures beside Play.
    await expect(cover(page).locator("[data-cover-people]")).toHaveCount(0);
    await expect(notes(page)).toHaveCount(1);
    await expect(notes(page)).toContainText(NOTE_TEXT);
    await expect(field(page)).toHaveAttribute("placeholder", "Reply…");
    await expectFieldAtFoot(page);

    await play(page).click();
    await expect(cover(page)).toHaveCount(0);
    await expect(card(page)).toHaveAttribute(
      "data-point-id",
      await page.evaluate(() => window.__firstPointId),
    );
    await expect(field(page)).toHaveAttribute("placeholder", "Add a note…");
    expect(errors).toEqual([]);
  });

  test("another point under the playhead takes the card back to points", async ({
    page,
  }) => {
    await open(page, "?pl=pl-noted&opened=1");
    await expect(cover(page)).toBeVisible();
    await page.evaluate(() => window.__playPoint(window.__otherPointId));
    await expect(cover(page)).toHaveCount(0);
  });

  test("replies under the message, everyone's pictures beside Play", async ({
    page,
  }) => {
    await open(page, "?pl=pl-chat&opened=1");
    await expect(cover(page).locator("[data-cover-people]")).toHaveAttribute(
      "data-cover-people",
      "3",
    );
    await expect(notes(page)).toHaveCount(3);
    await card(page).locator("[data-earlier-notes]").click();
    await expect(notes(page)).toHaveCount(6);
    await expect(notes(page).first()).toContainText(NOTE_TEXT);
    // Seen is under the newest of the viewer's own.
    await expect(notes(page).last().locator("[data-seen-by]")).toHaveCount(1);
    await expect(card(page).locator("[data-seen-by]")).toHaveCount(1);
  });

  test("a player replies at once; the database names it after", async ({
    page,
  }) => {
    await open(page, "?role=player&pl=pl-noted&opened=1");
    await expect(notes(page)).toContainText("Gia Revelli");
    await expect(editMessage(page)).toHaveCount(0);
    await field(page).fill("On it.");
    await field(page).press("Enter");
    await expect(notes(page).last()).toContainText("On it.");
    await expect(notes(page).last()).toHaveAttribute(
      "data-delivery",
      "sending",
    );
    await settle(page, "refuse");
    await expect(notes(page).last()).toContainText("Try again");
    await notes(page).last().getByRole("button", { name: "Try again" }).click();
    await settle(page, "ok");
    await expect(notes(page).last()).toContainText("Sent");
    await expect(notes(page)).toHaveCount(2);
    expect(await lastWrite(page)).toMatchObject({
      table: "match_playlist_notes",
      op: "insert",
      payload: { playlist_id: "pl-noted", body: "On it." },
    });
  });

  test("nothing written: staff write the message players read first", async ({
    page,
  }) => {
    await open(page, "?pl=pl-empty&playing=0");
    await expect(cover(page).locator("header")).toContainText("0 points");
    await expect(play(page)).toHaveCount(0);
    await expect(card(page)).not.toContainText(/no (message|notes)/i);
    await expect(field(page)).toHaveAttribute(
      "placeholder",
      "Write a message for your players…",
    );
    await field(page).fill("Every approach behind a deep ball.");
    await field(page).press("Enter");
    await expect(notes(page)).toContainText("Every approach");
    await settle(page, "ok");
    expect(await lastWrite(page)).toMatchObject({
      table: "match_playlists",
      op: "update",
      payload: { note: "Every approach behind a deep ball." },
    });
    // The next one is a reply.
    await expect(field(page)).toHaveAttribute("placeholder", "Reply…");
    await field(page).fill("And watch the split step.");
    await field(page).press("Enter");
    await settle(page, "ok");
    expect((await lastWrite(page))?.table).toBe("match_playlist_notes");
  });

  test("nothing written: a player's is a reply like any other", async ({
    page,
  }) => {
    await open(page, "?role=player&pl=pl-blank&opened=1");
    await expect(field(page)).toHaveAttribute(
      "placeholder",
      "Write a message…",
    );
    await field(page).fill("Which one first?");
    await field(page).press("Enter");
    await settle(page, "ok");
    expect((await lastWrite(page))?.table).toBe("match_playlist_notes");
  });

  test("Edit turns the message into its box, in place", async ({ page }) => {
    await open(page, "?pl=pl-noted&opened=1");
    // Only a bubble coming back from its box settles; one just read does not.
    await expect(card(page).locator(".note-edit-out")).toHaveCount(0);
    await editMessage(page).click();
    const box = card(page).getByRole("textbox", { name: "Edit this message" });
    await expect(box).toBeFocused();
    await expect(box).toHaveValue(NOTE_TEXT);
    // The field at the foot steps out of the way.
    await expect(field(page)).toHaveCount(0);
    await box.press("Escape");
    await expect(notes(page)).toContainText(NOTE_TEXT);
    await expect(card(page).locator(".note-edit-out")).toHaveCount(1);
    await expect(field(page)).toBeVisible();

    // Refused: the box is back with the words.
    await editMessage(page).click();
    await box.fill("Take the ball early.");
    await box.press("Enter");
    await settle(page, "refuse");
    await expect(card(page).getByRole("alert")).toHaveText(
      "That didn’t save. Try again.",
    );
    await expect(box).toHaveValue("Take the ball early.");
    await card(page).getByRole("button", { name: "Save" }).click();
    await settle(page, "ok");
    await expect(box).toHaveCount(0);
    await expect(notes(page)).toContainText("Take the ball early.");
    await expect(notes(page)).toContainText("Saved");
    expect(await lastWrite(page)).toMatchObject({
      table: "match_playlists",
      op: "update",
      payload: { note: "Take the ball early." },
    });
  });

  test("replies that did not load say so, and load on Try again", async ({
    page,
  }) => {
    await open(page, "?pl=pl-chat&opened=1&repliesFail=1");
    await expect(card(page)).toContainText("Notes didn’t load.");
    // The message came with the playlist, so it is still there.
    await expect(notes(page)).toHaveCount(1);
    await page.evaluate(() => {
      window.__repliesFail = false;
    });
    await card(page).getByRole("button", { name: "Try again" }).click();
    await expect(notes(page)).toHaveCount(3);
  });
});
