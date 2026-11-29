import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  transformDbMatch,
  type DbMatch,
  type DisplayMatch,
} from "@/lib/data/matches-list-types";
import { createLoader, marker } from "./fixtures/vm-modules";

/**
 * T11 (plan C2) — scouting rows on the Matches list. The real `MatchCardList`
 * and `MatchesTitleRow` render offline through `fixtures/vm-modules`.
 *
 * A scouting row carries the binoculars in the Draft pill's slot (Draft
 * wins while it is a draft), its Result cell is the em dash with no outcome
 * glyph, and the title line counts scouting apart: "· N scouting".
 */

const ROW: DbMatch = {
  id: "m-scouting",
  player1_id: null,
  player1_name: "Ava Lind",
  player2_name: "Mia Torres",
  tournament_name: "ITA Regional",
  round: null,
  date: "2026-10-04",
  score: { player1: [6, 6], player2: [3, 4] },
  result: null,
  match_type: "Tournament",
  scouting: true,
  court_type: "hard",
  verified: false,
  duration: null,
  player2_id: null,
};

const loader = createLoader({
  markUnknown: true,
  stubs: {
    "next/link": ({
      href,
      children,
      className,
    }: {
      href: string;
      children: React.ReactNode;
      className?: string;
    }) => React.createElement("a", { href, className }, children),
    "next/navigation": {
      useRouter: () => ({ push() {}, refresh() {}, prefetch() {} }),
    },
    "next/image": marker("Image"),
    "@/lib/supabase/client": { createClient: () => null },
    "@/components/dashboard/workspace-provider": {
      useWorkspace: () => ({
        viewer: { id: "viewer" },
        active: { myPlayerId: null },
      }),
    },
    // Radix: the trigger alone, with the label it would open.
    "@/components/dashboard/shared/chrome-tooltip": {
      ChromeTooltip: ({
        label,
        children,
      }: {
        label: string;
        children: React.ReactNode;
      }) =>
        React.createElement(
          React.Fragment,
          null,
          React.cloneElement(
            children as React.ReactElement<Record<string, unknown>>,
            { "data-tooltip": label },
          ),
        ),
    },
    "@/components/dashboard/team/roster-table": {
      profileHref: () => "/dashboard/team/roster",
    },
    "@/lib/ui/seen-reports": { useUnseenReportIds: () => new Set<string>() },
    // A plain join: `markUnknown` would otherwise stub clsx/tailwind-merge and
    // print every merged class list as "[object Object]".
    "@/lib/utils": {
      cn: (...parts: unknown[]) => parts.filter(Boolean).join(" "),
    },
  },
});

const { MatchCardList } = loader.load(
  "src/components/dashboard/matches/match-card-list.tsx",
) as { MatchCardList: React.ComponentType<Record<string, unknown>> };
const { MatchesTitleRow } = loader.load(
  "src/components/dashboard/matches/matches-title-row.tsx",
) as { MatchesTitleRow: React.ComponentType<Record<string, unknown>> };

function match(overrides: Partial<DbMatch> = {}): DisplayMatch {
  const m = transformDbMatch({ ...ROW, ...overrides }, "viewer");
  if (!m) throw new Error("fixture did not transform");
  return m;
}

const row = (m: DisplayMatch, scope: "personal" | "team" = "personal") =>
  renderToStaticMarkup(React.createElement(MatchCardList, { match: m, scope }));

/** ResultMark's accessible word for a decided row. */
const OUTCOME_WORD = /aria-label="(Won|Lost|Level)"|>(Won|Lost|Level)</;
/** StatePill's outlined variant — Draft's grammar: grey ink, hairline ring. */
const OUTLINE = /box-shadow:inset 0 0 0 1px var\(--ink-200\)/g;
const pill = (word: string) =>
  new RegExp(
    `<span class="[^"]*text-\\[var\\(--ink-500\\)\\][^"]*" style="box-shadow:inset 0 0 0 1px var\\(--ink-200\\)">${word}</span>`,
  );

const render = (
  m: DisplayMatch,
  scope: "personal" | "team" = "personal",
  hasDraft = false,
) =>
  renderToStaticMarkup(
    React.createElement(MatchCardList, { match: m, scope, hasDraft }),
  );

test.describe("transform", () => {
  test("carries scouting onto the display row, and only when it is set", () => {
    expect(match().scouting).toBe(true);
    expect(match({ scouting: false }).scouting).toBeUndefined();
  });
});

