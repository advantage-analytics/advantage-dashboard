import { expect, test, type Page } from "@playwright/test";
import { resolve } from "node:path";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader, marker } from "./fixtures/vm-modules";
import { startStyledHarness } from "./fixtures/viz-styled-harness-server";
import {
  sharedNotesByPoint,
  sharedPlaylistsForReport,
} from "../src/lib/data/match-share-format";
import {
  sharedDefaultView,
  sharedReportViews,
} from "../src/components/dashboard/matches/match-detail/report-view";

/**
 * The Video view with no video.
 *
 * `FilmTab` reads `meta.readOnly` off `useOptionalMatchReport()` and hands it
 * to the empty state, which keeps its sentence and drops its offer. A
 * SwingVision import has no offer for anyone: film cannot be added to one.
 * The room's own write paths are the browser spec's
 * (`film-playback-refresh.spec.ts`), which always mounts the tab WITH a video.
 *
 * Rendered offline through `fixtures/vm-modules`: the real `FilmTab` with
 * the room's modules stubbed (they never render here — `video` is null) and
 * the report context answering a chosen `readOnly`.
 */

const FILM_TAB =
  "src/components/dashboard/matches/match-detail/film/film-tab.tsx";
const MATCH_ID = "11111111-1111-4111-8111-111111111111";

const linkStub = ({
  href,
  children,
  ...rest
}: React.PropsWithChildren<{ href: string }>) =>
  React.createElement("a", { href, ...rest }, children);

function render(opts: {
  readOnly: boolean;
  sourceProvider?: string | null;
}): string {
  const report = {
    state: {},
    actions: { selectView: () => {} },
    meta: { readOnly: opts.readOnly, playbackEndpoint: null },
  };
  const loader = createLoader({
    markUnknown: true,
    stubs: {
      "next/dynamic": () => marker("dynamic"),
      "next/navigation": {
        useSearchParams: () => new URLSearchParams(),
        useRouter: () => ({ refresh: () => {} }),
        usePathname: () => "/",
      },
      "next/link": linkStub,
      "@/lib/supabase/client": { createClient: () => ({}) },
      "@/components/dashboard/matches/match-data-provider": {
        useMatchData: () => ({
          match: {
            id: MATCH_ID,
            sourceProvider: opts.sourceProvider ?? null,
          },
          points: [],
          pointsRef: { current: [] },
          setPoints: () => {},
        }),
      },
      "@/components/dashboard/matches/match-detail/match-report-context": {
        useOptionalMatchReport: () => report,
        useMatchReport: () => report,
      },
      // The room and its hooks: never reached with `video` null, so a marker
      // for each is enough to let the module load.
      "@/components/dashboard/matches/match-detail/film/film-player": {
        FilmPlayer: marker("FilmPlayer"),
      },
      "@/components/dashboard/matches/match-detail/film/point-list": {
        PointList: marker("PointList"),
      },
      "@/components/dashboard/matches/match-detail/film/film-point-card": {
        FilmPointCard: marker("FilmPointCard"),
      },
      "@/components/dashboard/matches/match-detail/film/film-filter-strip": {
        FilmFilterStrip: marker("FilmFilterStrip"),
      },
      "@/components/dashboard/matches/match-detail/film/use-attachment-playback":
        { useAttachmentPlayback: () => ({}) },
      "@/components/dashboard/matches/match-detail/use-match-sides": {
        useMatchSides: () => ({}),
      },
      "@/components/dashboard/matches/match-detail/film-head-context": {
        usePublishFilmHead: () => {},
      },
      "@/components/dashboard/matches/match-detail/film-cut-context": {
        usePendingFilmCut: () => null,
      },
      "@/components/dashboard/matches/match-detail/match-filters/provider": {
        useMatchFilters: () => ({}),
      },
      "@/components/dashboard/matches/match-detail/match-filters/filter-rail": {
        FilterRailProvider: ({ children }: React.PropsWithChildren) => children,
      },
    },
  });
  const { FilmTab } = loader.load(FILM_TAB) as {
    FilmTab: React.ComponentType<{
      video: null;
      unit: "ft";
    }>;
  };
  return renderToStaticMarkup(
    React.createElement(FilmTab, { video: null, unit: "ft" }),
  );
}

const OFFERS = [
  'data-testid="film-action-add"',
  "Add video",
  "Import from SwingVision",
  "/dashboard/matches/new",
];

