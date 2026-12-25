import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * T11: the rebuilt "This point" card (the card row, boards 3d and 3e),
 * through the real `FilmPointCard` under the real report and playlists
 * providers, beside the real filter strip and joined to it by the film
 * tab's own `usePlaylistNoteRequest` (`fixtures/film-point-card-harness.tsx`).
 * Playlist writes are held by the mock client until the spec settles them.
 *
 * Four states — a thread, no notes, a long thread, the playlist note — and
 * the note's edit and save, for staff and for a player.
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

const card = (page: Page) => page.getByRole("region", { name: "This point" });
const counter = (page: Page) => card(page).locator(".mono").first();
const composer = (page: Page) =>
  card(page).getByRole("textbox", { name: "Add a note on this point" });
const send = (page: Page) => card(page).getByRole("button", { name: "Send" });
const noteField = (page: Page) =>
  card(page).getByRole("textbox", { name: "Playlist note" });
const editButton = (page: Page) =>
  card(page).getByRole("button", { name: "Edit playlist note" });
// The card's own strip while a point plays (A), and its Read.
const strip = (page: Page) => card(page).locator("[data-playlist-note-strip]");
const readNote = (page: Page) =>
  card(page).getByRole("button", { name: "Read the playlist note" });
const cover = (page: Page) => card(page).locator("[data-playlist-cover]");
const playFirst = (page: Page) =>
  card(page).getByRole("button", { name: "Play the first point" });

async function settle(page: Page, outcome: "ok" | "refuse"): Promise<void> {
  await expect
    .poll(() => page.evaluate(() => window.__playlistsQueued()))
    .toBe(1);
  await page.evaluate((o) => window.__playlistsSettle(o), outcome);
  await expect
    .poll(() => page.evaluate(() => window.__playlistsQueued()))
    .toBe(0);
}

async function box(page: Page, selector: string) {
  const b = await card(page).locator(selector).first().boundingBox();
  if (!b) throw new Error(`${selector} has no box`);
  return b;
}

