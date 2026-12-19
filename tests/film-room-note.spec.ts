import { expect, test, type Page } from "@playwright/test";

import {
  latestStaffNote,
  noteFade,
  noteRest,
  playlistOpeningOf,
  replyCount,
  roomPointNote,
  staffAuthorsOf,
  staffRoleLabel,
  type RoomStackObject,
  readingStep,
  roomPointStarted,
  type RoomReading,
} from "@/components/dashboard/matches/match-detail/film/film-room-note";
import {
  NOTES_ON_STORAGE_KEY,
  parseNotesOn,
} from "@/components/dashboard/matches/match-detail/film/film-room-prefs";
import { nearestRest } from "@/components/dashboard/matches/match-detail/film/use-corner-drag";
import type { NoteAuthorRole, PointNote } from "@/lib/data/point-notes";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * T12: the fullscreen room's playlist opening (board O1a) and a point's note
 * while it plays (board D4), through the real `film-room-note.tsx` — the
 * rules `film-fullscreen.tsx` and `film-tab.tsx` decide by, and the two
 * overlays in a real browser with the app's styles
 * (`fixtures/film-room-note-harness.tsx`).
 */

const note = (
  id: string,
  authorId: string,
  minute: number,
  pointId = "p1",
): PointNote => ({
  id,
  pointId,
  authorId,
  body: id,
  createdAt: `2026-12-15T10:${String(minute).padStart(2, "0")}:00.000Z`,
  editedAt: null,
});