test("the empty state offers Add video on a match that is not an import, and nothing under readOnly", () => {
  for (const sourceProvider of [null, "splitstep"]) {
    const live = render({ readOnly: false, sourceProvider });
    expect(live, String(sourceProvider)).toContain(
      'data-testid="film-action-add"',
    );

    const readOnly = render({ readOnly: true, sourceProvider });
    expect(readOnly, String(sourceProvider)).toMatch(
      /<h2[^>]*>No video for this match<\/h2>/,
    );
    for (const offer of OFFERS)
      expect(readOnly, `${sourceProvider}: ${offer}`).not.toContain(offer);
  }
});

test("a SwingVision import says where its statistics came from and offers nothing", () => {
  for (const readOnly of [false, true]) {
    const html = render({ readOnly, sourceProvider: "swing-vision" });
    expect(html).toMatch(/<h2[^>]*>No video for this match<\/h2>/);
    expect(html).toContain("The statistics came from a SwingVision export.");
    for (const offer of OFFERS)
      expect(html, `${readOnly}: ${offer}`).not.toContain(offer);
  }
});

/* ── The share link's Video view (T19, board 9) ──────────────────────────── */

test("a link's views: Statistics only when the link carries it, and where it opens", () => {
  const all = { statistics: true, visualizations: true, video: true };
  expect(sharedReportViews(all)).toEqual(["statistics", "shots", "film"]);
  expect(sharedDefaultView(sharedReportViews(all))).toBe("statistics");

  const off = { ...all, statistics: false };
  expect(sharedReportViews(off)).toEqual(["shots", "film"]);
  expect(sharedDefaultView(sharedReportViews(off))).toBe("film");
  expect(sharedDefaultView(sharedReportViews({ ...off, video: false }))).toBe(
    "shots",
  );
  // Nothing left: the page draws its unavailable pane.
  expect(
    sharedReportViews({
      statistics: false,
      visualizations: false,
      video: false,
    }),
  ).toEqual([]);
  expect(sharedDefaultView([])).toBeNull();
});

test("a link's notes group by point, carry no viewer, and a nameless writer prints as Staff", () => {
  const grouped = sharedNotesByPoint([
    {
      id: "n1",
      pointId: "p1",
      body: "First",
      createdAt: "2026-11-25T12:00:00.000Z",
      author: { name: "Giacomo Revelli", initials: "GR", avatarUrl: null },
    },
    {
      id: "n2",
      pointId: "p1",
      body: "Second",
      createdAt: "2026-11-26T12:00:00.000Z",
      author: { name: null, initials: "?", avatarUrl: null },
    },
  ]);
  expect(grouped.byPoint.get("p1")?.map((n) => n.body)).toEqual([
    "First",
    "Second",
  ]);
  expect(grouped.byPoint.has("p2")).toBe(false);
  expect(grouped.authors.get("n1")?.name).toBe("Giacomo Revelli");
  expect(grouped.authors.get("n2")?.name).toBe("Staff");

  const [playlist] = sharedPlaylistsForReport("m1", [
    { id: "pl", name: "Backhand", note: null, pointIds: ["p1"] },
  ]);
  expect(playlist).toMatchObject({
    id: "pl",
    matchId: "m1",
    visibleToPlayers: true,
    createdBy: null,
    pointIds: ["p1"],
  });
});

