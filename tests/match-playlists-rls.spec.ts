import { expect, test } from "@playwright/test";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";

import {
  ANON_KEY,
  HAVE_ENV,
  INSUFFICIENT_PRIVILEGE,
  SKIP_REASON,
  SUPABASE_URL,
  type Session,
  createAdminClient,
  runMarker,
} from "./fixtures/live-db";
import { clearPoolLeftovers, poolLogins } from "./fixtures/live-db-pool";

/**
 * `20261215120000_match_playlists.sql`'s RLS, proven against the live
 * database rather than the migration's own claims:
 *
 *  1. A team match, five readers:
 *     - staff reads and writes a playlist and its items;
 *     - a player sees nothing while the playlist is hidden;
 *     - a player reads it once `visible_to_players` is on, and still cannot
 *       write;
 *     - a member of another program sees nothing;
 *     - an opponent who claimed their player profile can read the MATCH (seat
 *       two grants that) and still sees no playlist: a coach's playlist does
 *       not reach the other side of the net.
 *  2. A personal match: its creator reads and writes; nobody else reads it,
 *     shown or not.
 *  3. anon: nothing.
 *
 * Every write under test goes through a signed-in client. Fixture rows are
 * made by the service-role client under a per-run marker and deleted in
 * `afterAll`; playlists and their items go with their match.
 *
 * Like every live spec it skips against the production project unless
 * `LIVE_DB_ALLOW_PROD=1` (never set in a gate) — `tests/fixtures/live-db.ts`.
 *
 * A crashed run is findable by hand:
 * `select * from programs where program_key like 'match-playlists-rls-%'`,
 * and the next run's `beforeAll` sweeps it.
 *
 * Run on demand:  npx playwright test tests/match-playlists-rls.spec.ts
 */

const UNDEFINED_TABLE = "PGRST205";
const CHECK_VIOLATION = "23514";
const PREFIX = "match-playlists-rls";
const { mark: MARK } = runMarker(PREFIX);

/** Pool slots, prefixed with this spec's name so no other spec draws them. */
const SLOTS = [
  "match-playlists-rls-staff",
  "match-playlists-rls-player",
  "match-playlists-rls-other-member",
  "match-playlists-rls-opponent",
  "match-playlists-rls-solo",
];

