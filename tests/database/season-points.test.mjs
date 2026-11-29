import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

/**
 * `season_points` (20261129190000): several matches' points and shots in one
 * read. It runs as the caller, so it can hand back only rows their own select
 * policies return; and it answers in the per-match reads' own order.
 */

const MIGRATION = "20261129190000_season_points_batch.sql";
const A = "00000000-0000-4000-8000-00000000000a";
const B = "00000000-0000-4000-8000-00000000000b";
const HIDDEN = "00000000-0000-4000-8000-00000000000c";
const EMPTY = "00000000-0000-4000-8000-00000000000d";
const id = (n) => `00000000-0000-4000-8000-0000000000${n}`;

async function withDb(fn) {
  const db = new PGlite();
  try {
    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table points(
        id uuid primary key, match_id uuid not null, point_number int,
        set_number int, game_number int, set_score text, game_score text,
        point_score text, result_type text, won_by_player1 boolean,
        server_is_player1 boolean, is_break_point boolean,
        is_set_point boolean, is_match_point boolean, rally_length int,
        duration float8, video_time float8, flags jsonb);
      create table shots(
        id uuid primary key, point_id uuid not null, match_id uuid not null,
        shot_number int, is_player1 boolean, shot_type text, spin_type text,
        video_time float8, bounce_video_time float8, zone text, result text,
        contact_x float8, contact_y float8, landing_x float8, landing_y float8);
      alter table points enable row level security;
      alter table shots enable row level security;
      create policy p on points for select to authenticated using (match_id <> '${HIDDEN}');
      create policy s on shots for select to authenticated using (match_id <> '${HIDDEN}');
      grant select on points, shots to authenticated;
      insert into points(id, match_id, point_number, flags) values
        ('${id("a2")}', '${A}', 2, '[]'), ('${id("a1")}', '${A}', 1, '["let_replayed"]'),
        ('${id("b1")}', '${B}', 1, null), ('${id("c1")}', '${HIDDEN}', 1, null);
      insert into shots(id, point_id, match_id, shot_number, video_time, contact_y) values
        ('${id("e4")}', '${id("a1")}', '${A}', 0, null, 0.484999999999999),
        ('${id("e3")}', '${id("a1")}', '${A}', 0, 5, 1),
        ('${id("e2")}', '${id("a1")}', '${A}', 0, 4, 1),
        ('${id("e1")}', '${id("a1")}', '${A}', 1, 1, 1),
        ('${id("f1")}', '${id("c1")}', '${HIDDEN}', 1, 1, 1);
    `);
    await db.exec(
      await readFile(
        new URL(`../../supabase/migrations/${MIGRATION}`, import.meta.url),
        "utf8",
      ),
    );
    await fn(db);
  } finally {
    await db.close();
  }
}

const read = (db, ids) =>
  db
    .query("select * from public.season_points($1::uuid[]) order by match_id", [
      ids,
    ])
    .then((r) => r.rows);

test("one row per match with points, in the per-match reads' order", () =>
  withDb(async (db) => {
    await db.exec("set role authenticated");
    const rows = await read(db, [B, A, EMPTY]);
    assert.deepEqual(
      rows.map((r) => r.match_id),
      [A, B],
    );
    assert.deepEqual(
      rows[0].points.map((p) => p.point_number),
      [1, 2],
    );
    // Shot number, then when it was hit, an untimed one last.
    assert.deepEqual(
      rows[0].shots.map((s) => s.id),
      [id("e2"), id("e3"), id("e4"), id("e1")],
    );
    assert.equal(rows[0].shots[2].contact_y, 0.484999999999999);
    assert.deepEqual(rows[0].points[0].flags, ["let_replayed"]);
    assert.deepEqual(rows[1].shots, []);
  }));

test("a match the caller's policies hide has no row", () =>
  withDb(async (db) => {
    await db.exec("set role authenticated");
    assert.deepEqual(
      (await read(db, [A, HIDDEN])).map((r) => r.match_id),
      [A],
    );
  }));

test("signed out cannot call it", () =>
  withDb(async (db) => {
    await db.exec("set role anon");
    await assert.rejects(read(db, [A]), /permission denied/);
  }));
