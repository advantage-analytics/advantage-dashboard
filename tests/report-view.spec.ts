import { expect, test } from "@playwright/test";

import {
  ALL_REPORT_VIEWS,
  PLAYLIST_PARAM,
  REPORT_VIEWS,
  lockedReportViews,
  memberReportViews,
  openPlaylistQuery,
  parseOpenPlaylist,
  parseReportView,
  reportViewQuery,
  resolveDefaultView,
  playlistFilterStep,
} from "@/components/dashboard/matches/match-detail/report-view";

/**
 * The report's rail switcher (F1) and the `?tab=` rule behind it. Pure and
 * offline, same model as `tests/set-scope.spec.ts`.
 */

test.describe("REPORT_VIEWS", () => {
  test("is the rail's three rows, in order", () => {
    expect(REPORT_VIEWS).toEqual([
      { value: "statistics", label: "Statistics" },
      { value: "shots", label: "Visualizations" },
      { value: "film", label: "Video" },
    ]);
  });
});

test.describe("parseReportView", () => {
  test("a view the report does not offer reads as the fallback", () => {
    // The public share page: a link without the video, or without the
    // visualizations, must not open an empty pane on a pasted `?tab=`.
    const shared = ["statistics", "shots"] as const;
    expect(parseReportView("shots", "statistics", shared)).toBe("shots");
    expect(parseReportView("film", "statistics", shared)).toBe("statistics");
    expect(parseReportView("shots", "statistics", ["statistics"])).toBe(
      "statistics",
    );
  });

  test("shots and film pass through", () => {
    expect(parseReportView("shots")).toBe("shots");
    expect(parseReportView("film")).toBe("film");
  });

  test("absent, empty, mis-cased or stale values read as statistics", () => {
    // "stats" is the retired `?tab=` spelling this page never used but a
    // hand-edited or bookmarked URL still might; "Shots" is the case a typo
    // or a stale link could produce.
    for (const raw of [null, "", "Shots", "stats"]) {
      expect(parseReportView(raw)).toBe("statistics");
    }
  });
});

test.describe("reportViewQuery", () => {
  test("statistics clears the tab parameter entirely", () => {
    expect(
      reportViewQuery(new URLSearchParams("tab=shots"), "statistics"),
    ).toBe("");
  });

  test("shots and film write the tab parameter", () => {
    expect(reportViewQuery(new URLSearchParams(), "shots")).toBe("tab=shots");
    expect(reportViewQuery(new URLSearchParams(), "film")).toBe("tab=film");
  });

  test("every other parameter survives a view change", () => {
    // `?set=2` is the one that matters: switching views must not throw the
    // reader's set scope away.
    expect(reportViewQuery(new URLSearchParams("set=2"), "shots")).toBe(
      "set=2&tab=shots",
    );
    expect(
      reportViewQuery(new URLSearchParams("tab=shots&set=2"), "statistics"),
    ).toBe("set=2");
  });

  test("the caller is not mutated", () => {
    const current = new URLSearchParams("set=2");
    reportViewQuery(current, "film");
    expect(current.toString()).toBe("set=2");
  });
});

/**
 * Settings › Preferences › "Match report opens at" supplies the default view.
 * A URL without `?tab=` opens there; a URL that names a view still wins.
 */
test.describe("default view from the preference", () => {
  test("an absent or unknown tab reads as the saved default", () => {
    for (const raw of [null, "", "Shots", "stats", "story"]) {
      expect(parseReportView(raw, "film")).toBe("film");
    }
  });

  test("an explicit tab beats the default, statistics included", () => {
    expect(parseReportView("statistics", "film")).toBe("statistics");
    expect(parseReportView("shots", "film")).toBe("shots");
  });

  test("selecting the default view clears the tab parameter", () => {
    expect(
      reportViewQuery(
        new URLSearchParams("tab=statistics&set=2"),
        "shots",
        "shots",
      ),
    ).toBe("set=2");
  });

  test("statistics is written out when it is not the default", () => {
    // Otherwise a reload would drop the reader back on their saved view.
    expect(
      reportViewQuery(new URLSearchParams("tab=film"), "statistics", "film"),
    ).toBe("tab=statistics");
  });
});

test.describe("resolveDefaultView", () => {
  test("a saved Video preference opens at Statistics when there is no video", () => {
    expect(resolveDefaultView("film", false)).toBe("statistics");
    expect(resolveDefaultView("film", true)).toBe("film");
  });

  test("the other views never depend on video", () => {
    expect(resolveDefaultView("shots", false)).toBe("shots");
    expect(resolveDefaultView("statistics", false)).toBe("statistics");
  });
});

/**
 * The open playlist (`?pl=`, saved point folders T5). Read from the URL on
 * load, written with `replaceState`, and only ever an id the reader loaded.
 */