test.describe("match playlists RLS (live)", () => {
  test.describe.configure({ mode: "serial", timeout: 60_000 });
  test.skip(!HAVE_ENV, SKIP_REASON);

  let admin: SupabaseClient;
  let tableMissing: string | null = null;

  let staff: Session; // the team's staff
  let player: Session; // the team's player
  let otherMember: Session; // coach of ANOTHER program
  let opponent: Session; // claimed the opposing player's profile; in no program
  let solo: Session; // owns a personal match

  const programIds: string[] = [];
  const matchIds: string[] = [];
  let teamMatchId: string;
  let soloMatchId: string;
  /** Three points of the team match, in order. */
  let teamPointIds: string[];
  let soloPointId: string;

  /** The team playlist every reader below is tested against. */
  let teamPlaylistId: string;

  const playlistsSeenBy = async (who: SupabaseClient, matchId: string) => {
    const res = await who
      .from("match_playlists")
      .select("id")
      .eq("match_id", matchId);
    expect(res.error).toBeNull();
    return (res.data ?? []).map((row) => row.id as string);
  };

  const itemsSeenBy = async (who: SupabaseClient, playlistId: string) => {
    const res = await who
      .from("match_playlist_items")
      .select("point_id")
      .eq("playlist_id", playlistId);
    expect(res.error).toBeNull();
    return (res.data ?? []).map((row) => row.point_id as string);
  };

  /** The playlist as the database holds it, read past row security. */
  const stored = async (playlistId: string) => {
    const playlist = await admin
      .from("match_playlists")
      .select("name, note, visible_to_players")
      .eq("id", playlistId)
      .maybeSingle();
    if (playlist.error) throw new Error(`stored: ${playlist.error.message}`);
    const items = await admin
      .from("match_playlist_items")
      .select("point_id")
      .eq("playlist_id", playlistId);
    if (items.error) throw new Error(`stored items: ${items.error.message}`);
    return {
      playlist: playlist.data,
      pointIds: items.data.map((row) => row.point_id as string).sort(),
    };
  };

  /**
   * Every write a non-writer could try on the team match and its playlist:
   * each is refused or touches no row, and the playlist is left as it was.
   * `sparePointId` is a point of the match that is not in the playlist, so a
   * refused insert is refused by the policy and not by the primary key.
   */
  const expectNoWrites = async (who: Session, sparePointId: string) => {
    const before = await stored(teamPlaylistId);

    const create = await who.client
      .from("match_playlists")
      .insert({ match_id: teamMatchId, name: "Not mine to make" });
    expect(create.error?.code).toBe(INSUFFICIENT_PRIVILEGE);

    const rename = await who.client
      .from("match_playlists")
      .update({ name: "Renamed", visible_to_players: false })
      .eq("id", teamPlaylistId)
      .select("id");
    expect(rename.data ?? []).toHaveLength(0);

    const remove = await who.client
      .from("match_playlists")
      .delete()
      .eq("id", teamPlaylistId)
      .select("id");
    expect(remove.data ?? []).toHaveLength(0);

    const addItem = await who.client
      .from("match_playlist_items")
      .insert({ playlist_id: teamPlaylistId, point_id: sparePointId });
    expect(addItem.error?.code).toBe(INSUFFICIENT_PRIVILEGE);

    const removeItem = await who.client
      .from("match_playlist_items")
      .delete()
      .eq("playlist_id", teamPlaylistId)
      .select("point_id");
    expect(removeItem.data ?? []).toHaveLength(0);

    const addMany = await who.client.rpc("add_match_playlist_points", {
      p_playlist_id: teamPlaylistId,
      p_point_ids: [sparePointId],
    });
    expect(addMany.error?.code).toBe(INSUFFICIENT_PRIVILEGE);

    expect(await stored(teamPlaylistId)).toEqual(before);
    const count = await admin
      .from("match_playlists")
      .select("id", { count: "exact", head: true })
      .eq("match_id", teamMatchId);
    expect(count.count).toBe(1);
  };

  test.beforeAll(async () => {
    test.setTimeout(180_000);
    admin = createAdminClient();

    const probe = await admin.from("match_playlists").select("id").limit(1);
    if (probe.error?.code === UNDEFINED_TABLE) {
      tableMissing =
        "public.match_playlists does not exist — migration " +
        "20261215120000_match_playlists.sql has not been applied.";
      return;
    }
    if (probe.error) throw new Error(`probe: ${probe.error.message}`);

    // What an interrupted run left: memberships the pool would refuse, then
    // this file's matches and programs by marker. Playlists go with the
    // matches; members and roster profiles with the programs.
    await clearPoolLeftovers(admin, SLOTS);
    const staleMatches = await admin
      .from("matches")
      .delete()
      .like("tournament_name", `${PREFIX}-%`);
    if (staleMatches.error) {
      throw new Error(`matches sweep: ${staleMatches.error.message}`);
    }
    const stalePrograms = await admin
      .from("programs")
      .delete()
      .like("program_key", `${PREFIX}-%`);
    if (stalePrograms.error) {
      throw new Error(`programs sweep: ${stalePrograms.error.message}`);
    }

    [staff, player, otherMember, opponent, solo] = await poolLogins(
      admin,
      SLOTS,
    );

    const programs = await admin
      .from("programs")
      .insert([
        // school_group must differ: programs_group_team_key is unique on
        // (school_group, team).
        {
          program_key: `${MARK}-a`,
          school_group: `${MARK}-a`,
          school_name: `ZZ RLS playlists A ${MARK}`,
          team: "mens",
          status: "active",
        },
        {
          program_key: `${MARK}-b`,
          school_group: `${MARK}-b`,
          school_name: `ZZ RLS playlists B ${MARK}`,
          team: "mens",
          status: "active",
        },
      ])
      .select("id, program_key");
    if (programs.error) throw new Error(`programs: ${programs.error.message}`);
    const teamProgramId = programs.data.find(
      (p) => p.program_key === `${MARK}-a`,
    )!.id as string;
    const otherProgramId = programs.data.find(
      (p) => p.program_key === `${MARK}-b`,
    )!.id as string;
    programIds.push(teamProgramId, otherProgramId);

    const members = await admin.from("program_members").insert([
      { program_id: teamProgramId, user_id: staff.userId, role: "staff" },
      { program_id: teamProgramId, user_id: player.userId, role: "player" },
      // Staff of their own program, so "not this program" is all that keeps
      // them out.
      {
        program_id: otherProgramId,
        user_id: otherMember.userId,
        role: "coach",
      },
    ]);
    if (members.error) throw new Error(`members: ${members.error.message}`);

    // The opposing player's profile on the OTHER program's roster, claimed by
    // a login that belongs to no program.
    const profile = await admin
      .from("program_players")
      .insert({
        program_id: otherProgramId,
        first_name: "ZZ",
        last_name: "Opponent",
        claimed_by_user_id: opponent.userId,
        claimed_at: new Date().toISOString(),
      })
      .select("id")
      .single();
    if (profile.error) throw new Error(`profile: ${profile.error.message}`);

    const matches = await admin
      .from("matches")
      .insert([
        {
          player1_name: "ZZ Team Player",
          player2_name: "ZZ Opponent",
          // Seat two is what lets the claimed opponent read the match.
          player2_id: profile.data.id,
          date: "2026-12-01T00:00:00Z",
          program_id: teamProgramId,
          created_by: staff.userId,
          tournament_name: `${MARK}-team`,
        },
        {
          player1_name: "ZZ Solo",
          player2_name: "ZZ Opponent",
          date: "2026-12-01T00:00:00Z",
          created_by: solo.userId,
          tournament_name: `${MARK}-solo`,
        },
      ])
      .select("id, program_id");
    if (matches.error) throw new Error(`matches: ${matches.error.message}`);
    teamMatchId = matches.data.find((m) => m.program_id)!.id as string;
    soloMatchId = matches.data.find((m) => !m.program_id)!.id as string;
    matchIds.push(teamMatchId, soloMatchId);

    const point = (match_id: string, point_number: number) => ({
      match_id,
      point_number,
      set_number: 1,
      game_number: 1,
      server_is_player1: true,
      won_by_player1: true,
    });
    const points = await admin
      .from("points")
      .insert([
        point(teamMatchId, 1),
        point(teamMatchId, 2),
        point(teamMatchId, 3),
        point(soloMatchId, 1),
      ])
      .select("id, match_id, point_number");
    if (points.error) throw new Error(`points: ${points.error.message}`);
    teamPointIds = points.data
      .filter((p) => p.match_id === teamMatchId)
      .sort((a, b) => a.point_number - b.point_number)
      .map((p) => p.id as string);
    soloPointId = points.data.find((p) => p.match_id === soloMatchId)!
      .id as string;
  });

  test.beforeEach(() => {
    test.skip(tableMissing !== null, tableMissing ?? "");
  });

  test.afterAll(async () => {
    test.setTimeout(180_000);
    if (!admin || tableMissing !== null) return;
    // Matches cascade to points, playlists and playlist items.
    if (matchIds.length > 0) {
      await admin.from("matches").delete().in("id", matchIds);
    }
    // Children before parents, by program: the pool users stay, so nothing
    // cascades from them.
    if (programIds.length > 0) {
      await admin.from("program_players").delete().in("program_id", programIds);
      await admin.from("program_members").delete().in("program_id", programIds);
      await admin.from("programs").delete().in("id", programIds);
    }
  });

  // ── team match ─────────────────────────────────────────────────────────

  test("staff reads and writes a team match's playlist and its items", async () => {
    const created = await staff.client
      .from("match_playlists")
      .insert({ match_id: teamMatchId, name: "Break points" })
      .select("id, created_by, visible_to_players")
      .single();
    expect(created.error).toBeNull();
    expect(created.data!.created_by).toBe(staff.userId);
    // A new playlist starts hidden.
    expect(created.data!.visible_to_players).toBe(false);
    teamPlaylistId = created.data!.id as string;

    const edited = await staff.client
      .from("match_playlists")
      .update({ note: "Watch the second serve" })
      .eq("id", teamPlaylistId)
      .select("note")
      .single();
    expect(edited.error).toBeNull();
    expect(edited.data!.note).toBe("Watch the second serve");

    const addOne = await staff.client
      .from("match_playlist_items")
      .insert({ playlist_id: teamPlaylistId, point_id: teamPointIds[0] })
      .select("added_by")
      .single();
    expect(addOne.error).toBeNull();
    expect(addOne.data!.added_by).toBe(staff.userId);

    // The bulk add skips the point already in and counts only the new one.
    const addMany = await staff.client.rpc("add_match_playlist_points", {
      p_playlist_id: teamPlaylistId,
      p_point_ids: [teamPointIds[0], teamPointIds[1]],
    });
    expect(addMany.error).toBeNull();
    expect(addMany.data).toBe(1);

    // A point of another match is refused for every caller, staff included.
    const foreign = await staff.client
      .from("match_playlist_items")
      .insert({ playlist_id: teamPlaylistId, point_id: soloPointId });
    expect(foreign.error?.code).toBe(CHECK_VIOLATION);

    const removed = await staff.client
      .from("match_playlist_items")
      .delete()
      .eq("playlist_id", teamPlaylistId)
      .eq("point_id", teamPointIds[1])
      .select("point_id");
    expect(removed.error).toBeNull();
    expect(removed.data).toHaveLength(1);

    expect(await playlistsSeenBy(staff.client, teamMatchId)).toEqual([
      teamPlaylistId,
    ]);
    expect(await itemsSeenBy(staff.client, teamPlaylistId)).toEqual([
      teamPointIds[0],
    ]);

    // Staff also deletes: a second playlist, made and removed.
    const scratch = await staff.client
      .from("match_playlists")
      .insert({ match_id: teamMatchId, name: "Scratch" })
      .select("id")
      .single();
    expect(scratch.error).toBeNull();
    const dropped = await staff.client
      .from("match_playlists")
      .delete()
      .eq("id", scratch.data!.id)
      .select("id");
    expect(dropped.error).toBeNull();
    expect(dropped.data).toHaveLength(1);
  });

  test("created_by cannot be spoofed", async () => {
    const insert = await staff.client.from("match_playlists").insert({
      match_id: teamMatchId,
      name: "Spoofed",
      created_by: player.userId,
    });
    expect(insert.error?.code).toBe(INSUFFICIENT_PRIVILEGE);
  });

  test("a player sees nothing of a hidden playlist", async () => {
    // The match itself is theirs to read; only the playlist is hidden.
    const match = await player.client
      .from("matches")
      .select("id")
      .eq("id", teamMatchId);
    expect(match.data).toHaveLength(1);

    expect(await playlistsSeenBy(player.client, teamMatchId)).toEqual([]);
    expect(await itemsSeenBy(player.client, teamPlaylistId)).toEqual([]);
    await expectNoWrites(player, teamPointIds[2]);
  });

  test("a player reads a shown playlist and cannot write it", async () => {
    const shown = await staff.client
      .from("match_playlists")
      .update({ visible_to_players: true })
      .eq("id", teamPlaylistId)
      .select("visible_to_players")
      .single();
    expect(shown.error).toBeNull();
    expect(shown.data!.visible_to_players).toBe(true);

    expect(await playlistsSeenBy(player.client, teamMatchId)).toEqual([
      teamPlaylistId,
    ]);
    expect(await itemsSeenBy(player.client, teamPlaylistId)).toEqual([
      teamPointIds[0],
    ]);
    await expectNoWrites(player, teamPointIds[2]);
  });

  // From here on the team playlist stays shown: the strongest case for each
  // outsider is the one where a player of the team could read it.

  test("a member of another program sees nothing", async () => {
    expect(await playlistsSeenBy(otherMember.client, teamMatchId)).toEqual([]);
    expect(await itemsSeenBy(otherMember.client, teamPlaylistId)).toEqual([]);
    await expectNoWrites(otherMember, teamPointIds[2]);
  });

  test("an opponent with a claimed profile reads the match and no playlist", async () => {
    // The door this spec exists for: seat two hands the claimed opponent the
    // match and its points. If this stops being true the two assertions
    // after it prove nothing.
    const match = await opponent.client
      .from("matches")
      .select("id")
      .eq("id", teamMatchId);
    expect(match.error).toBeNull();
    expect(match.data).toHaveLength(1);
    const points = await opponent.client
      .from("points")
      .select("id")
      .eq("match_id", teamMatchId);
    expect(points.data).toHaveLength(3);

    expect(await playlistsSeenBy(opponent.client, teamMatchId)).toEqual([]);
    expect(await itemsSeenBy(opponent.client, teamPlaylistId)).toEqual([]);
    await expectNoWrites(opponent, teamPointIds[2]);
  });

  // ── personal match ─────────────────────────────────────────────────────

  test("a personal match's owner reads and writes; nobody else reads", async () => {
    const created = await solo.client
      .from("match_playlists")
      .insert({ match_id: soloMatchId, name: "My best returns" })
      .select("id, created_by")
      .single();
    expect(created.error).toBeNull();
    expect(created.data!.created_by).toBe(solo.userId);
    const soloPlaylistId = created.data!.id as string;

    const added = await solo.client.rpc("add_match_playlist_points", {
      p_playlist_id: soloPlaylistId,
      p_point_ids: [soloPointId],
    });
    expect(added.error).toBeNull();
    expect(added.data).toBe(1);

    // Shown, so the eye is not what keeps the others out.
    const edited = await solo.client
      .from("match_playlists")
      .update({ name: "Best returns", visible_to_players: true })
      .eq("id", soloPlaylistId)
      .select("name")
      .single();
    expect(edited.error).toBeNull();
    expect(edited.data!.name).toBe("Best returns");

    expect(await playlistsSeenBy(solo.client, soloMatchId)).toEqual([
      soloPlaylistId,
    ]);
    expect(await itemsSeenBy(solo.client, soloPlaylistId)).toEqual([
      soloPointId,
    ]);

    for (const stranger of [staff, player, otherMember, opponent]) {
      expect(await playlistsSeenBy(stranger.client, soloMatchId)).toEqual([]);
      expect(await itemsSeenBy(stranger.client, soloPlaylistId)).toEqual([]);
      const insert = await stranger.client
        .from("match_playlists")
        .insert({ match_id: soloMatchId, name: "Not mine to make" });
      expect(insert.error?.code).toBe(INSUFFICIENT_PRIVILEGE);
    }

    const removedItem = await solo.client
      .from("match_playlist_items")
      .delete()
      .eq("playlist_id", soloPlaylistId)
      .select("point_id");
    expect(removedItem.error).toBeNull();
    expect(removedItem.data).toHaveLength(1);

    const dropped = await solo.client
      .from("match_playlists")
      .delete()
      .eq("id", soloPlaylistId)
      .select("id");
    expect(dropped.error).toBeNull();
    expect(dropped.data).toHaveLength(1);
  });

  // ── anon ───────────────────────────────────────────────────────────────

  test("signed out reads nothing", async () => {
    // The shown team playlist and its item exist, so an empty answer here is
    // a refusal and not an empty table.
    expect((await stored(teamPlaylistId)).pointIds).toHaveLength(1);

    const anon = createClient(SUPABASE_URL!, ANON_KEY!, {
      auth: { persistSession: false },
    });
    for (const table of ["match_playlists", "match_playlist_items"]) {
      const res = await anon.from(table).select("*").limit(1);
      expect(res.data ?? []).toHaveLength(0);
    }

    const add = await anon.rpc("add_match_playlist_points", {
      p_playlist_id: teamPlaylistId,
      p_point_ids: [teamPointIds[2]],
    });
    expect(add.error).not.toBeNull();
    expect((await stored(teamPlaylistId)).pointIds).toHaveLength(1);
  });
});