test.describe("rules", () => {
  test("the opening exists only for a playlist with a note", () => {
    const base = {
      id: "pl",
      name: "Dictating with the backhand",
      pointIds: ["a", "b", "c"],
      createdBy: "coach",
    };
    expect(playlistOpeningOf(null, null)).toBeNull();
    expect(playlistOpeningOf({ ...base, note: null }, null)).toBeNull();
    expect(playlistOpeningOf({ ...base, note: "  \n " }, null)).toBeNull();
    expect(playlistOpeningOf({ ...base, note: " Watch it. " }, null)).toEqual({
      id: "pl",
      name: "Dictating with the backhand",
      note: "Watch it.",
      pointCount: 3,
      author: null,
    });
  });

  test("staff are the authors whose role is owner, coach or staff", () => {
    const roles = new Map<string, NoteAuthorRole | null>([
      ["owner", "owner"],
      ["coach", "coach"],
      ["staff", "staff"],
      ["player", "player"],
      ["nobody", null],
    ]);
    expect([...staffAuthorsOf(roles)].sort()).toEqual([
      "coach",
      "owner",
      "staff",
    ]);
    // A failed roles read knows nobody: no note is shown rather than guessed.
    expect(staffAuthorsOf(null).size).toBe(0);
    expect(staffRoleLabel("coach")).toBe("Coach");
    expect(staffRoleLabel("staff")).toBe("Staff");
    expect(staffRoleLabel("owner")).toBe("Owner");
    expect(staffRoleLabel("player")).toBeNull();
    expect(staffRoleLabel(null)).toBeNull();
    expect(staffRoleLabel(undefined)).toBeNull();
  });

  test("the latest staff note, and the notes after it as replies", () => {
    // `coach-new` made no playlist: the role alone makes them staff, and
    // their newer note wins over the older staff note.
    const staff = staffAuthorsOf(
      new Map<string, NoteAuthorRole | null>([
        ["coach", "coach"],
        ["coach-new", "coach"],
        ["player", "player"],
      ]),
    );
    // Out of order on purpose: the rule orders by when each was written.
    const thread = [
      note("reply-2", "player", 4),
      note("older", "coach", 1),
      note("newer", "coach-new", 2),
      note("reply-1", "player", 3),
    ];
    expect(latestStaffNote(thread, staff)).toEqual({
      note: thread[2],
      replies: 2,
    });
    // A player's note is never the one shown.
    expect(latestStaffNote([note("x", "player", 1)], staff)).toBeNull();
    expect(latestStaffNote([], staff)).toBeNull();
    expect(replyCount(1)).toBe("1 reply");
    expect(replyCount(3)).toBe("3 replies");
  });

  test("nothing while the notes load or after a failed read", () => {
    const notes = {
      notes: [note("n", "coach", 1)],
      authors: new Map(),
      viewerId: null,
      staff: new Set(["coach"]),
    };
    expect(roomPointNote({ ...notes, status: "loading" }, "p1")).toBeNull();
    expect(roomPointNote({ ...notes, status: "error" }, "p1")).toBeNull();
    expect(roomPointNote(undefined, "p1")).toBeNull();
    expect(roomPointNote({ ...notes, status: "ready" }, null)).toBeNull();
    expect(roomPointNote({ ...notes, status: "ready" }, "p1")?.body).toBe("n");
  });

  test("a note let go under the court lands in the stack, not the bottom corner", () => {
    const room = { width: 1280, height: 700 };
    const note = { width: 320, height: 80 };
    const stack = {
      board: {
        anchor: "top-left",
        position: { left: 24, top: 24 },
        size: { width: 236, height: 146 },
      } satisfies RoomStackObject,
      court: {
        anchor: "top-left",
        position: { left: 24, top: 198 },
        size: { width: 168, height: 296 },
      } satisfies RoomStackObject,
    };
    const rest = (
      at: Parameters<typeof noteRest>[0],
      self: typeof note,
      size: typeof room,
    ) => noteRest(at, stack, self, size);
    // The top-left corner's landing spot is under the court (24, 514); the
    // bare bottom-left corner is nearer to this drop, and used to win.
    expect(nearestRest({ left: 30, top: 520 }, note, room, rest)).toBe(
      "top-left",
    );
    // Over on the right, an empty corner is still the nearest.
    expect(nearestRest({ left: 930, top: 30 }, note, room, rest)).toBe(
      "top-right",
    );
  });

  test("under the court in the board's column, or under the board with it off", () => {
    const room = { width: 1280, height: 700 };
    const note = { width: 320, height: 80 };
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
    // T2b: board 24 + 146, the court's 28px gap and 296px box, then 20px —
    // on the board's left edge.
    expect(noteRest(null, { board, court }, note, room)).toEqual({
      left: 24,
      top: 514,
    });
    // T2c: the court closed, the note moves up under the board.
    expect(noteRest(null, { board, court: null }, note, room)).toEqual({
      left: 24,
      top: 190,
    });
    // A board in the right column: the note keeps to the column's right edge.
    const right: RoomStackObject = {
      anchor: "top-right",
      position: { left: 1020, top: 58 },
      size: board.size,
    };
    expect(noteRest(null, { board: right, court: null }, note, room)).toEqual({
      left: 936,
      top: 224,
    });
    // A court dragged to a bottom corner: the stack grows up, so the note
    // sits 20px above it.
    const low: RoomStackObject = {
      ...court,
      anchor: "bottom-left",
      position: { left: 24, top: 260 },
    };
    expect(noteRest(null, { board, court: low }, note, room)).toEqual({
      left: 24,
      top: 160,
    });
    // Dropped into the board's corner while the court is elsewhere, it
    // stacks under the board rather than over it.
    expect(noteRest("top-left", { board, court: low }, note, room)).toEqual({
      left: 24,
      top: 190,
    });
    // An empty corner: the note's own, with the board's clearances.
    expect(noteRest("bottom-right", { board, court }, note, room)).toEqual({
      left: 936,
      top: 476,
    });
    // Nothing measured yet: the room's top-left.
    expect(noteRest(null, { board: null, court: null }, note, room)).toEqual({
      left: 24,
      top: 24,
    });
  });

  test("the fade keeps to the note's side and reaches past it", () => {
    const note = { width: 320, height: 80 };
    const room = { width: 1280, height: 700 };
    expect(noteFade({ left: 24, top: 514 }, note, room)).toEqual({
      side: "left",
      width: 520,
    });
    expect(noteFade({ left: 936, top: 58 }, note, room)).toEqual({
      side: "right",
      width: 520,
    });
    // Moved in towards the middle, it widens to keep the note covered.
    expect(noteFade({ left: 300, top: 58 }, note, room)).toEqual({
      side: "left",
      width: 796,
    });
  });

  test("Show notes is on until it is turned off", () => {
    expect(NOTES_ON_STORAGE_KEY).toBe("film-room:notes-on");
    expect(parseNotesOn(null)).toBe(true);
    expect(parseNotesOn("junk")).toBe(true);
    expect(parseNotesOn("1")).toBe(true);
    expect(parseNotesOn("0")).toBe(false);
  });
});