test.describe("open playlist (?pl=)", () => {
  const loaded = [{ id: "pl-a" }, { id: "pl-b" }];

  test("the key is pl", () => {
    expect(PLAYLIST_PARAM).toBe("pl");
  });

  test("a loaded id is read as the open playlist", () => {
    const params = new URLSearchParams("tab=film&pl=pl-b");
    expect(parseOpenPlaylist(params.get(PLAYLIST_PARAM), loaded)).toBe("pl-b");
  });

  test("absent or empty reads as All points", () => {
    for (const raw of [null, undefined, ""]) {
      expect(parseOpenPlaylist(raw, loaded)).toBeNull();
    }
  });

  test("an id not in the loaded playlists is dropped", () => {
    // Deleted, hidden from this reader, or a hand-edited link.
    expect(parseOpenPlaylist("pl-gone", loaded)).toBeNull();
    expect(parseOpenPlaylist("PL-A", loaded)).toBeNull();
    // No playlists loaded at all — the admin report, the share page.
    expect(parseOpenPlaylist("pl-a", [])).toBeNull();
  });

  test("writing a playlist sets pl and keeps every other parameter", () => {
    expect(
      openPlaylistQuery(new URLSearchParams("tab=film&set=2"), "pl-a"),
    ).toBe("tab=film&set=2&pl=pl-a");
    // Choosing another one replaces it rather than adding a second.
    expect(openPlaylistQuery("tab=film&pl=pl-a", "pl-b")).toBe(
      "tab=film&pl=pl-b",
    );
  });

  test("clearing, or dropping an unknown id, removes only pl", () => {
    expect(openPlaylistQuery("tab=film&pl=pl-gone&f=bp", null)).toBe(
      "tab=film&f=bp",
    );
    expect(openPlaylistQuery("pl=pl-gone", null)).toBe("");
  });

  test("the caller is not mutated", () => {
    const current = new URLSearchParams("tab=film");
    openPlaylistQuery(current, "pl-a");
    expect(current.toString()).toBe("tab=film");
  });

  test("choosing a playlist off Video switches the view in the same URL", () => {
    // `choosePlaylist` composes these two: the playlist, then the view switch
    // `selectView("film")` would push.
    const withPlaylist = openPlaylistQuery("set=2", "pl-a");
    expect(reportViewQuery(new URLSearchParams(withPlaylist), "film")).toBe(
      "set=2&pl=pl-a&tab=film",
    );
    // A view switch away from Video carries the playlist through.
    expect(
      reportViewQuery(new URLSearchParams("tab=film&pl=pl-a"), "statistics"),
    ).toBe("pl=pl-a");
  });
});

const ALL_OPEN = { statistics: "open", visualizations: "open" } as const;
const TEAM_HIDES = { statistics: "absent", visualizations: "absent" } as const;

test.describe("memberReportViews", () => {
  test("every view, in rail order, unless the team keeps them from players", () => {
    expect(memberReportViews(ALL_OPEN)).toEqual([
      "statistics",
      "shots",
      "film",
    ]);
    expect(memberReportViews(ALL_OPEN)).toBe(ALL_REPORT_VIEWS);
  });

  test("a player the team keeps them from gets Video alone", () => {
    expect(memberReportViews(TEAM_HIDES)).toEqual(["film"]);
  });

  test("the reduced report opens on Video, whatever the preference", () => {
    const views = memberReportViews(TEAM_HIDES);
    for (const preference of ["statistics", "shots", "film"] as const) {
      expect(resolveDefaultView(preference, true, views)).toBe("film");
      // No playable video is no reason to fall back to a view that is not
      // offered: the point list and its filters are still there.
      expect(resolveDefaultView(preference, false, views)).toBe("film");
    }
  });

  test("the reduced report cannot be opened on a hidden view by its URL", () => {
    const views = memberReportViews(TEAM_HIDES);
    const fallback = resolveDefaultView("statistics", true, views);
    for (const raw of ["statistics", "shots", "stats", null]) {
      expect(parseReportView(raw, fallback, views)).toBe("film");
    }
    // Video is the default there, so its URL carries no `tab` at all, and a
    // playlist still opens under it.
    expect(
      reportViewQuery(new URLSearchParams("pl=abc"), "film", fallback),
    ).toBe("pl=abc");
  });

  test("the full report keeps the preference rule it had", () => {
    const views = memberReportViews(ALL_OPEN);
    expect(resolveDefaultView("shots", false, views)).toBe("shots");
    expect(resolveDefaultView("film", true, views)).toBe("film");
    expect(resolveDefaultView("film", false, views)).toBe("statistics");
  });

  test("a preference outside a shared link's views opens what it has", () => {
    expect(resolveDefaultView("film", true, ["statistics", "shots"])).toBe(
      "statistics",
    );
    expect(resolveDefaultView("statistics", true, ["shots"])).toBe("shots");
  });
});

test.describe("per view: open, locked, absent", () => {
  test("a view hidden on this match alone is drawn locked and cannot open", () => {
    const access = { statistics: "open", visualizations: "locked" } as const;
    expect(memberReportViews(access)).toEqual(["statistics", "film"]);
    expect(lockedReportViews(access)).toEqual(["shots"]);
    const fallback = resolveDefaultView(
      "shots",
      true,
      memberReportViews(access),
    );
    expect(fallback).toBe("film");
    expect(parseReportView("shots", fallback, memberReportViews(access))).toBe(
      "film",
    );
  });

  test("a view the team hides is neither offered nor locked", () => {
    const access = { statistics: "absent", visualizations: "open" } as const;
    expect(memberReportViews(access)).toEqual(["shots", "film"]);
    expect(lockedReportViews(access)).toEqual([]);
  });

  test("everything open locks nothing", () => {
    expect(lockedReportViews(ALL_OPEN)).toEqual([]);
    expect(lockedReportViews(TEAM_HIDES)).toEqual([]);
  });
});

test.describe("a playlist starts clean (playlistFilterStep)", () => {
  test("All points into a playlist sets the filters aside", () => {
    expect(playlistFilterStep(null, "pl-a")).toBe("set-aside");
  });
  test("one playlist to another clears the playlist's own filters", () => {
    expect(playlistFilterStep("pl-a", "pl-b")).toBe("clear");
  });
  test("back to All points restores what was set aside", () => {
    expect(playlistFilterStep("pl-a", null)).toBe("restore");
  });
  test("no change of playlist moves nothing", () => {
    expect(playlistFilterStep(null, null)).toBeNull();
    expect(playlistFilterStep("pl-a", "pl-a")).toBeNull();
  });
});
