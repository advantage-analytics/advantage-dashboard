import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader, marker } from "./fixtures/vm-modules";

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