test.describe("the opening when the room opens (roomPointStarted)", () => {
  const listedIds = ["p1", "p2", "p3"];
  test("from the cover, parked on the first point: not started, so the opening shows", () => {
    expect(
      roomPointStarted({
        playing: false,
        activePointId: "p1",
        listedIds,
        coverUp: true,
      }),
    ).toBe(false);
  });
  test("playing, a later point, or no cover: started, straight to the film", () => {
    const base = { activePointId: "p1", listedIds, coverUp: true };
    expect(roomPointStarted({ ...base, playing: true })).toBe(true);
    expect(
      roomPointStarted({ ...base, playing: false, activePointId: "p2" }),
    ).toBe(true);
    expect(roomPointStarted({ ...base, playing: false, coverUp: false })).toBe(
      true,
    );
  });
  test("before any listed point: not started", () => {
    expect(
      roomPointStarted({
        playing: false,
        activePointId: null,
        listedIds,
        coverUp: false,
      }),
    ).toBe(false);
  });
});

test.describe("Read in the room (readingStep)", () => {
  test("one press: the film still reads as playing, then pauses, then plays again", () => {
    // Read pauses and asks at once; the pause event lands a render later.
    const asked: RoomReading = { id: "pl-a", paused: false };
    expect(readingStep(asked, "pl-a", true)).toBe(asked);
    const paused = readingStep(asked, "pl-a", false);
    expect(paused).toEqual({ id: "pl-a", paused: true });
    // Staying paused keeps it; playing again closes it.
    expect(readingStep(paused, "pl-a", false)).toBe(paused);
    expect(readingStep(paused, "pl-a", true)).toBeNull();
  });

  test("another playlist, or none, closes it; nothing asked stays nothing", () => {
    const asked: RoomReading = { id: "pl-a", paused: true };
    expect(readingStep(asked, "pl-b", false)).toBeNull();
    expect(readingStep(asked, null, false)).toBeNull();
    expect(readingStep(null, "pl-a", true)).toBeNull();
  });
});

