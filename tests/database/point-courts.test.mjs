import { test } from "node:test";
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

/**
 * `ask_private.point_courts()` (20261208034833, as the later migrations restate it): the service court of every
 * point from where the server stood, the score only as its fallback.
 *
 * It runs the cases `tests/service-court.spec.ts` holds the TypeScript twin
 * (`courtFactsOf`, match-filters/score.ts) to, one match per case, so the
 * Video filter's Side and Ask's `court` cannot drift apart unnoticed.
 */

const MIGRATIONS = [
  "20261208034833_point_service_courts.sql",
  // Restates the function: only an in-serve's bounce is a position. Its
  // backfill calls rebuild_ask_point_facts(), stubbed in the fixture.
  "20261208171653_point_courts_in_serve_bounce.sql",
  // Restates it again: an in-serve's bounce outranks the contact.
  "20261209034702_point_courts_bounce_before_contact.sql",
  // And once more: a returned serve is in only inside a service box.
  "20261209211522_point_courts_returned_serve_in_box.sql",
];

const cases = JSON.parse(
  await readFile(
    new URL("../fixtures/service-court-cases.json", import.meta.url),
    "utf8",
  ),
);

async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table matches(id uuid primary key);
    create table points(
      id uuid primary key,
      match_id uuid not null references matches(id),
      point_number int not null,
      set_number int not null default 1,
      game_number int not null,
      point_score text,
      flags jsonb not null default '[]'::jsonb
    );
    create table shots(
      id uuid primary key default gen_random_uuid(),
      point_id uuid not null references points(id),
      shot_number int not null,
      shot_type text,
      result text,
      contact_x double precision, contact_y double precision,
      landing_x double precision, landing_y double precision
    );
    create function public.rebuild_ask_point_facts(match_ids uuid[]) returns integer
      language sql as $$ select 0 $$;
  `);
  for (const migration of MIGRATIONS) {
    await db.exec(
      await readFile(
        new URL(`../../supabase/migrations/${migration}`, import.meta.url),
        "utf8",
      ),
    );
  }
  return db;
}

async function seed(db, points) {
  const matchId = randomUUID();
  await db.query("insert into matches(id) values ($1)", [matchId]);
  let number = 0;
  for (const point of points) {
    number += 1;
    const pointId = randomUUID();
    await db.query(
      "insert into points(id, match_id, point_number, game_number, point_score) values ($1, $2, $3, $4, $5)",
      [pointId, matchId, number, point.game, point.score],
    );
    for (const s of [...point.serves, ...(point.strokes ?? [])]) {
      await db.query(
        `insert into shots(point_id, shot_number, shot_type, result, contact_x, contact_y, landing_x, landing_y)
         values ($1, $2, $3, $4, $5, $6, $7, $8)`,
        [pointId, s.n, s.type, s.result, s.cx, s.cy, s.lx, s.ly],
      );
    }
  }
  return matchId;
}

async function courts(db, matchIds) {
  const { rows } = await db.query(
    `select p.match_id, c.court, c.court_source, c.court_mismatch
       from ask_private.point_courts($1::uuid[]) c
       join points p on p.id = c.point_id
      order by p.match_id, p.point_number`,
    [matchIds],
  );
  return rows;
}

for (const scenario of cases) {
  test(scenario.name, async () => {
    const db = await fixture();
    const matchId = await seed(db, scenario.points);
    const rows = await courts(db, [matchId]);
    assert.deepEqual(
      rows.map((r) => [r.court, r.court_source, r.court_mismatch]),
      scenario.points.map((p) => p.expect),
    );
  });
}

test("each match is judged on its own when several are rebuilt together", async () => {
  const db = await fixture();
  const ids = [];
  for (const scenario of cases) ids.push(await seed(db, scenario.points));
  const rows = await courts(db, ids);
  for (const [i, scenario] of cases.entries()) {
    assert.deepEqual(
      rows
        .filter((r) => r.match_id === ids[i])
        .map((r) => [r.court, r.court_source, r.court_mismatch]),
      scenario.points.map((p) => p.expect),
      scenario.name,
    );
  }
});

test("a replayed let is no point: it gets no court and shifts nobody's place in the game", async () => {
  const db = await fixture();
  const matchId = await seed(db, [
    { game: 1, score: null, serves: [] },
    { game: 1, score: null, serves: [] },
    { game: 1, score: null, serves: [] },
  ]);
  await db.query(
    `update points set flags = '["let_replayed"]'::jsonb where match_id = $1 and point_number = 2`,
    [matchId],
  );
  const rows = await courts(db, [matchId]);
  assert.deepEqual(
    rows.map((r) => r.court),
    ["Deuce", "Ad"],
  );
});

test("nobody but the owner may call it", async () => {
  const db = await fixture();
  const { rows } = await db.query(
    `select has_function_privilege('anon', 'ask_private.point_courts(uuid[])', 'execute') as anon,
            has_function_privilege('authenticated', 'ask_private.point_courts(uuid[])', 'execute') as authenticated`,
  );
  assert.deepEqual(rows[0], { anon: false, authenticated: false });
});
