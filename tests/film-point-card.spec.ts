import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";
import { glides } from "./fixtures/glides";

/**
 * The "This point" card (Cj 2026-12-25): a point with its notes as a chat, and
 * an open playlist's cover with its main idea. The real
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
  page.getByRole("region", { name: /^(This (point|playlist)|All points)$/ });
const cover = (page: Page) => card(page).locator("[data-cover]");
const field = (page: Page) => card(page).locator("[data-note-field] textarea");
const send = (page: Page) =>
  card(page).getByRole("button", { name: "Send note" });
const notes = (page: Page) => card(page).locator("[data-note]");
const play = (page: Page) =>
  card(page).getByRole("button", { name: "Play the first point" });
const idea = (page: Page) => card(page).locator("[data-main-idea]");
const ideaField = (page: Page) =>
  idea(page).getByRole("textbox", { name: "Main idea" });
const saveIdea = (page: Page) => action(page, "Save the main idea");
const action = (page: Page, name: string) =>
  idea(page).getByRole("button", { name, exact: true });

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

  test("Enter sends at once, Shift+Enter breaks the line, and the arrow sends too", async ({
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
    await expect(field(page)).toBeFocused();
    expect(await page.evaluate(() => window.__notesSent)).toEqual([
      "Shoulders turned\nearly.",
    ]);
    await field(page).fill("Again.");
    await send(page).click();
    await expect(field(page)).toHaveValue("");
    await expect(field(page)).toBeFocused();
    expect(await page.evaluate(() => window.__notesSent.at(-1))).toBe("Again.");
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
  test("its name, what was won, Play and the main idea; Play turns it into the point", async ({
    page,
  }) => {
    const errors = await open(page, "?pl=pl-noted&opened=1");
    await expect(
      cover(page).getByRole("heading", { name: "Backhand through the middle" }),
    ).toBeVisible();
    await expect(cover(page).locator("header")).toContainText(
      /Kim won \d of 4/,
    );
    await expect(idea(page)).toContainText(NOTE_TEXT);
    // Signed above the words.
    const by = idea(page).locator("[data-main-idea-by]");
    await expect(by).toContainText("Gia Revelli");
    expect((await by.boundingBox())!.y).toBeLessThan(
      (await idea(page).getByText(NOTE_TEXT).boundingBox())!.y,
    );
    // Talk about points is on the points: there is no chat here.
    await expect(field(page)).toHaveCount(0);
    await expect(notes(page)).toHaveCount(0);
    // The box fills the card.
    const box = (await idea(page).boundingBox())!;
    const whole = (await card(page).boundingBox())!;
    expect(whole.y + whole.height - (box.y + box.height)).toBeLessThan(20);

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

  test("Edit turns the box white around words that do not move", async ({
    page,
  }) => {
    await open(page, "?pl=pl-noted&opened=1");
    // Past the card's entrance, which draws it slightly off its place.
    await page.waitForFunction(() =>
      document.getAnimations().every((a) => a.playState !== "running"),
    );
    const before = (await idea(page).boundingBox())!;
    const words = (await idea(page).getByText(NOTE_TEXT).boundingBox())!;
    await action(page, "Edit the main idea").click();
    await expect(ideaField(page)).toBeFocused();
    await expect(ideaField(page)).toHaveValue(NOTE_TEXT);
    expect(await idea(page).boundingBox()).toEqual(before);
    const typed = (await ideaField(page).boundingBox())!;
    expect([typed.x, typed.y, typed.width]).toEqual([
      words.x,
      words.y,
      words.width,
    ]);
    await ideaField(page).press("Escape");
    await expect(ideaField(page)).toHaveCount(0);
    await expect(idea(page)).toContainText(NOTE_TEXT);

    // Refused: the box is back with the words.
    await action(page, "Edit the main idea").click();
    await ideaField(page).fill("Take the ball early.");
    await ideaField(page).press("Enter");
    await expect(idea(page)).toHaveAttribute("data-main-idea", "written");
    await settle(page, "refuse");
    await expect(idea(page).getByRole("alert")).toHaveText(
      "That didn’t save. Try again.",
    );
    await expect(ideaField(page)).toHaveValue("Take the ball early.");
    await action(page, "Save").click();
    await settle(page, "ok");
    await expect(idea(page)).toContainText("Take the ball early.");
    await expect(idea(page).getByRole("status")).toHaveText("Saved");
    expect(await lastWrite(page)).toMatchObject({
      table: "match_playlists",
      op: "update",
      payload: { note: "Take the ball early." },
    });
  });

  test("nothing written: staff get the empty field, saved with Enter", async ({
    page,
  }) => {
    await open(page, "?pl=pl-empty&playing=0");
    await expect(cover(page).locator("header")).toContainText("0 points");
    await expect(play(page)).toHaveCount(0);
    await expect(ideaField(page)).toHaveAttribute(
      "placeholder",
      "What is the main idea?",
    );
    await expect(idea(page).getByRole("button")).toHaveCount(0);

    // Nothing to delete, and nothing to save until there are words.
    await idea(page).click({ position: { x: 200, y: 140 } });
    await expect(ideaField(page)).toBeFocused();
    await expect(action(page, "Delete the main idea")).toHaveCount(0);
    await expect(idea(page).getByRole("button")).toHaveCount(0);
    await ideaField(page).press("Shift+Enter");
    await ideaField(page).fill("Every approach\nbehind a deep ball.");
    await ideaField(page).press("Enter");
    await expect(idea(page)).toHaveAttribute("data-main-idea", "written");
    await settle(page, "ok");
    await expect(idea(page)).toContainText("Gia Revelli");
    expect(await lastWrite(page)).toMatchObject({
      table: "match_playlists",
      op: "update",
      payload: { note: "Every approach\nbehind a deep ball." },
    });
  });

  test("the empty field is one line that grows, and scrolls inside the card", async ({
    page,
  }) => {
    await open(page, "?pl=pl-blank&opened=1");
    const height = async () => (await ideaField(page).boundingBox())!.height;
    const one = await height();
    const card = (await cover(page).boundingBox())!.height;
    // To the pixel a point's note field, which is 40px with its border.
    expect(one).toBe(40);
    await ideaField(page).fill("One\nTwo\nThree");
    expect(await height()).toBeGreaterThan(one * 1.8);
    await ideaField(page).fill("A line of it.\n".repeat(30));
    expect((await cover(page).boundingBox())!.height).toBeCloseTo(card, 1);
    await expect(async () => {
      const box = (await idea(page).boundingBox())!;
      const save = (await saveIdea(page).boundingBox())!;
      expect(save.y + save.height).toBeLessThanOrEqual(
        box.y + box.height + 0.5,
      );
    }).toPass({ timeout: 2000 });
  });

  test("the field is a point's note field: it stands still, and glides for a refusal", async ({
    page,
  }) => {
    await open(page, "?pl=pl-blank&opened=1");
    const still = await glides(ideaField(page), async () => {
      await ideaField(page).click();
      await ideaField(page).fill("Half a thought");
    });
    expect(still.to).toBe(still.from);
    expect(still.between).toEqual([]);

    await saveIdea(page).click();
    await settle(page, "refuse");
    await expect(idea(page).getByRole("alert")).toBeVisible();
    const clear = async () => {
      await ideaField(page).fill("");
      await ideaField(page).blur();
    };
    const down = await glides(ideaField(page), clear);
    expect(down.from).toBeLessThan(still.from);
    expect(down.to).toBeCloseTo(still.from, 0);
    expect(down.between.length).toBeGreaterThan(1);
  });

  test("leaving the empty field leaves the question; words stay", async ({
    page,
  }) => {
    await open(page, "?pl=pl-blank&opened=1");
    await ideaField(page).click();
    await expect(idea(page)).toHaveAttribute("data-main-idea", "editing");
    await ideaField(page).blur();
    await expect(idea(page)).toHaveAttribute("data-main-idea", "empty");
    await ideaField(page).fill("Half a thought");
    await ideaField(page).blur();
    await expect(ideaField(page)).toHaveValue("Half a thought");
    await expect(saveIdea(page)).toBeVisible();
    await ideaField(page).press("Escape");
    await expect(ideaField(page)).toHaveValue("Half a thought");
  });

  test("words not saved are there when the cover comes back", async ({
    page,
  }) => {
    await open(page, "?idea=&playing=0");
    const play = (id: string | null) =>
      page.evaluate((point) => window.__playPoint(point), id);
    const point = await page.evaluate(() => window.__cardPointId);
    await ideaField(page).fill("Half a thought");
    await play(point);
    await expect(idea(page)).toHaveCount(0);
    await play(null);
    await expect(ideaField(page)).toHaveValue("Half a thought");

    // Refused while the cover was away: the words come back, and say so.
    await saveIdea(page).click();
    await play(point);
    await settle(page, "refuse");
    await play(null);
    await expect(ideaField(page)).toHaveValue("Half a thought");
    await expect(idea(page).getByRole("alert")).toContainText("didn’t save");
    await ideaField(page).fill("");
    await ideaField(page).blur();
    await play(point);
    await play(null);
    await expect(ideaField(page)).toHaveValue("");
  });

  test("Delete is only in the open box, and a refusal brings the words back", async ({
    page,
  }) => {
    await open(page, "?pl=pl-noted&opened=1");
    await expect(action(page, "Delete the main idea")).toHaveCount(0);
    await action(page, "Edit the main idea").click();
    await action(page, "Delete the main idea").click();
    await expect(idea(page)).toHaveAttribute("data-main-idea", "empty");
    await settle(page, "refuse");
    await expect(ideaField(page)).toHaveValue(NOTE_TEXT);
    await action(page, "Delete the main idea").click();
    await settle(page, "ok");
    await expect(idea(page)).toHaveAttribute("data-main-idea", "empty");
    await expect(ideaField(page)).toHaveValue("");
  });

  test("a long one scrolls under the name and Edit, and its last line clears the fade", async ({
    page,
  }) => {
    await open(page, "?pl=pl-long&opened=1");
    const box = (await idea(page).boundingBox())!;
    const foot = (await idea(page)
      .locator("[data-main-idea-foot]")
      .boundingBox())!;
    expect(foot.y + foot.height).toBeLessThan(box.y + box.height);
    await expect(idea(page).locator("[data-main-idea-by]")).toBeInViewport();
    const scroller = idea(page).locator("[data-main-idea-scroll]");
    const clear = await scroller.evaluate((el) => {
      if (el.scrollHeight <= el.clientHeight) return null;
      el.scrollTop = el.scrollHeight;
      const words = el.querySelector("p")!.getBoundingClientRect();
      return el.getBoundingClientRect().bottom - words.bottom;
    });
    expect(clear).toBeGreaterThanOrEqual(19.5);
  });

  test("a player reads it, or that it is not there yet, and writes nothing", async ({
    page,
  }) => {
    await open(page, "?role=player&pl=pl-noted&opened=1");
    await expect(idea(page)).toContainText("Gia Revelli");
    await expect(idea(page).getByRole("button")).toHaveCount(0);
    await expect(ideaField(page)).toHaveCount(0);

    await open(page, "?role=player&pl=pl-blank&opened=1");
    await expect(idea(page)).toHaveText(
      "Your coach hasn’t added a main idea yet.When they do, you’ll read it here before you watch.",
    );
    await expect(ideaField(page)).toHaveCount(0);
  });

  test("names that did not load leave the words, unsigned", async ({
    page,
  }) => {
    await open(page, "?role=player&pl=pl-noted&opened=1&peopleFail=1");
    await expect(idea(page)).toContainText(NOTE_TEXT);
    await expect(idea(page).getByRole("status")).toHaveCount(0);
    await expect(idea(page)).not.toContainText("Gia Revelli");
  });
});

test.describe("All points' cover", () => {
  test("the whole match's idea, in the same box; Play turns it into the point", async ({
    page,
  }) => {
    const errors = await open(page, "?playing=0&idea=Return+crosscourt.");
    await expect(cover(page).getByRole("heading")).toHaveText("All points");
    await expect(cover(page).locator("header")).toContainText(/Kim won \d+ of/);
    await expect(idea(page)).toContainText("Return crosscourt.");
    await expect(idea(page)).toContainText("Gia Revelli");
    await action(page, "Edit the main idea").click();
    await ideaField(page).fill("Return deep.");
    await ideaField(page).press("Enter");
    await settle(page, "ok");
    expect(await lastWrite(page)).toMatchObject({
      table: "match_main_ideas",
      op: "upsert",
      payload: { body: "Return deep." },
    });
    await play(page).click();
    await expect(cover(page)).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("a player reads it, or that it is not there yet", async ({ page }) => {
    await open(page, "?playing=0&role=player&idea=Return+crosscourt.");
    await expect(idea(page)).toContainText("Return crosscourt.");
    await expect(idea(page).getByRole("button")).toHaveCount(0);
    await open(page, "?playing=0&role=player&idea=");
    await expect(idea(page)).toContainText(
      "Your coach hasn’t added a main idea yet.",
    );
    await expect(ideaField(page)).toHaveCount(0);
  });
});

test("a team's match opened from another workspace: the role on its team decides", async ({
  page,
}) => {
  await open(page, "?from=personal&role=player&pl=pl-noted&opened=1");
  await expect(idea(page)).toContainText(NOTE_TEXT);
  await expect(idea(page).getByRole("button")).toHaveCount(0);
  await open(page, "?from=personal&pl=pl-noted&opened=1");
  await expect(action(page, "Edit the main idea")).toBeVisible();
  // Staff of the team they are in, a player on the match's.
  await open(page, "?from=team-2&role=player&pl=pl-noted&opened=1");
  await expect(idea(page)).toContainText(NOTE_TEXT);
  await expect(idea(page).getByRole("button")).toHaveCount(0);
  // Staff of their own team, and not on the match's.
  await open(page, "?from=outside&pl=pl-noted&opened=1");
  await expect(idea(page)).toContainText(NOTE_TEXT);
  await expect(idea(page).getByRole("button")).toHaveCount(0);
});