test.describe("in the browser", () => {
  let origin: string;
  let close: () => Promise<void>;

  test.beforeAll(async () => {
    ({ origin, close } = await startStyledHarness(
      "tests/fixtures/film-room-note-harness.tsx",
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
    await expect(page.getByTestId("opening")).toBeVisible();
    return errors;
  }

  const color = (page: Page, testId: string, selector: string) =>
    page
      .getByTestId(testId)
      .locator(selector)
      .first()
      .evaluate((el) => getComputedStyle(el).color);

  test("the opening: eyebrow, name, note, byline, Play the first point", async ({
    page,
  }) => {
    const errors = await open(page);
    const room = page.getByTestId("opening");
    const opening = room.getByRole("region", { name: "Playlist" });
    await expect(opening).toBeVisible();

    await expect(opening.locator(".eyebrow")).toHaveText("Playlist · 9 points");
    const name = opening.getByRole("heading", {
      name: "Dictating with the backhand",
    });
    await expect(name).toHaveClass(/text-display/);
    expect(
      await name.evaluate((el) => {
        const s = getComputedStyle(el);
        return [s.fontSize, s.fontWeight, s.color];
      }),
    ).toEqual(["30px", "300", "rgb(255, 255, 255)"]);
    await expect(opening).toContainText(
      "Watch how early you take the backhand.",
    );
    // The byline: a 22px avatar, the name, and the role in --on-dark-muted.
    const byline = opening.locator("[data-film-room-byline]");
    await expect(byline).toHaveText("GRGiacomo Revelli· Coach");
    expect(
      await byline
        .locator("span", { hasText: "· Coach" })
        .evaluate((el) => getComputedStyle(el).color),
    ).toBe("rgba(255, 255, 255, 0.5)");
    const avatar = await byline
      .locator("[aria-hidden=true]")
      .first()
      .boundingBox();
    expect(avatar?.width).toBe(22);
    // The note, at 14px in --on-dark-strong.
    const body = opening.locator("p", { hasText: "Watch how early" });
    expect(
      await body.evaluate((el) => {
        const s = getComputedStyle(el);
        return [s.fontSize, s.color];
      }),
    ).toEqual(["14px", "rgba(255, 255, 255, 0.9)"]);

    // The blue primary from advButton(), and the line beside it.
    const play = opening.getByRole("button", { name: "Play the first point" });
    await expect(play).toHaveClass(/bg-\[var\(--blue\)\]/);
    await expect(opening).toContainText("or pick a point from the list");
    expect(
      await color(
        page,
        "opening",
        "span:text('or pick a point from the list')",
      ),
    ).toBe("rgba(255, 255, 255, 0.64)");

    // The dark fade behind it, from the left.
    await expect(room.locator('[data-film-room-fade="opening"]')).toHaveCount(
      1,
    );

    // It goes when a point starts, and a pause does not bring it back.
    await room.getByRole("button", { name: "Start a point" }).click();
    await expect(opening).toHaveCount(0);
    await expect(room.locator("[data-film-room-fade]")).toHaveCount(0);
    await room.getByRole("button", { name: "Pause" }).click();
    await expect(opening).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("Play the first point plays and takes the opening away", async ({
    page,
  }) => {
    const errors = await open(page);
    const room = page.getByTestId("opening-button");
    await room.getByRole("button", { name: "Play the first point" }).click();
    expect(await page.evaluate(() => window.__playedFirst)).toBe(1);
    await expect(room.getByRole("region", { name: "Playlist" })).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("the playlist's line: under the point's note, Read brings the opening back", async ({
    page,
  }) => {
    const errors = await open(page);
    const room = page.getByTestId("playlist-line");
    const note = room.getByRole("region", { name: "Note on this point" });
    const line = note.locator("[data-film-room-playlist-line]");
    await expect(note).toContainText("Early, flat, through the middle.");
    await expect(line).toContainText(
      "Playlist note. Watch how early you take the backhand",
    );
    // One line, never wrapped.
    expect(
      await line.locator("p").evaluate((el) => getComputedStyle(el).whiteSpace),
    ).toBe("nowrap");
    // Read is its own press: no play/pause on the film.
    await line.getByRole("button", { name: "Read the playlist note" }).click();
    expect(await page.evaluate(() => window.__toggledPlay)).toBe(0);
    expect(await page.evaluate(() => window.__readPlaylist)).toBe(1);
    const opening = room.getByRole("region", { name: "Playlist" });
    await expect(opening).toContainText("Dictating with the backhand");
    await opening.getByRole("button", { name: "Back to this point" }).click();
    await expect(opening).toHaveCount(0);
    await expect(line).toBeVisible();
    expect(errors).toEqual([]);
  });

  test("the playlist's line rides alone when the point has no note", async ({
    page,
  }) => {
    await open(page);
    const room = page.getByTestId("playlist-line-alone");
    const note = room.getByRole("region", { name: "Note on this point" });
    await expect(note.locator("[data-film-room-playlist-line]")).toContainText(
      "Playlist note.",
    );
    await expect(note.locator("[data-film-room-note-author]")).toHaveCount(0);
    // "Read" follows the words: the line's text is not stretched to the
    // column's far edge, so a short note keeps Read beside it.
    const line = note.locator("[data-film-room-playlist-line]");
    const spare = await line.locator("p").evaluate((el) => {
      const range = document.createRange();
      range.selectNodeContents(el);
      return (
        el.getBoundingClientRect().width - range.getBoundingClientRect().width
      );
    });
    expect(spare).toBeLessThan(2);
  });

  test("the opening comes in with a fade and an 8px rise, and leaves inert on a fade", async ({
    page,
  }) => {
    await open(page);
    const room = page.getByTestId("opening");
    const animation = (selector: string, scope = room) =>
      scope
        .locator(selector)
        .first()
        .evaluate((el) => getComputedStyle(el).animationName);
    expect(await animation("[data-film-room-opening]")).toBe(
      "room-opening-rise",
    );
    expect(await animation('[data-film-room-fade="opening"]')).toBe("fadeIn");

    const leaving = page.getByTestId("opening-leaving");
    expect(await animation("[data-film-room-opening]", leaving)).toBe(
      "room-opening-out",
    );
    // Kept only for its fade: out of the accessibility tree, no presses.
    await expect(leaving.getByRole("region", { name: "Playlist" })).toHaveCount(
      0,
    );
    expect(
      await leaving
        .locator("[data-film-room-opening]")
        .evaluate((el) => (el as HTMLElement).inert),
    ).toBe(true);
  });

  test("no role, no suffix on the byline", async ({ page }) => {
    await open(page);
    await expect(
      page.getByTestId("opening-no-role").locator("[data-film-room-byline]"),
    ).toHaveText("GRGiacomo Revelli");
  });

  test("a playlist with no note opens as today: no opening", async ({
    page,
  }) => {
    await open(page);
    for (const id of ["opening-no-note", "opening-blank-note"]) {
      const room = page.getByTestId(id);
      await expect(room.getByRole("region", { name: "Playlist" })).toHaveCount(
        0,
      );
      await expect(room.locator("[data-film-room-fade]")).toHaveCount(0);
    }
  });

  test("a point's latest staff note: words, avatar, name, reply count", async ({
    page,
  }) => {
    const errors = await open(page);
    const region = (id: string) =>
      page.getByTestId(id).getByRole("region", { name: "Note on this point" });

    // One reply: the coach's photo at 18px, the name, "· 1 reply".
    const reply = region("note-reply");
    await expect(reply).toContainText("Early, flat, through the middle.");
    const line = reply.locator("[data-film-room-note-author]");
    await expect(line).toHaveText("Giacomo Revelli · 1 reply");
    const photo = line.locator("img");
    await expect(photo).toHaveAttribute("src", /^data:image\/png/);
    expect((await photo.boundingBox())?.width).toBe(18);
    expect(
      await color(
        page,
        "note-reply",
        "[data-film-room-note-author] .text-micro",
      ),
    ).toBe("rgba(255, 255, 255, 0.64)");
    expect(
      await reply
        .locator("[data-film-room-note-author] .text-micro > span")
        .evaluate((el) => getComputedStyle(el).color),
    ).toBe("rgba(255, 255, 255, 0.5)");
    const words = reply.locator("p").first();
    expect(
      await words.evaluate((el) => {
        const s = getComputedStyle(el);
        return [s.fontSize, s.color, s.textShadow !== "none"];
      }),
    ).toEqual(["14px", "rgba(255, 255, 255, 0.9)", true]);
    // Two things only: no label, no date, no link.
    await expect(reply.locator("a, button")).toHaveCount(0);
    await expect(reply.locator("p")).toHaveCount(2);
    await expect(
      page.getByTestId("note-reply").locator('[data-film-room-fade="note"]'),
    ).toHaveCount(1);

    // No replies: initials, the name, and no count at all.
    const quiet = region("note-no-reply").locator(
      "[data-film-room-note-author]",
    );
    await expect(quiet).toHaveText("DMDana Moss");
    await expect(quiet.locator("img")).toHaveCount(0);
    await expect(quiet).not.toContainText("repl");

    // A coach with no playlist, by role alone: their newer note wins over
    // the older staff note, and the reply before it does not count.
    await expect(region("note-newest")).toContainText("Newest thought");
    await expect(region("note-newest")).not.toContainText("Old thought");
    await expect(
      region("note-newest").locator("[data-film-room-note-author]"),
    ).toHaveText("DMDana Moss");

    // The viewer's own staff note reads "You", as on the This point card.
    await expect(
      region("note-mine").locator("[data-film-room-note-author]"),
    ).toHaveText("You · 1 reply");

    // A personal match: its owner's note shows.
    await expect(region("note-personal")).toContainText(
      "My own note on my own match.",
    );
    expect(errors).toEqual([]);
  });

  test("nothing over the film: a player's note, no notes, loading, a failed read", async ({
    page,
  }) => {
    await open(page);
    for (const id of [
      "note-player-only",
      "note-none",
      "note-loading",
      "note-error",
      "note-roles-failed",
    ]) {
      const room = page.getByTestId(id);
      await expect(
        room.getByRole("region", { name: "Note on this point" }),
      ).toHaveCount(0);
      await expect(room.locator("[data-film-room-fade]")).toHaveCount(0);
    }
  });
  /** The note's box inside its room, in the room's own pixels. */
  async function noteBox(page: Page, testId: string) {
    const room = await page.getByTestId(testId).boundingBox();
    const note = await page
      .getByTestId(testId)
      .getByRole("region", { name: "Note on this point" })
      .boundingBox();
    if (!room || !note) return null;
    return {
      left: Math.round(note.x - room.x),
      top: Math.round(note.y - room.y),
      width: Math.round(note.width),
    };
  }

  test("stacks under the court on the board's edge, and moves up when the court is off", async ({
    page,
  }) => {
    const errors = await open(page);
    const room = page.getByTestId("note-stack");
    const region = room.getByRole("region", { name: "Note on this point" });
    await expect(region).toHaveAttribute("data-note-anchor", "follow");
    // T2b: 20px under the court card (24 + 146 + 28 + 296), on the board's
    // left edge.
    await expect
      .poll(() => noteBox(page, "note-stack"))
      .toEqual({
        left: 24,
        top: 514,
        width: 320,
      });
    const court = await room.locator('[data-stack-box="court"]').boundingBox();
    const box = await region.boundingBox();
    expect(Math.round(box!.y - (court!.y + court!.height))).toBe(20);

    // T2c: the court closed, it moves up to sit under the scoreboard.
    await room.getByRole("button", { name: "Show the court — on" }).click();
    await expect(room.locator('[data-stack-box="court"]')).toHaveCount(0);
    await expect
      .poll(() => noteBox(page, "note-stack"))
      .toEqual({
        left: 24,
        top: 190,
        width: 320,
      });
    // And back down under the court when it returns.
    await room.getByRole("button", { name: "Show the court — off" }).click();
    await expect
      .poll(async () => (await noteBox(page, "note-stack"))?.top)
      .toBe(514);
    expect(errors).toEqual([]);
  });

  test("Show notes: beside the court's switch, hides the note, and is remembered", async ({
    page,
  }) => {
    const errors = await open(page);
    const room = page.getByTestId("note-stack");
    const region = room.getByRole("region", { name: "Note on this point" });
    const on = room.getByRole("button", { name: "Show notes — on" });
    await expect(on).toHaveAttribute("aria-pressed", "true");
    // Beside "Show the court", coloured as it is.
    const order = await room
      .locator("button[aria-label]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
    const court = order.indexOf("Show the court — on");
    expect(order[court + 1]).toBe("Show notes — on");
    expect(await on.evaluate((el) => getComputedStyle(el).color)).toBe(
      "rgb(255, 255, 255)",
    );
    // The dark tooltip names it.
    await on.hover();
    await expect(page.getByRole("tooltip")).toContainText("Show notes — on");

    await on.click();
    const off = room.getByRole("button", { name: "Show notes — off" });
    await expect(off).toHaveAttribute("aria-pressed", "false");
    expect(await off.evaluate((el) => getComputedStyle(el).color)).toBe(
      "rgba(255, 255, 255, 0.5)",
    );
    await expect(region).toHaveCount(0);
    await expect(room.locator("[data-film-room-fade]")).toHaveCount(0);
    expect(
      await page.evaluate((k) => localStorage.getItem(k), NOTES_ON_STORAGE_KEY),
    ).toBe("0");

    // Remembered across a visit, as the court's switch is.
    await page.reload();
    await expect(
      room.getByRole("button", { name: "Show notes — off" }),
    ).toBeVisible();
    await expect(region).toHaveCount(0);
    await room.getByRole("button", { name: "Show notes — off" }).click();
    await expect(region).toBeVisible();
    expect(
      await page.evaluate((k) => localStorage.getItem(k), NOTES_ON_STORAGE_KEY),
    ).toBe("1");
    expect(errors).toEqual([]);
  });

  test("moves by keyboard, lands in a corner of its own, and its fade goes with it", async ({
    page,
  }) => {
    const errors = await open(page);
    const room = page.getByTestId("note-stack");
    const region = room.getByRole("region", { name: "Note on this point" });
    const fade = room.locator('[data-film-room-fade="note"]');
    await expect
      .poll(async () => (await noteBox(page, "note-stack"))?.top)
      .toBe(514);
    await expect(fade).toHaveAttribute("data-fade-side", "left");
    await region.focus();

    // One arrow: 8px, held, with a ghost of the landing corner.
    await page.keyboard.press("ArrowRight");
    await expect
      .poll(async () => (await noteBox(page, "note-stack"))?.left)
      .toBe(32);
    await expect(room.locator("[data-film-note-ghost]")).toHaveCount(1);
    // Escape puts it back and remembers nothing.
    await page.keyboard.press("Escape");
    await expect(room.locator("[data-film-note-ghost]")).toHaveCount(0);
    await expect
      .poll(async () => (await noteBox(page, "note-stack"))?.left)
      .toBe(24);
    await expect(region).toHaveAttribute("data-note-anchor", "follow");

    // Shift moves 40 at a time; over to the top right, then Space drops it.
    for (let i = 0; i < 25; i++) await page.keyboard.press("Shift+ArrowRight");
    for (let i = 0; i < 15; i++) await page.keyboard.press("Shift+ArrowUp");
    await page.keyboard.press(" ");
    await expect(region).toHaveAttribute("data-note-anchor", "top-right");
    expect(
      await page.evaluate(() => localStorage.getItem("film-room:note-anchor")),
    ).toBe("top-right");
    // The corner's own spot, clear of the Points trigger: 1280 − 24 − 320.
    await expect
      .poll(() => noteBox(page, "note-stack"))
      .toEqual({
        left: 936,
        top: 58,
        width: 320,
      });
    // The fade moved to the right with it.
    await expect(fade).toHaveAttribute("data-fade-side", "right");
    const fadeBox = await fade.boundingBox();
    const roomBox = await room.boundingBox();
    expect(Math.round(fadeBox!.x + fadeBox!.width)).toBe(
      Math.round(roomBox!.x + roomBox!.width),
    );

    // Remembered: a fresh visit puts it straight there.
    await page.reload();
    await expect(region).toHaveAttribute("data-note-anchor", "top-right");
    await expect
      .poll(async () => (await noteBox(page, "note-stack"))?.left)
      .toBe(936);
    expect(errors).toEqual([]);
  });

  test("a plain click on the note plays or pauses; a drag moves it and does not", async ({
    page,
  }) => {
    const errors = await open(page);
    const room = page.getByTestId("note-stack");
    const region = room.getByRole("region", { name: "Note on this point" });
    await expect
      .poll(async () => (await noteBox(page, "note-stack"))?.top)
      .toBe(514);

    await region.click();
    expect(await page.evaluate(() => window.__toggledPlay)).toBe(1);

    const box = (await region.boundingBox())!;
    await page.mouse.move(box.x + 40, box.y + 10);
    await page.mouse.down();
    await page.mouse.move(box.x + 400, box.y + 10, { steps: 8 });
    await page.mouse.move(box.x + 900, box.y + 10, { steps: 8 });
    await page.mouse.up();
    await expect(region).toHaveAttribute("data-note-anchor", /right$/);
    expect(await page.evaluate(() => window.__toggledPlay)).toBe(1);
    expect(errors).toEqual([]);
  });
});
