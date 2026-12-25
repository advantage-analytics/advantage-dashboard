import { expect, test, type Page } from "@playwright/test";

import {
  playlistOpeningOf,
  roomPointStarted,
  staffRoleLabel,
} from "@/components/dashboard/matches/match-detail/film/film-room-opening";
import {
  NOTES_ON_STORAGE_KEY,
  parseNotesOn,
} from "@/components/dashboard/matches/match-detail/film/film-room-prefs";

import { startStyledHarness } from "./fixtures/viz-styled-harness-server";

/**
 * The fullscreen room's playlist opening (board O1a), through the real
 * `film-room-opening.tsx`: the rules `film-fullscreen.tsx` and `film-tab.tsx`
 * decide by, and the overlay in a real browser with the app's styles
 * (`fixtures/film-room-overlays-harness.tsx`). A point's own notes are
 * `film-room-notes.spec.ts`.
 */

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

  test("only staff have a role on the byline", () => {
    expect(staffRoleLabel("coach")).toBe("Coach");
    expect(staffRoleLabel("staff")).toBe("Staff");
    expect(staffRoleLabel("owner")).toBe("Owner");
    expect(staffRoleLabel("player")).toBeNull();
    expect(staffRoleLabel(null)).toBeNull();
    expect(staffRoleLabel(undefined)).toBeNull();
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
  test("from the cover, parked on its point: not started, so the opening shows", () => {
    expect(
      roomPointStarted({
        playing: false,
        activePointId: "p1",
        listedIds,
        coverPointId: "p1",
      }),
    ).toBe(false);
  });
  test("playing, another point, or no cover: started, straight to the film", () => {
    const base = { activePointId: "p1", listedIds, coverPointId: "p1" };
    expect(roomPointStarted({ ...base, playing: true })).toBe(true);
    expect(
      roomPointStarted({ ...base, playing: false, activePointId: "p2" }),
    ).toBe(true);
    expect(
      roomPointStarted({ ...base, playing: false, coverPointId: null }),
    ).toBe(true);
  });
  test("before any listed point: not started", () => {
    expect(
      roomPointStarted({
        playing: false,
        activePointId: null,
        listedIds,
        coverPointId: null,
      }),
    ).toBe(false);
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
});
