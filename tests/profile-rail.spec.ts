import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { createLoader, marker } from "./fixtures/vm-modules";
import type { PlayerProfile } from "@/lib/data/player-profile-server";

/**
 * The player profile's rail (design Q), rendered offline from the real
 * `profile-rail.tsx` and `profile-frame.tsx` through `createLoader()`. The
 * report frame's parts are thin stand-ins that keep the rail's `label`, so
 * the landmark name is checked; `next/link` is a plain `<a>`, `FormStrip` a
 * marker, `viewRowClass` a stub that names the active row, and
 * `ChromeTooltip` stamps its label on its trigger as `data-tooltip` (the real
 * one draws its content on hover only).
 *
 * The header is profile header D, one component for the roster profile's rail
 * and the scouting profile's.
 */

const SCHOOL: {
  name: string;
  abbrev: string | null;
  conference: string | null;
  crestUrl: string | null;
} = {
  name: "University of Georgia",
  abbrev: "UGA",
  conference: "SEC",
  crestUrl: "https://crests.test/uga.png",
};

function ChromeTooltipStub({
  label,
  children,
}: {
  label: string;
  children: React.ReactElement;
}) {
  return React.cloneElement(children, {
    "data-tooltip": label,
  } as Record<string, unknown>);
}

function LinkStub({
  href,
  children,
  ...rest
}: {
  href: string;
  children?: React.ReactNode;
}) {
  return React.createElement("a", { href, ...rest }, children);
}

function loadRail(query = "") {
  return createLoader({
    stubs: {
      "next/link": { __esModule: true, default: LinkStub },
      "next/navigation": {
        usePathname: () => "/dashboard/team/roster/pp-1",
        useSearchParams: () => new URLSearchParams(query),
      },
      "@/components/dashboard/matches/match-detail/match-report": {
        MatchReportRail: ({
          label = "Match summary",
          children,
        }: {
          label?: string;
          children?: React.ReactNode;
        }) => React.createElement("aside", { "aria-label": label }, children),
        MatchReportSpacer: marker("MatchReportSpacer"),
        MatchReportRailFooter: ({ children }: { children?: React.ReactNode }) =>
          React.createElement("footer", null, children),
      },
      "@/components/dashboard/matches/match-detail/report-view-switcher": {
        viewRowClass: (active: boolean) => (active ? "row active" : "row"),
      },
      "@/components/dashboard/shared/form-strip": {
        FormStrip: marker("FormStrip"),
      },
      "@/components/dashboard/shared/chrome-tooltip": {
        ChromeTooltip: ChromeTooltipStub,
      },
    },
  }).load(
    "src/components/dashboard/team/player-profile/profile-rail.tsx",
  ) as Record<
    | "ProfileRail"
    | "OpponentProfileRail"
    | "PersonalProfileRail"
    | "TeamProfileRail",
    React.FC<Record<string, unknown>>
  >;
}

function renderPersonal(
  props: {
    school?: string | null;
    matchesCount?: number;
    opponentsCount?: number;
  } = {},
  query = "",
) {
  const { PersonalProfileRail } = loadRail(query);
  return renderToStaticMarkup(
    React.createElement(PersonalProfileRail, {
      name: "Giacomo Revelli",
      photoUrl: null,
      school: props.school ?? null,
      matchesCount: props.matchesCount ?? 6,
      opponentsCount: props.opponentsCount ?? 5,
    }),
  );
}

const TEAM_WORKSPACE: {
  kind: string;
  name: string;
  team: string | null;
  mark: string;
  iconUrl: string | null;
  role: string;
  uploadPolicy: string;
  memberUploadEnabled: boolean;
} = {
  kind: "team",
  name: "ZZ Test Program",
  team: "mens",
  mark: "Z",
  iconUrl: null,
  role: "coach",
  uploadPolicy: "staff",
  memberUploadEnabled: false,
};

