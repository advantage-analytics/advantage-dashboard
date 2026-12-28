import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { wizardSeatSchools } from "@/lib/data/match-crests";

import { createLoader } from "./fixtures/vm-modules";

/**
 * T17 — the 20px crest left of each player's name in the upload wizard's
 * score grid (`ScoreBlock.tsx`), fed by `wizardSeatSchools()`
 * (`match-crests.ts`) exactly as `DetailsStepContent` feeds it.
 *
 * `ScoreBlock` renders FOR REAL through `createLoader()`; only the tiebreak
 * help's popover is stubbed, as `upload-score-help.spec.ts` does. No server,
 * no database.
 *
 * Seat order is load-bearing (`docs/ui-revamp-guardrails.md`): the crest is
 * purely visual, so every case also checks that the player row is still drawn
 * first and its cells still carry the player's label.
 */

const popover = {
  Popover: ({ children }: { children: React.ReactNode }) =>
    React.createElement(React.Fragment, null, children),
  PopoverTrigger: ({ children }: { children: React.ReactNode }) => children,
  PopoverContent: ({ children }: { children: React.ReactNode }) =>
    React.createElement("div", null, children),
};

const loader = createLoader({
  stubs: { "@/components/ui/popover": popover },
});
const { ScoreBlock } = loader.load(
  "src/components/dashboard/matches/new-match-wizard/ScoreBlock.tsx",
) as { ScoreBlock: React.ComponentType<Record<string, unknown>> };

type Seats = Parameters<typeof wizardSeatSchools>[0];

function render(seats: Seats | null, names = ["Jake Sterling", "Alex Lopes"]) {
  const crests = seats
    ? (() => {
        const s = wizardSeatSchools(seats);
        return { player: s.player1, opponent: s.player2 };
      })()
    : undefined;
  return renderToStaticMarkup(
    React.createElement(ScoreBlock, {
      formData: {
        bestOf: "3",
        adScoring: false,
        playerScores: [6, 7],
        opponentScores: [4, 5],
        playerTiebreaks: [],
        opponentTiebreaks: [],
        numberOfSets: undefined,
      },
      playerName: names[0],
      opponentName: names[1],
      fromLine: false,
      onScoreChange: () => {},
      onTiebreakChange: () => {},
      onSetsChange: () => {},
      crests,
    }),
  );
}

/** Each score row's markup, in document order: player first, then opponent. */
function rows(html: string): string[] {
  const out: string[] = [];
  const re = /<div class="flex items-center gap-4">/g;
  const starts = [...html.matchAll(re)].map((m) => m.index ?? 0);
  for (let i = 0; i < starts.length; i++) {
    out.push(html.slice(starts[i], starts[i + 1] ?? html.length));
  }
  return out;
}

/** What the crest slot left of a row's name is: a school, empty, or none. */
function slot(row: string): "school" | "empty" | "none" {
  const m = row.match(/data-score-crest="(school|empty)"/);
  return m ? (m[1] as "school" | "empty") : "none";
}

/** The seat order is untouched: the player's cells come in the first row. */
function expectSeatsInOrder(html: string, player: string, opponent: string) {
  const [first, second] = rows(html);
  expect(first).toContain(`aria-label="${player}, set 1"`);
  expect(first).not.toContain(`aria-label="${opponent}, set 1"`);
  expect(second).toContain(`aria-label="${opponent}, set 1"`);
}

const OSU = {
  id: "osu",
  schoolName: "Ohio State University",
  shortCode: "OSU",
  crestUrl: "https://crests/osu.png",
  conference: null,
  division: null,
};