test("thread: fixed header, the point, the notes and the reply field at the foot", async ({
  page,
}) => {
  const errors = await open(page);
  const c = card(page);

  // Header: the eyebrow, the icons, the count with its stepper.
  await expect(c.getByText("This point", { exact: true })).toBeVisible();
  const labels = await c
    .locator("button[aria-label]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
  expect(labels.slice(0, 5)).toEqual([
    "Bookmark this point",
    "Add to playlist",
    "Copy link to this point",
    "Previous point",
    "Next point",
  ]);
  await expect(counter(page)).toHaveText("4 / 8");

  // The thread: avatar, name · date, body; the viewer's own reads "You".
  const list = c.locator("[data-notes-list]");
  await expect(list).toContainText("You · ");
  await expect(list).toContainText("Jordan Avery · ");
  await expect(list).toContainText("This is the one to copy.");

  // The reply field is the card's last row, pinned to its foot.
  await expect(composer(page)).toHaveAttribute("placeholder", "Reply…");
  const cardBox = (await c.boundingBox())!;
  const form = await box(page, "form");
  expect(cardBox.y + cardBox.height - (form.y + form.height)).toBeLessThan(20);

  // Send waits for words, then posts through the notes thread.
  await expect(send(page)).toBeDisabled();
  await composer(page).fill("Shoulders turned early on this one.");
  await expect(send(page)).toBeEnabled();
  await send(page).click();
  await expect(composer(page)).toHaveValue("");
  await expect(list).toContainText("Shoulders turned early on this one.");
  expect(await page.evaluate(() => window.__notesSent)).toEqual([
    "Shoulders turned early on this one.",
  ]);
  expect(errors).toEqual([]);
});

test("empty: one quiet line and the field asks for the first note", async ({
  page,
}) => {
  await open(page, "?state=empty");
  await expect(card(page)).toContainText("No notes on this point yet.");
  await expect(composer(page)).toHaveAttribute(
    "placeholder",
    "Add a note on this point…",
  );
  await expect(send(page)).toBeDisabled();
});

test("long thread: older notes fold away and the card's body scrolls as one", async ({
  page,
}) => {
  await open(page, "?state=long");
  const list = card(page).locator("[data-notes-list]");
  const body = card(page).locator("[data-card-scroll]");
  const more = card(page).getByRole("button", {
    name: "Show 4 earlier notes",
  });
  await expect(more).toBeVisible();
  await expect(list).not.toContainText("Watch the take-back here.");
  await expect(list).toContainText("Got it. Will film a few tomorrow.");

  await more.click();
  await expect(more).toHaveCount(0);
  await expect(list).toContainText("Watch the take-back here.");
  // Seven notes overflow the card: the point and its notes scroll together
  // under the pinned header, and the field stays put.
  const scrolls = await body.evaluate(
    (el) => el.scrollHeight > el.clientHeight + 1,
  );
  expect(scrolls).toBe(true);
  await body.evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await expect(list).toContainText("Got it. Will film a few tomorrow.");
  await expect(
    card(page).getByRole("button", { name: "Next point" }),
  ).toBeInViewport();
  await expect(composer(page)).toBeInViewport();
  const cardBox = (await card(page).boundingBox())!;
  const form = await box(page, "form");
  expect(cardBox.y + cardBox.height - (form.y + form.height)).toBeLessThan(20);
});

test("the thread keeps its loading and error states", async ({ page }) => {
  await open(page, "?state=loading");
  await expect(
    card(page).getByRole("status", { name: "Loading notes" }),
  ).toBeVisible();

  await open(page, "?state=error");
  await expect(card(page)).toContainText("Notes didn’t load.");
  await card(page).getByRole("button", { name: "Try again" }).click();
  expect(await page.evaluate(() => window.__notesRetried)).toBe(1);
});

test("the cover before a point plays: name, facts, the note, the first point and Play", async ({
  page,
}) => {
  const errors = await open(page, "?pl=pl-noted&playing=0");
  const c = card(page);
  await expect(counter(page)).toHaveText("– / 4");
  await expect(c.locator(".eyebrow").first()).toHaveText("Playlist");
  // The header keeps its glyphs, inert until a point plays.
  for (const name of [
    "Bookmark this point",
    "Add to playlist",
    "Copy link to this point",
  ])
    await expect(c.getByRole("button", { name })).toBeDisabled();
  await expect(
    cover(page).getByRole("heading", { name: "Backhand through the middle" }),
  ).toBeVisible();
  await expect(cover(page)).toContainText("4 points · Shown to players");
  const entry = c.locator("[data-playlist-note]");
  await expect(entry).toContainText("You · Playlist note");
  await expect(entry).toContainText(NOTE_TEXT);
  await expect(editButton(page)).toHaveText("Edit");
  // The first point it will play, beside the one primary action.
  await expect(c.locator("[data-playlist-first-point]")).toBeVisible();
  // No composer on the cover: replies belong to points.
  await expect(composer(page)).toHaveCount(0);
  await expect(c).not.toContainText("No point playing");

  await playFirst(page).click();
  await expect(counter(page)).toHaveText("1 / 4");
  await expect(cover(page)).toHaveCount(0);
  await expect(c.locator(".eyebrow").first()).toHaveText("This point");
  await expect(composer(page)).toBeVisible();
  // The cover folds into the strip over the point.
  await expect(strip(page)).toContainText(`Playlist note. ${NOTE_TEXT}`);
  expect(errors).toEqual([]);
});

test("opening a playlist cues its first point and shows the cover over it", async ({
  page,
}) => {
  await open(page, "?pl=pl-noted&opened=1");
  await expect(counter(page)).toHaveText("1 / 4");
  await expect(cover(page)).toBeVisible();
  await expect(strip(page)).toHaveCount(0);
  // The next point takes the card back to the point, strip on top.
  await page.evaluate(() => window.__playPoint(window.__otherPointId));
  await expect(cover(page)).toHaveCount(0);
  await expect(strip(page)).toBeVisible();
});

test("staff edit the note and save it through the playlists context", async ({
  page,
}) => {
  await open(page, "?pl=pl-noted&playing=0");
  await editButton(page).click();

  await expect(noteField(page)).toBeFocused();
  await expect(noteField(page)).toHaveValue(NOTE_TEXT);
  await expect(card(page)).toContainText(
    "Players read this first, before any point plays.",
  );
  await expect(
    card(page).getByRole("button", { name: "Cancel" }),
  ).toBeVisible();

  // Cancel leaves the note as it was.
  await noteField(page).fill("Thrown away");
  await card(page).getByRole("button", { name: "Cancel" }).click();
  await expect(card(page).locator("[data-playlist-note]")).toContainText(
    NOTE_TEXT,
  );

  // A refused save keeps the field and its words, and says so.
  await editButton(page).click();
  await noteField(page).fill("Take the ball early when you come forward.");
  await card(page).getByRole("button", { name: "Save note" }).click();
  await settle(page, "refuse");
  await expect(card(page).getByRole("alert")).toHaveText(
    "The note didn’t save. Try again.",
  );
  await expect(noteField(page)).toHaveValue(
    "Take the ball early when you come forward.",
  );

  // Saved: one update on match_playlists, and the card reads the new note.
  await card(page).getByRole("button", { name: "Save note" }).click();
  await settle(page, "ok");
  await expect(noteField(page)).toHaveCount(0);
  await expect(card(page).locator("[data-playlist-note]")).toContainText(
    "Take the ball early when you come forward.",
  );
  const sent = await page.evaluate(() => window.__playlistsSent());
  expect(sent.at(-1)).toMatchObject({
    table: "match_playlists",
    op: "update",
    payload: { note: "Take the ball early when you come forward." },
  });
});

test("no note yet: staff get Add a note, and saving it shows the note", async ({
  page,
}) => {
  await open(page, "?pl=pl-empty&playing=0");
  const c = card(page);
  await expect(counter(page)).toHaveText("– / –");
  await expect(cover(page)).toContainText("0 points · Shown to players");
  await expect(c).toContainText(
    "No note yet. Say what players should watch for.",
  );
  // No points: nothing to play first.
  await expect(c.locator("[data-playlist-first-point]")).toHaveCount(0);
  await c.getByRole("button", { name: "Add a note" }).click();
  await expect(noteField(page)).toHaveValue("");
  await noteField(page).fill("Every approach behind a deep ball.");
  await c.getByRole("button", { name: "Save note" }).click();
  await settle(page, "ok");
  await expect(c.locator("[data-playlist-note]")).toContainText(
    "Every approach behind a deep ball.",
  );
  await expect(c).not.toContainText("No note yet.");
});

test("a player reads the note with no Edit, and still replies on a point", async ({
  page,
}) => {
  await open(page, "?role=player&pl=pl-noted&playing=0");
  const entry = card(page).locator("[data-playlist-note]");
  // The coach wrote it: their name, not "You".
  await expect(entry).toContainText("Gia Revelli · Playlist note");
  await expect(entry).toContainText(NOTE_TEXT);
  // Players are not told who sees it.
  await expect(cover(page)).not.toContainText("Shown to players");
  await expect(editButton(page)).toHaveCount(0);
  await expect(card(page).getByRole("button", { name: "Edit" })).toHaveCount(0);

  await playFirst(page).click();
  await page.evaluate(() => window.__playPoint(window.__cardPointId));
  // The strip: the note to read, nothing to add.
  await expect(strip(page)).toContainText("Playlist note.");
  await expect(
    strip(page).getByRole("button", { name: "Add a note" }),
  ).toHaveCount(0);
  await composer(page).fill("Late again here.");
  await send(page).click();
  await expect(card(page).locator("[data-notes-list]")).toContainText(
    "Late again here.",
  );
});

test("a player in a playlist with no note sees the ordinary card and no strip action", async ({
  page,
}) => {
  await open(page, "?role=player&pl=pl-blank&playing=0");
  await expect(card(page)).toContainText("No point playing");
  await expect(card(page)).not.toContainText("No playlist note yet");
  await expect(
    card(page).getByRole("button", { name: "Add a note" }),
  ).toHaveCount(0);
  await expect(cover(page)).toHaveCount(0);
  // Playing, no strip either: nothing to read and nothing to write.
  await page.evaluate(() => window.__playPoint(window.__cardPointId));
  await expect(strip(page)).toHaveCount(0);
});

test("the strip's Read brings the cover back over a playing point", async ({
  page,
}) => {
  await open(page, "?pl=pl-noted");
  await expect(counter(page)).toHaveText("4 / 4");
  await expect(cover(page)).toHaveCount(0);
  await expect(strip(page)).toContainText(`Playlist note. ${NOTE_TEXT}`);

  await readNote(page).click();
  await expect(cover(page)).toContainText(NOTE_TEXT);
  // Read over a point: the way back to it, not the first point.
  await expect(card(page).locator("[data-playlist-first-point]")).toHaveCount(
    0,
  );
  await expect(composer(page)).toHaveCount(0);
  await card(page).getByRole("button", { name: "Back to this point" }).click();
  await expect(cover(page)).toHaveCount(0);
  await expect(counter(page)).toHaveText("4 / 4");

  // Another point playing returns the card to it.
  await readNote(page).click();
  await page.evaluate(() => window.__playPoint(window.__otherPointId));
  await expect(cover(page)).toHaveCount(0);
  await expect(counter(page)).toHaveText("3 / 4");
  // Coming back to the point read on shows the point, not the cover again.
  await page.evaluate(() => window.__playPoint(window.__cardPointId));
  await expect(counter(page)).toHaveText("4 / 4");
  await expect(cover(page)).toHaveCount(0);

  // Editing holds the note while the film moves on.
  await readNote(page).click();
  await editButton(page).click();
  await page.evaluate(() => window.__playPoint(window.__firstPointId));
  await expect(noteField(page)).toBeVisible();
  await card(page).getByRole("button", { name: "Cancel" }).click();
  await expect(cover(page)).toHaveCount(0);
  await expect(counter(page)).toHaveText("1 / 4");
});

test("a playlist with no note: staff get None yet and Add a note on the strip", async ({
  page,
}) => {
  await open(page, "?pl=pl-blank");
  await expect(strip(page)).toContainText("Playlist note. None yet.");
  await strip(page).getByRole("button", { name: "Add a note" }).click();
  await expect(noteField(page)).toBeFocused();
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
  await expect(card(page).getByRole("status")).toHaveText("Link copied");
  await expect(copy).not.toHaveAttribute("data-copied");
  await copy.click();
  await expect(copy).toHaveAttribute("data-copied", "");
  await card(page).getByRole("button", { name: "Next point" }).click();
  await expect(copy).not.toHaveAttribute("data-copied", { timeout: 700 });
});

test("a writer's photo is drawn with the note, never after it", async ({
  page,
}) => {
  await open(page, "?photo=1");
  const photo = card(page).locator("[data-notes-list] img").first();
  await expect(photo).toHaveAttribute("loading", "eager");
  await expect(photo).toHaveAttribute("decoding", "sync");

  await open(page, "?photo=1&pl=pl-noted&opened=1");
  await expect(cover(page).locator("img")).toHaveAttribute("loading", "eager");
});