test.describe("the share link's Video view in a browser", () => {
  let origin: string;
  let close: () => Promise<void>;

  test.beforeAll(async () => {
    ({ origin, close } = await startStyledHarness(
      "tests/fixtures/shared-link-film-harness.tsx",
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

  async function open(page: Page, query = ""): Promise<string[]> {
    const errors: string[] = [];
    page.on("pageerror", (error) => errors.push(error.message));
    await page.setViewportSize({ width: 1280, height: 900 });
    await page.goto(`${origin}/${query}`);
    await expect(page.getByTestId("rail")).toBeVisible();
    return errors;
  }

  const rail = (page: Page) => page.getByTestId("rail");
  const card = (page: Page) => page.getByRole("region", { name: "This point" });

  test("?pl= opens the playlist: rows under Video, no eye, menu or New playlist", async ({
    page,
  }) => {
    const errors = await open(page, "?tab=film&pl=pl-shared");
    await expect(page.getByTestId("open-playlist")).toHaveText(
      "Dictating with the backhand",
    );
    const rows = rail(page).locator("[data-playlist-rows]");
    await expect(rows).toContainText("All points");
    const row = rows.locator('[data-playlist-row="pl-shared"]');
    await expect(row).toContainText("Dictating with the backhand");
    await expect(row).toContainText("3");
    await expect(
      row.locator('[data-playlist-choose][aria-current="true"]'),
    ).toHaveCount(1);
    await expect(rail(page).locator("[data-playlist-eye]")).toHaveCount(0);
    await expect(rail(page).locator("[data-playlist-menu]")).toHaveCount(0);
    await expect(
      rail(page).getByRole("button", { name: "New playlist" }),
    ).toHaveCount(0);
    await expect(rail(page)).not.toContainText("Players always get");
    // The card counts the playlist: the playing point is its second.
    await expect(card(page).locator(".mono").first()).toHaveText("2 / 3");
    expect(new URL(page.url()).searchParams.get("pl")).toBe("pl-shared");

    // All points and back again, as on the dashboard.
    await rows.getByRole("button", { name: /All points/ }).click();
    await expect(page.getByTestId("open-playlist")).toHaveText("All points");
    await expect
      .poll(() => new URL(page.url()).searchParams.get("pl"))
      .toBe(null);
    await row.locator("[data-playlist-choose]").click();
    await expect(page.getByTestId("open-playlist")).toHaveText(
      "Dictating with the backhand",
    );
    expect(errors).toEqual([]);
  });

  test("a playlist that is gone or hidden opens the normal link view", async ({
    page,
  }) => {
    // A hidden playlist never reaches the link (`sharedPlaylists`), so its id
    // reads exactly like a deleted one's.
    for (const id of ["pl-deleted", "pl-hidden"]) {
      const errors = await open(page, `?tab=film&pl=${id}`);
      await expect(page.getByTestId("open-playlist")).toHaveText("All points");
      await expect(page.getByTestId("pane")).toHaveAttribute(
        "data-view",
        "film",
      );
      await expect
        .poll(() => new URL(page.url()).searchParams.get("pl"))
        .toBe(null);
      await expect(
        rail(page).locator('[data-playlist-choose][aria-current="true"]'),
      ).toContainText("All points");
      await expect(card(page).locator(".mono").first()).toHaveText(`2 / ${8}`);
      expect(errors, id).toEqual([]);
    }
  });

  test("the card reads the coach's note: no reply box, no Add to playlist, no Edit, no bookmark", async ({
    page,
  }) => {
    const errors = await open(page, "?tab=film&pl=pl-shared");
    const c = card(page);
    await expect(c).toContainText("Giacomo Revelli");
    await expect(c).toContainText(
      "Early, flat, through the middle. This is the one to copy.",
    );
    await expect(c.locator("form")).toHaveCount(0);
    await expect(c.getByRole("textbox")).toHaveCount(0);
    await expect(c.getByRole("button", { name: "Send" })).toHaveCount(0);
    for (const name of [
      "Add to playlist",
      "Edit playlist note",
      "Bookmark this point",
      "Copy link to this point",
      "Note actions",
    ])
      await expect(c.getByRole("button", { name }), name).toHaveCount(0);
    // Only the stepper is left in the header (board 9), and the playlist
    // note's strip offers Read, which only reads.
    const labels = await c
      .locator("button[aria-label]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("aria-label")));
    expect(labels).toEqual([
      "Previous point",
      "Next point",
      "Read the playlist note",
    ]);
    expect(errors).toEqual([]);
  });

  test("a point no one wrote on draws no thread and no empty line", async ({
    page,
  }) => {
    const errors = await open(page, "?tab=film");
    const bare = await page.evaluate(() => window.__barePointId);
    await open(page, `?tab=film&playing=${bare}`);
    const c = card(page);
    await expect(c).toHaveAttribute("data-point-id", bare);
    await expect(c).not.toContainText("No notes on this point yet.");
    await expect(c.locator("[data-notes-list]")).toHaveCount(0);
    await expect(c.locator("form")).toHaveCount(0);
    expect(errors).toEqual([]);
  });

  test("with the statistics left out there is no Statistics row, and the link opens on Video", async ({
    page,
  }) => {
    await open(page, "?viz=1");
    const tabs = rail(page).getByRole("tab");
    await expect(tabs).toHaveText(["Visualizations", "Video"]);
    await expect(page.getByTestId("pane")).toHaveAttribute("data-view", "film");

    // A pasted ?tab=statistics opens the link's own first view instead.
    await open(page, "?viz=1&tab=statistics");
    await expect(page.getByTestId("pane")).toHaveAttribute("data-view", "film");
    await expect(
      rail(page).getByRole("tab", { name: "Statistics" }),
    ).toHaveCount(0);

    // A link that carries them keeps Statistics first, and opens on it.
    await open(page, "?stats=1&viz=1");
    await expect(rail(page).getByRole("tab")).toHaveText([
      "Statistics",
      "Visualizations",
      "Video",
    ]);
    await expect(page.getByTestId("pane")).toHaveAttribute(
      "data-view",
      "statistics",
    );
  });
});