function renderTeam(
  props: {
    workspace?: Partial<typeof TEAM_WORKSPACE>;
    summary?: Partial<{
      wins: number;
      losses: number;
      matchesPlayed: number;
      rosterPlayers: number;
      opponentsCount: number;
    }>;
  } = {},
  query = "",
) {
  const { TeamProfileRail } = loadRail(query);
  return renderToStaticMarkup(
    React.createElement(TeamProfileRail, {
      workspace: { ...TEAM_WORKSPACE, ...props.workspace },
      summary: {
        wins: 8,
        losses: 5,
        matchesPlayed: 14,
        rosterPlayers: 5,
        opponentsCount: 6,
        ...props.summary,
      },
    }),
  );
}

function renderOpponent(profile: Record<string, unknown> = {}) {
  const { OpponentProfileRail } = loadRail();
  return renderToStaticMarkup(
    React.createElement(OpponentProfileRail, {
      profile: {
        name: "Jake Sterling",
        school: {
          name: "Ohio State University",
          abbrev: "OSU",
          conference: "Big Ten",
          crestUrl: null,
        },
        hand: "right",
        backhand: "two-handed",
        wins: 0,
        losses: 0,
        form: [],
        opponentsCount: 2,
        sides: [{}, {}],
        scouted: {
          lineupSpot: 1,
          lineupAsOf: `${new Date().getFullYear()}-11-21T15:00:00Z`,
        },
        ...profile,
      },
      matchesHref: "/dashboard/matches?versus=o-1",
      uploadHref: "/dashboard/matches/new?scouting=1",
    }),
  );
}

function render(
  props: {
    profile?: Partial<PlayerProfile>;
    school?: Partial<typeof SCHOOL>;
    isSelf?: boolean;
    newMatchHref?: string | null;
    matchesCount?: number;
    opponentsCount?: number;
  } = {},
  query = "",
) {
  const { ProfileRail } = loadRail(query);

  const profile = {
    playerId: "pp-1",
    name: "Maya Chen",
    firstName: "Maya",
    classYear: "Junior",
    lineupSpot: 2,
    hand: "right",
    backhand: "two-handed",
    wins: 3,
    losses: 1,
    form: [{}, {}],
    managedBy: "player",
    practiceCount: 0,
    ...props.profile,
  };

  return renderToStaticMarkup(
    React.createElement(ProfileRail, {
      profile,
      school: { ...SCHOOL, ...props.school },
      isSelf: props.isSelf ?? false,
      photoUrl: null,
      matchesCount: props.matchesCount ?? 12,
      opponentsCount: props.opponentsCount ?? 9,
      newMatchHref:
        props.newMatchHref === undefined
          ? "/dashboard/matches/new?player=pp-1"
          : props.newMatchHref,
    }),
  );
}

test("the rail is the Player summary landmark", () => {
  expect(render()).toContain('aria-label="Player summary"');
});

test("the player block: name, record with form, lineup and how they play", () => {
  const html = render();
  expect(html).toContain("Maya Chen");
  expect(html).toContain("3–1");
  expect(html).toContain('data-component="FormStrip"');
  expect(html).toMatch(
    /<dl[^>]*><dt[^>]*>Record<\/dt>.*<dt[^>]*>Lineup<\/dt>.*<dt[^>]*>Plays<\/dt>/,
  );
  expect(html).toContain("Right · Two-handed");
  // No pill on a teammate's claimed page.
  expect(html).not.toContain(">You<");
  expect(html).not.toContain("Coach-managed");
});

test("D · the avatar carries the program's crest as a badge", () => {
  // Inside the 44px avatar's box, 18px, ringed in the card's surface.
  expect(render()).toMatch(
    /<span class="relative size-11 shrink-0">(?:(?!<\/span><div).)*<img data-crest-badge="" decoding="async" src="https:\/\/crests\.test\/uga\.png" alt="" aria-hidden="true" class="[^"]*size-\[18px\][^"]*ring-2 ring-\[var\(--surface-card\)\][^"]*"/,
  );

  // No crest uploaded: the school's letter, still a badge.
  const lettered = render({ school: { crestUrl: null } });
  expect(lettered).toMatch(/<span data-crest-badge=""[^>]*>U<\/span>/);
  expect(lettered).not.toContain("<img data-crest-badge");
});