/** The scouting mark: the binoculars, named for a reader, with no pill. */
const MARK =
  /<span[^>]*data-scouting-mark[^>]*data-tooltip="Scouting"[^>]*><span data-component="Binoculars"[^>]*><\/span><span class="sr-only">Scouting<\/span><\/span>/;

test.describe("Scouting mark", () => {
  test("personal: the binoculars follow the opponent's name, with no pill", () => {
    const html = render(match());
    expect(html).toMatch(MARK);
    expect(html).toMatch(/Mia Torres<\/span><span[^>]*data-scouting-mark/);
    expect(html.match(OUTLINE)).toBeNull();
  });

  test("team: the binoculars sit in the Draft slot, after the player's name", () => {
    const html = render(match(), "team");
    expect(html).toMatch(/Ava Lind<\/span><span[^>]*data-scouting-mark/);
    expect(html.match(OUTLINE)).toBeNull();
  });

  test("a scouting row that is still a draft reads Draft, not Scouting", () => {
    for (const scope of ["personal", "team"] as const) {
      const html = render(match(), scope, true);
      expect(html).toMatch(pill("Draft"));
      expect(html).not.toMatch(MARK);
      expect(html.match(OUTLINE)).toHaveLength(1);
    }
  });

  test("a scouting team row whose seats both hold roster profiles draws one mark", () => {
    const m = match();
    const html = render(
      {
        ...m,
        player1: { ...m.player1, profileId: "prof-1" },
        player2: { ...m.player2, profileId: "prof-2" },
      },
      "team",
    );
    expect(html).toMatch(MARK);
    expect(html).not.toContain("Teammate");
    expect(html.match(OUTLINE)).toBeNull();
  });

  test("a row that is not scouting draws no mark", () => {
    const html = render(match({ scouting: false }));
    expect(html).not.toContain("Scouting");
    expect(html.match(OUTLINE)).toBeNull();
  });
});

test.describe("Result cell", () => {
  test("a scouting row draws the em dash and no ResultMark", () => {
    const html = render(match());
    expect(html).toMatch(/<span aria-hidden="true"[^>]*>—<\/span>/);
    expect(html).toContain("Scouting, no result");
    expect(html).not.toMatch(OUTCOME_WORD);
  });

  test("the same row, not scouting, keeps its ResultMark", () => {
    const html = render(match({ scouting: false }));
    expect(html).toMatch(OUTCOME_WORD);
    expect(html).not.toContain(">—<");
  });
});

test.describe("Title row count", () => {
  type Ready = {
    id: string;
    status?: string;
    practice?: boolean;
    scouting?: boolean;
  };
  const title = (scope: "personal" | "team", readyMatches: Ready[]) =>
    renderToStaticMarkup(
      React.createElement(MatchesTitleRow, { scope, readyMatches }),
    );
  const rows = (n: number, kind: Partial<Ready> = {}, prefix = "m") =>
    Array.from({ length: n }, (_, i) => ({
      id: `${prefix}${i}`,
      status: "completed",
      ...kind,
    }));

  test("appends '· N scouting' when N is above zero (team and personal)", () => {
    const list = [...rows(6), ...rows(2, { scouting: true }, "s")];
    expect(title("team", list)).toContain("6 matches · 2 scouting");
    expect(title("personal", list)).toContain("6 matches · 2 scouting");
  });

  test("with practice too: '· k practice · N scouting'", () => {
    const list = [
      ...rows(5),
      ...rows(2, { practice: true }, "p"),
      ...rows(1, { scouting: true }, "s"),
    ];
    expect(title("team", list)).toContain(
      "5 matches · 2 practice · 1 scouting",
    );
  });

  test("a row that is both practice and scouting counts once, as scouting", () => {
    const list = [
      ...rows(3),
      ...rows(1, { scouting: true, practice: true }, "x"),
    ];
    const html = title("team", list);
    expect(html).toContain("3 matches · 1 scouting");
    expect(html).not.toContain("practice");
  });

  test("with no scouting the line says nothing about it", () => {
    expect(title("team", rows(8))).toContain("8 on the program");
    expect(title("personal", rows(8))).toContain("8 analyzed");
    expect(title("team", rows(8))).not.toContain("scouting");
  });
});
