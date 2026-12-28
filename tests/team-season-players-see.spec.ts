import { expect, test } from "@playwright/test";
import type { SupabaseClient } from "@supabase/supabase-js";

import type { PlayerMatchSide } from "@/lib/data/player-profile-server";
import { sidesPlayersMaySee } from "@/lib/data/team-season-server";

/**
 * Team Statistics is built from the program's matches. A player must not
 * read there what staff withhold from players on the match reports:
 * "Players see Statistics and Visualizations" and a match's own override.
 */

const side = (id: string) =>
  ({ match: { id }, isPlayer1: true }) as unknown as PlayerMatchSide;
const SIDES = [side("m1"), side("m2"), side("m3")];

function db(opts: {
  team: boolean | null;
  settings?: Record<string, unknown>[];
  fail?: "programs" | "match_player_settings";
}) {
  const asked: string[] = [];
  const answer = (table: string) =>
    opts.fail === table
      ? { data: null, error: { message: "boom" } }
      : table === "programs"
        ? { data: { players_see_insights: opts.team }, error: null }
        : { data: opts.settings ?? [], error: null };
  const client = {
    from(table: string) {
      asked.push(table);
      const chain = {
        select: () => chain,
        eq: () => chain,
        in: () => chain,
        maybeSingle: async () => answer(table),
        returns: async () => answer(table),
      };
      return chain;
    },
  } as unknown as SupabaseClient;
  return { client, asked };
}

const ids = (sides: PlayerMatchSide[]) => sides.map((s) => s.match.id);

test("staff and a member with no role read every match, and nothing is asked", async () => {
  for (const role of ["owner", "coach", "staff", null] as const) {
    const { client, asked } = db({ team: false });
    const seen = await sidesPlayersMaySee(
      client,
      "p1",
      role,
      "statistics",
      SIDES,
    );
    expect(ids(seen)).toEqual(["m1", "m2", "m3"]);
    expect(asked).toEqual([]);
  }
});

test("a player: the team's default, with each match's own override over it", async () => {
  const shown = await sidesPlayersMaySee(
    db({
      team: true,
      settings: [{ match_id: "m2", players_see_statistics: false }],
    }).client,
    "p1",
    "player",
    "statistics",
    SIDES,
  );
  expect(ids(shown)).toEqual(["m1", "m3"]);

  const hidden = await sidesPlayersMaySee(
    db({
      team: false,
      settings: [
        { match_id: "m2", players_see_statistics: true },
        { match_id: "m3", players_see_statistics: null },
      ],
    }).client,
    "p1",
    "player",
    "statistics",
    SIDES,
  );
  expect(ids(hidden)).toEqual(["m2"]);
});

test("each view is read from its own column", async () => {
  const settings = [
    {
      match_id: "m1",
      players_see_statistics: false,
      players_see_visualizations: true,
    },
  ];
  const stats = await sidesPlayersMaySee(
    db({ team: true, settings }).client,
    "p1",
    "player",
    "statistics",
    SIDES,
  );
  const courts = await sidesPlayersMaySee(
    db({ team: true, settings }).client,
    "p1",
    "player",
    "visualizations",
    SIDES,
  );
  expect(ids(stats)).toEqual(["m2", "m3"]);
  expect(ids(courts)).toEqual(["m1", "m2", "m3"]);
});

test("a setting that cannot be read hides everything from a player", async () => {
  for (const fail of ["programs", "match_player_settings"] as const) {
    const seen = await sidesPlayersMaySee(
      db({ team: true, fail }).client,
      "p1",
      "player",
      "statistics",
      SIDES,
    );
    expect(seen).toEqual([]);
  }
});