test("D · abbreviation · conference under the name, the full name on hover", () => {
  const html = render();
  expect(html).toMatch(
    /<span tabindex="0" class="[^"]*text-\[var\(--ink-600\)\][^"]*" data-tooltip="University of Georgia"><span aria-hidden="true">UGA<\/span><span class="sr-only">University of Georgia<\/span><span class="text-\[var\(--ink-600\)\]"> · SEC<\/span><\/span>/,
  );
  // The school line replaced the facts line: no class year under the name.
  expect(html).not.toContain("Junior");
  expect(render({ school: { conference: null } })).not.toContain(" · SEC");
});

test("D · no abbreviation: the school's own name, with no hover to repeat it", () => {
  const html = render({ school: { abbrev: null } });
  expect(html).toMatch(
    /">University of Georgia<span class="text-\[var\(--ink-600\)\]"> · SEC<\/span><\/span>/,
  );
  expect(html).not.toContain("data-tooltip");

  const bare = render({ school: { abbrev: null, conference: null } });
  expect(bare).toContain(">University of Georgia</span>");
});

test("D · Lineup reads lineup_spot, undated on the roster profile", () => {
  expect(render()).toMatch(/<dt[^>]*>Lineup<\/dt><dd[^>]*>#2 singles<\/dd>/);
  expect(render()).not.toMatch(/as of/i);
  expect(render({ profile: { lineupSpot: null } })).toMatch(
    /<dt[^>]*>Lineup<\/dt><dd[^>]*><span aria-hidden="true"[^>]*>—<\/span><span class="sr-only">No lineup spot recorded<\/span><\/dd>/,
  );
});

test("D · an unrecorded fact is the table's dash, and every row stays", () => {
  const html = render({
    profile: {
      hand: null,
      backhand: null,
      wins: 0,
      losses: 0,
      form: [],
    },
  });
  expect(html).toMatch(
    /<dt[^>]*>Record<\/dt><dd[^>]*><span aria-hidden="true"[^>]*>—<\/span><span class="sr-only">No record yet<\/span>/,
  );
  expect(html).toMatch(
    /<dt[^>]*>Plays<\/dt><dd[^>]*><span aria-hidden="true"[^>]*>—<\/span><span class="sr-only">Hand and backhand not recorded<\/span>/,
  );
});

test("the date is drawn only when the header is told the player is scouted", () => {
  const { PlayerIdentity } = createLoader({
    stubs: {
      "@/components/dashboard/shared/chrome-tooltip": {
        ChromeTooltip: ChromeTooltipStub,
      },
    },
  }).load("src/components/dashboard/team/player-identity.tsx") as {
    PlayerIdentity: React.FC<Record<string, unknown>>;
  };
  const header = (scouted: boolean) =>
    renderToStaticMarkup(
      React.createElement(PlayerIdentity, {
        name: "Maya Chen",
        lineupSpot: 2,
        lineupAsOf: "2026-11-21T15:00:00Z",
        scouted,
      }),
    );
  expect(header(false)).not.toMatch(/as of/i);
  expect(header(true)).toContain(" · As of Nov 21");
});

test("the opponent rail draws the same header, with its dated lineup", () => {
  const html = renderOpponent();
  expect(html).toContain("Jake Sterling");
  expect(html).toContain('data-tooltip="Ohio State University"');
  expect(html).toMatch(/sr-only">No record against your team</);
  expect(html).toMatch(
    /<dd[^>]*>#1 singles<span class="text-\[var\(--ink-600\)\]"> · As of Nov 21<\/span><\/dd>/,
  );
  expect(html).toContain("Right · Two-handed");
  expect(html).toContain("Upload scouting film");

  // The same parts as the roster's, not a copy of them.
  const shape = (markup: string) => markup.match(/<dl class="[^"]*"/g);
  expect(shape(html)).toEqual(shape(render()));
  // Neither mark can be about somebody else's player.
  expect(html).not.toContain(">You<");
  expect(html).not.toContain("Coach-managed");
});

test("the opponent rail: their record, a linked Matches, a plain Opponents", () => {
  const html = renderOpponent({ wins: 2, losses: 3 });
  expect(html).toContain("2–3");
  expect(html).toMatch(/<a href="\/dashboard\/matches\?versus=o-1"/);
  expect(html).not.toContain("/dashboard/opponents?");
  expect(html).not.toContain("New match");
});

test("the opponent rail: no recorded lineup, no school the viewer may read", () => {
  expect(renderOpponent({ scouted: null })).not.toMatch(/as of/i);
  // A date with no spot dates nothing.
  expect(
    renderOpponent({
      scouted: { lineupSpot: null, lineupAsOf: "2026-11-21T15:00:00Z" },
    }),
  ).not.toMatch(/as of/i);
  // No crest handed over: the letter stands in.
  expect(renderOpponent()).toMatch(/<span data-crest-badge=""[^>]*>O<\/span>/);
  const hidden = renderOpponent({ school: null });
  expect(hidden).not.toContain("data-crest-badge");
  expect(hidden).not.toContain("Big Ten");
});

test("You on the viewer's own page; Coach-managed on an unclaimed teammate's", () => {
  expect(render({ isSelf: true })).toContain(">You<");
  const managed = render({ profile: { managedBy: "coach" } });
  expect(managed).toContain("Coach-managed");
  expect(managed).not.toContain(">You<");
  // Their own page never says Coach-managed.
  expect(
    render({ isSelf: true, profile: { managedBy: "coach" } }),
  ).not.toContain("Coach-managed");
});

test("two tabs in report-switcher markup, Statistics by default", () => {
  const html = render();
  expect(html).toContain('role="tablist"');
  expect(html.match(/role="tab"/g)).toHaveLength(2);
  expect(html).toMatch(
    /aria-selected="true" class="row active"[^>]*>.*?Statistics/,
  );
  expect(html).toMatch(
    /aria-selected="false" class="row"[^>]*>.*?Visualizations/,
  );
});

test("?tab=visualizations selects the second row", () => {
  const html = render({}, "tab=visualizations");
  expect(html).toMatch(
    /aria-selected="true" class="row active"[^>]*>.*?Visualizations/,
  );
});

test("the rows carry what each page filters by, with their counts", () => {
  const html = render();
  // Matches by roster id in either seat (`?rosterPlayer=`), never the
  // `?player=` name facet, which reads seat one only.
  expect(html).toMatch(
    /<a href="\/dashboard\/matches\?rosterPlayer=pp-1"[^>]*>.*?>Matches<.*?>12<.*?<\/a>/,
  );
  expect(html).not.toContain("matches?player=");
  expect(html).toMatch(
    /<a href="\/dashboard\/opponents\?facedBy=pp-1"[^>]*>.*?>Opponents<.*?>9<.*?<\/a>/,
  );
});

test("a count of zero is plain text, not a link to an empty page", () => {
  const html = render({ matchesCount: 3, opponentsCount: 0 });
  expect(html).toContain('href="/dashboard/matches?rosterPlayer=pp-1"');
  expect(html).not.toContain("facedBy=");
  expect(html).toMatch(
    /<span[^>]*><span[^>]*>Opponents<\/span><span[^>]*>0<\/span><\/span>/,
  );

  const none = render({ matchesCount: 0, opponentsCount: 0 });
  expect(none).not.toContain("/dashboard/matches?");
  expect(none).toMatch(
    /<span[^>]*><span[^>]*>Matches<\/span><span[^>]*>0<\/span><\/span>/,
  );
});

test("Coach-managed is a named glyph after the name, not a pill", () => {
  const managed = render({ profile: { managedBy: "coach" } });
  expect(managed).toMatch(
    /Maya Chen<span role="img" aria-label="Coach-managed" tabindex="0"/,
  );
});

test("a long name wraps rather than truncating", () => {
  const html = render({
    profile: { name: "Maximiliana Fernández-Castellanos" },
  });
  expect(html).toMatch(
    /<p class="[^"]*overflow-wrap:anywhere[^"]*">Maximiliana Fernández-Castellanos/,
  );
  expect(html).not.toMatch(/<p class="[^"]*\btruncate\b[^"]*">Maximiliana/);
});

test("Matches stays a link while there is practice to list, and never counts it", () => {
  // Nothing but practice: "0 matches" is still the count, and still a door —
  // the list is where practice is shown.
  const practiceOnly = render({
    matchesCount: 0,
    opponentsCount: 0,
    profile: { practiceCount: 2 },
  });
  expect(practiceOnly).toMatch(
    /<a href="\/dashboard\/matches\?rosterPlayer=pp-1"[^>]*><span[^>]*>Matches<\/span><span[^>]*>0<\/span>/,
  );
  // Practice beside counted matches leaves the number alone.
  const both = render({ matchesCount: 3, profile: { practiceCount: 2 } });
  expect(both).toMatch(/>Matches<\/span><span[^>]*>3<\/span>/);
  expect(both).not.toMatch(/>Matches<\/span><span[^>]*>5<\/span>/);
  expect(both).not.toContain("ractice");
});

test("New match fills the footer only when the viewer can upload", () => {
  const html = render();
  expect(html).toMatch(
    /<footer><a href="\/dashboard\/matches\/new\?player=pp-1" class="[^"]*w-full[^"]*">New match<\/a><\/footer>/,
  );
  const none = render({ newMatchHref: null });
  expect(none).not.toContain("New match");
  expect(none).not.toContain("<footer>");
});

test("the link back to Roster is still rendered", () => {
  // Published into the shell's header rather than drawn by the rail.
  let published: React.ReactNode = null;
  const { ProfileHeaderSlot } = createLoader({
    stubs: {
      "next/link": { __esModule: true, default: LinkStub },
      "next/navigation": { useRouter: () => ({ push: () => {} }) },
      "@/components/dashboard/header-slot": {
        usePublishHeaderSlot: (node: React.ReactNode) => {
          published = node;
        },
      },
      "@/components/ui/float-menu": {
        FloatMenu: ({ trigger }: { trigger: React.ReactNode }) => trigger,
        FloatMenuItem: marker("FloatMenuItem"),
      },
      "@/components/dashboard/team/roster-table": {
        profileHref: (id: string) => `/dashboard/team/roster/${id}`,
      },
    },
  }).load(
    "src/components/dashboard/team/player-profile/profile-header-slot.tsx",
  ) as { ProfileHeaderSlot: React.FC<Record<string, unknown>> };
  renderToStaticMarkup(
    React.createElement(ProfileHeaderSlot, {
      name: "Maya Chen",
      playerId: "pp-1",
      players: [{ id: "pp-1", name: "Maya Chen", lineupSpot: 2 }],
    }),
  );
  expect(
    renderToStaticMarkup(React.createElement(React.Fragment, null, published)),
  ).toMatch(
    /<nav aria-label="Breadcrumb"[^>]*><a href="\/dashboard\/team\/roster"[^>]*>Roster<\/a>/,
  );
});

test.describe("the personal Statistics rail", () => {
  test("the viewer's avatar and name, and nothing a roster or program adds", () => {
    const html = renderPersonal();
    expect(html).toContain('aria-label="Player summary"');
    // The avatar's initials, in the header's 44px slot, then the name.
    expect(html).toMatch(/size-11[^"]*">GR<\/span>/);
    expect(html).toMatch(
      /<p class="[^"]*overflow-wrap:anywhere[^"]*">Giacomo Revelli<\/p>/,
    );
    // No crest badge, no facts list (Record / Lineup / Plays), no glyph,
    // no `You` pill and no "Personal" subtitle.
    expect(html).not.toContain("data-crest-badge");
    expect(html).not.toContain("<dl");
    expect(html).not.toContain("Lineup");
    expect(html).not.toContain("Coach-managed");
    expect(html).not.toContain(">You<");
    expect(html).not.toContain("Personal");
  });

  test("a school line only when a school is passed", () => {
    expect(renderPersonal()).not.toContain('text-[var(--ink-600)]">');
    const withSchool = renderPersonal({ school: "Stanford University" });
    expect(withSchool).toMatch(
      /Giacomo Revelli<\/p><span class="[^"]*text-\[var\(--ink-600\)\]">Stanford University<\/span>/,
    );
    // Still no crest: a personal workspace has no program.
    expect(withSchool).not.toContain("data-crest-badge");
  });

  test("Statistics and Visualizations, and only those", () => {
    const html = renderPersonal();
    expect(html.match(/role="tab"/g)).toHaveLength(2);
    expect(html).toMatch(
      /aria-selected="true" class="row active"[^>]*>.*?Statistics/,
    );
    expect(html).toMatch(
      /aria-selected="false" class="row"[^>]*>.*?Visualizations/,
    );
    expect(html).not.toContain("Trends");
    expect(renderPersonal({}, "tab=visualizations")).toMatch(
      /aria-selected="true" class="row active"[^>]*>.*?Visualizations/,
    );
  });

  test("Matches and Opponents open the workspace's own lists, with their counts", () => {
    const html = renderPersonal();
    expect(html).toMatch(
      /<a href="\/dashboard\/matches"[^>]*>.*?>Matches<.*?>6<.*?<\/a>/,
    );
    expect(html).toMatch(
      /<a href="\/dashboard\/opponents"[^>]*>.*?>Opponents<.*?>5<.*?<\/a>/,
    );
    // No roster or opponent filter: a personal list is the viewer's already.
    expect(html).not.toContain("rosterPlayer=");
    expect(html).not.toContain("facedBy=");
  });

  test("a zero count is plain text, not a link", () => {
    const html = renderPersonal({ matchesCount: 0, opponentsCount: 0 });
    expect(html).not.toContain('href="/dashboard/matches"');
    expect(html).not.toContain('href="/dashboard/opponents"');
    expect(html).toMatch(
      /<span[^>]*><span[^>]*>Matches<\/span><span[^>]*>0<\/span><\/span>/,
    );
    expect(html).toMatch(
      /<span[^>]*><span[^>]*>Opponents<\/span><span[^>]*>0<\/span><\/span>/,
    );
  });

  test("New match opens the wizard for the viewer's own workspace", () => {
    expect(renderPersonal()).toMatch(
      /<footer><a href="\/dashboard\/matches\/new" class="[^"]*w-full[^"]*">New match<\/a><\/footer>/,
    );
  });
});

test.describe("the team Statistics rail", () => {
  test("the program's crest, name and squad line from teamLabel()", () => {
    const html = renderTeam();
    expect(html).toContain('aria-label="Team summary"');
    // The crest square (WorkspaceMark) in the avatar's 44px slot: the
    // program's letter on ink with no crest uploaded, never a person's
    // circle or initials.
    expect(html).toMatch(
      /<span aria-hidden="true" class="[^"]*size-11[^"]*">Z<\/span>/,
    );
    expect(html).not.toContain("rounded-full");
    expect(html).toMatch(
      /<p class="[^"]*overflow-wrap:anywhere[^"]*">ZZ Test Program<\/p><span class="[^"]*">Men&#x27;s team<\/span>/,
    );
    expect(renderTeam({ workspace: { team: "womens" } })).toContain(
      "Women&#x27;s team",
    );
    expect(renderTeam({ workspace: { team: "coed" } })).toContain("Co-ed team");
    // No squad set: no squad line, never "null team".
    const noSquad = renderTeam({ workspace: { team: null } });
    expect(noSquad).not.toContain(" team</span>");
    // An uploaded crest is drawn as the image.
    expect(
      renderTeam({ workspace: { iconUrl: "https://crests.test/zz.png" } }),
    ).toMatch(/<img[^>]*src="https:\/\/crests.test\/zz.png"[^>]*size-11/);
  });

  test("a Record row (individual matches W–L) and a Roster N players row", () => {
    const html = renderTeam();
    expect(html).toMatch(
      /<dt[^>]*>Record<\/dt><dd[^>]*><span[^>]*>8–5<\/span><span[^>]*>· Individual matches<\/span><\/dd>/,
    );
    expect(html).toMatch(/<dt[^>]*>Roster<\/dt><dd[^>]*>5 players<\/dd>/);
    expect(renderTeam({ summary: { rosterPlayers: 1 } })).toMatch(
      />1 player<\/dd>/,
    );
    // No decided match: the table's dash, not "0–0".
    const none = renderTeam({ summary: { wins: 0, losses: 0 } });
    expect(none).not.toContain("0–0");
    expect(none).toContain("No record yet");
    // Nothing a person's profile adds.
    for (const word of ["Lineup", "Plays", "data-crest-badge", ">You<"])
      expect(html).not.toContain(word);
  });

  test("Statistics and Visualizations, and only those", () => {
    const html = renderTeam();
    expect(html.match(/role="tab"/g)).toHaveLength(2);
    expect(html).toMatch(
      /aria-selected="true" class="row active"[^>]*>.*?Statistics/,
    );
    expect(html).toMatch(
      /aria-selected="false" class="row"[^>]*>.*?Visualizations/,
    );
    expect(html).not.toContain("Trends");
    expect(renderTeam({}, "tab=visualizations")).toMatch(
      /aria-selected="true" class="row active"[^>]*>.*?Visualizations/,
    );
  });

  test("Matches, Players and Opponents open the workspace's own lists, in that order", () => {
    const html = renderTeam();
    const matches = html.search(
      /<a href="\/dashboard\/matches"[^>]*>.*?>Matches<.*?>14<.*?<\/a>/,
    );
    const players = html.search(
      /<a href="\/dashboard\/team\/roster"[^>]*>.*?>Players<.*?>5<.*?<\/a>/,
    );
    const opponents = html.search(
      /<a href="\/dashboard\/opponents"[^>]*>.*?>Opponents<.*?>6<.*?<\/a>/,
    );
    expect(matches).toBeGreaterThan(-1);
    expect(players).toBeGreaterThan(matches);
    expect(opponents).toBeGreaterThan(players);
    expect(html).not.toContain("rosterPlayer=");
    expect(html).not.toContain("facedBy=");
    // A zero count is plain text, not a link to an empty list.
    const empty = renderTeam({
      summary: { matchesPlayed: 0, rosterPlayers: 0, opponentsCount: 0 },
    });
    expect(empty).not.toContain('href="/dashboard/matches"');
    expect(empty).not.toContain('href="/dashboard/team/roster"');
    expect(empty).not.toContain('href="/dashboard/opponents"');
  });

  test("New match only when canUploadForProgram(active)", () => {
    const NEW_MATCH =
      /<footer><a href="\/dashboard\/matches\/new" class="[^"]*w-full[^"]*">New match<\/a><\/footer>/;
    // Staff under a staff policy may upload.
    expect(renderTeam()).toMatch(NEW_MATCH);
    // A player under it may not: no footer at all, never a disabled button.
    const player = renderTeam({ workspace: { role: "player" } });
    expect(player).not.toContain("New match");
    expect(player).not.toContain("<footer>");
    // A player whose program lets everyone upload, with their own grant.
    expect(
      renderTeam({
        workspace: {
          role: "player",
          uploadPolicy: "everyone",
          memberUploadEnabled: true,
        },
      }),
    ).toMatch(NEW_MATCH);
    // An owner-only program: a coach gets none.
    expect(
      renderTeam({ workspace: { role: "coach", uploadPolicy: "owner" } }),
    ).not.toContain("New match");
  });
});

test("the team page's subject survives the cards' surname, and the switch never says You", () => {
  const loader = createLoader({});
  const { surname } = loader.load("src/lib/data/match-utils.ts") as {
    surname: (name: string) => string;
  };
  const { TEAM_CHIP_LABELS } = loader.load(
    "src/components/dashboard/matches/match-detail/shots/player-chip-labels.ts",
  ) as { TEAM_CHIP_LABELS: { you: string; opponent: string } };
  // `SeasonHeadToHeadCard` and its siblings print `surname(playerName)`; a
  // one-word "Team" is its own surname, so the column reads "Team".
  expect(surname("Team")).toBe("Team");
  expect(TEAM_CHIP_LABELS).toEqual({ you: "Team", opponent: "Opponents" });
});
