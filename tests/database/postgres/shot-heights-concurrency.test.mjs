import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import {
  overlapping,
  postgresHarness,
  role,
} from "../fixtures/postgres-harness.mjs";
import {
  MATCH,
  NO_AD,
  P1,
  S1,
  id,
  point,
  save,
  setupMatchCheck,
  version,
} from "../fixtures/match-check.mjs";

/** save_match_check's tables with the shot label migrations over them. */
async function harness() {
  const p = await postgresHarness();
  try {
    await setupMatchCheck(p.db);
    await p.db.query(`
      create schema if not exists ask_private;
      alter table points add server_is_player1 boolean not null default true,
        add result_type text, add flags jsonb not null default '[]';
      alter table shots add match_id uuid, add shot_number int,
        add is_player1 boolean, add shot_type text, add spin_type text,
        add contact_y float8, add landing_y float8, add result text,
        add video_time real, add speed_mph float8;
      update shots set match_id = '${MATCH}', shot_number = 3,
        is_player1 = true, shot_type = 'Forehand', contact_y = 14,
        landing_y = 3, video_time = 10;
      create function net_attempt_shot(text, integer, double precision)
        returns boolean language sql immutable as $$ select $2 >= 3 $$;
    `);
    for (const name of [
      "20261230201419_shot_labels.sql",
      "20261230203551_shot_labels_drop_shot_rule.sql",
      "20261230204932_shot_labels_drop_shot_35.sql",
      "20261230233324_replace_shot_heights_lock_order.sql",
    ])
      await p.db.exec(
        await readFile(
          new URL(`../../../supabase/migrations/${name}`, import.meta.url),
          "utf8",
        ),
      );
    const a = await p.connect();
    const b = await p.connect();
    await role(a, null);
    await role(b, null);
    return { ...p, a, b };
  } catch (error) {
    await p.close();
    throw error;
  }
}

const storeHeights = (db) =>
  db.query("select replace_shot_heights($1, true, $2)", [
    MATCH,
    JSON.stringify([
      { contact_time: 10, peak_height_m: 5 },
      // Enough clean net crossings for the match to be trusted.
      ...Array.from({ length: 30 }, (_, i) => ({
        contact_time: 900000 + i,
        peak_height_m: 2,
        net_height_m: 1.5,
        landed_over: true,
      })),
    ]),
  ]);
const ending = async (db) =>
  (
    await db.query(
      "select ending from point_net_play where point_id = $1 and is_player1",
      [P1],
    )
  ).rows[0]?.ending;

async function waitUntilBlocked({ a, db }) {
  const first = (await a.query("select pg_backend_pid() pid")).rows[0].pid;
  for (let attempt = 0; attempt < 100; attempt++) {
    const { rows } = await db.query(
      "select 1 from pg_stat_activity where $1::int = any(pg_blocking_pids(pid))",
      [first],
    );
    if (rows.length > 0) return;
    await setTimeout(20);
  }
  assert.fail("The heights must wait for the save");
}

test("heights wait for a writer that changes points, and label what it wrote", async () => {
  const p = await harness();
  try {
    assert.equal(await ending(p.db), "opponent_error");
    const { loser } = await overlapping(
      p.a,
      p.b,
      p.db,
      () =>
        p.a.query("update points set won_by_player1 = false where id = $1", [
          P1,
        ]),
      () => storeHeights(p.b),
    );
    assert.ifError(loser.error);
    assert.equal(await ending(p.db), "own_error");
  } finally {
    await p.close();
  }
});

test("heights wait for a writer inserting shots, and label those too", async () => {
  const p = await harness();
  const late = id(22);
  try {
    const { loser } = await overlapping(
      p.a,
      p.b,
      p.db,
      () =>
        p.a.query(
          `insert into shots (id, point_id, match_id, shot_number, is_player1,
             shot_type, contact_y, landing_y, video_time)
           values ($1, $2, $3, 4, false, 'Forehand', 2, 20, 10)`,
          [late, P1, MATCH],
        ),
      () => storeHeights(p.b),
    );
    assert.ifError(loser.error);
    const { rows } = await p.db.query(
      "select count(*)::int n from shot_labels where shot_id = $1 and peak_height_m = 5",
      [late],
    );
    assert.equal(rows[0].n, 1);
  } finally {
    await p.close();
  }
});

test("heights arriving during a save wait for it instead of deadlocking", async () => {
  const p = await harness();
  try {
    // A label still to be made has to read-lock its shot.
    await p.db.query("delete from shot_labels where shot_id = $1", [S1]);
    const seen = await version(p.db);
    await p.a.query("begin");
    // save_match_check's first locks; it asks for the match's later.
    await p.a.query("select 1 from points where match_id = $1 for update", [
      MATCH,
    ]);
    await p.a.query("select 1 from shots where id = $1 for update", [S1]);
    const heights = storeHeights(p.b).then(
      () => null,
      (error) => error,
    );
    await waitUntilBlocked(p);
    assert.equal(
      await save(p.a, {
        version: seen,
        format_read: NO_AD,
        points: [point(P1, 1, false)],
      }),
      "saved",
    );
    await p.a.query("commit");
    assert.ifError(await heights);
    assert.equal(await ending(p.db), "own_error");
  } finally {
    await p.close();
  }
});