test.describe("ScoreBlock seat crests", () => {
  test("no school on either side draws no crest slot", () => {
    for (const html of [
      render(null),
      // A personal upload with no "their team" answer: nothing to draw.
      render({ scouting: false, teamProgram: null }),
    ]) {
      const [p, o] = rows(html);
      expect(slot(p)).toBe("none");
      expect(slot(o)).toBe("none");
      expect(html).not.toContain("size-[20px]");
      expectSeatsInOrder(html, "Jake Sterling", "Alex Lopes");
    }
  });

  test("a scouting match draws a crest beside each side's school", () => {
    const html = render({
      scouting: true,
      teamProgram: { name: "ZZ Test Program", crestUrl: "https://crests/zz" },
      playerTeamProgram: OSU,
      opponentTeamSchool: "University of Virginia",
    });
    const [p, o] = rows(html);
    expect(slot(p)).toBe("school");
    expect(slot(o)).toBe("school");
    // Seat one is the scouted player's school, never the recording program.
    expect(p).toContain('src="https://crests/osu.png"');
    expect(p).not.toContain("https://crests/zz");
    expect(p).toContain("size-[20px]");
    // A typed school has no image: its letters, as `ProgramCrest` draws them.
    expect(o).not.toContain("<img");
    expect(o).toMatch(/size-\[20px\][^>]*>UV</);
    // Left of the name.
    expect(p.indexOf("data-score-crest")).toBeLessThan(
      p.indexOf("Jake Sterling"),
    );
    expectSeatsInOrder(html, "Jake Sterling", "Alex Lopes");
  });

  test("a team upload's player row carries the workspace program", () => {
    const html = render({
      scouting: false,
      teamProgram: { name: "ZZ Test Program", crestUrl: null },
      opponentTeamProgram: OSU,
    });
    const [p, o] = rows(html);
    expect(slot(p)).toBe("school");
    expect(p).toMatch(/size-\[20px\][^>]*>ZP</);
    expect(slot(o)).toBe("school");
    expect(o).toContain('src="https://crests/osu.png"');
    expectSeatsInOrder(html, "Jake Sterling", "Alex Lopes");
  });

  test("one side with a school keeps an empty slot of the same width on the other", () => {
    // A team upload against a hitting partner with no school.
    const team = render({
      scouting: false,
      teamProgram: { name: "ZZ Test Program", crestUrl: null },
    });
    const [tp, to] = rows(team);
    expect(slot(tp)).toBe("school");
    expect(slot(to)).toBe("empty");
    expect(to).toMatch(
      /<span aria-hidden="true" data-score-crest="empty" class="size-\[20px\] shrink-0"><\/span>/,
    );
    expectSeatsInOrder(team, "Jake Sterling", "Alex Lopes");

    // A personal upload: the player's form holds no school of their own, the
    // opponent's team does — the player's row keeps the empty slot.
    const personal = render(
      {
        scouting: false,
        teamProgram: null,
        opponentTeamProgram: OSU,
      },
      ["You", "Sam Ortiz"],
    );
    const [pp, po] = rows(personal);
    expect(slot(pp)).toBe("empty");
    expect(pp).toContain("size-[20px] shrink-0");
    expect(slot(po)).toBe("school");
    expect(po).toContain('src="https://crests/osu.png"');
    expectSeatsInOrder(personal, "You", "Sam Ortiz");
  });

  test("a teammate wears the recording program's crest; nobody else does", () => {
    const teamProgram = { name: "UCLA", crestUrl: "https://crests/ucla.png" };
    const ucla = { ...teamProgram, shortCode: null };
    const seats = (over: Partial<Seats>) =>
      wizardSeatSchools({
        scouting: false,
        teamProgram,
        opponentIsTeammate: true,
        ...over,
      });
    expect(seats({})).toEqual({ player1: ucla, player2: ucla });
    expect(seats({ opponentIsTeammate: false }).player2).toBeNull();
    expect(seats({ scouting: true }).player2).toBeNull();
  });

  test("wizardSeatSchools never lends seat one's school to seat two", () => {
    const seats = wizardSeatSchools({
      scouting: true,
      teamProgram: { name: "ZZ Test Program", crestUrl: null },
      playerTeamSchool: "  ",
      opponentTeamProgram: OSU,
    });
    expect(seats.player1).toBeNull();
    expect(seats.player2).toEqual({
      name: "Ohio State University",
      crestUrl: "https://crests/osu.png",
      shortCode: "OSU",
    });
  });
});
