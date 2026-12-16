import { expect, test, type Page } from "@playwright/test";

import {
  latestStaffNote,
  playlistOpeningOf,
  replyCount,
  roomNoteSlot,
  roomPointNote,
  staffAuthorsOf,
  staffRoleLabel,
} from "@/components/dashboard/matches/match-detail/film/film-room-note";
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

  test("under the court in the board's column, or under the board with it off", () => {
    const board = {
      anchor: "top-left" as const,
      position: { left: 24, top: 24 },
      size: { width: 236, height: 146 },
    };
    // Board 24 + 146, the court's 28px gap and 296px box, then 20px.
    expect(roomNoteSlot(board, 296)).toEqual({ left: 24, top: 514 });
    expect(roomNoteSlot(board, null)).toEqual({ left: 24, top: 190 });
    expect(roomNoteSlot({ ...board, anchor: "top-right" }, 296)).toEqual({
      left: 24,
      top: 24,
    });
    expect(roomNoteSlot(null, 296)).toEqual({ left: 24, top: 24 });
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
});
