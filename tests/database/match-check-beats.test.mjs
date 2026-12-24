import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// match_check_beats: one row a minute, the server's alone, gone with its match.

const match = "00000000-0000-4000-8000-000000000001";
const user = "00000000-0000-4000-8000-000000000002";
let db;

const beat = () =>
  db.query(
    `insert into match_check_beats values ($1, $2, '2026-12-24T03:15:00Z')
     on conflict do nothing`,
    [match, user],
  );

before(async () => {
  db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table users(id uuid primary key);
    create table matches(id uuid primary key);
    insert into users values ('${user}');
    insert into matches values ('${match}');
  `);
  await db.exec(
    await readFile(
      new URL(
        "../../supabase/migrations/20261224040000_match_check_beats.sql",
        import.meta.url,
      ),
      "utf8",
    ),
  );
});
after(() => db.close());

test("a signed-in user can neither read nor add a minute", async () => {
  for (const role of ["anon", "authenticated"]) {
    await db.exec(`set role ${role}`);
    await assert.rejects(
      db.query("select * from match_check_beats"),
      /permission/,
    );
    await assert.rejects(beat(), /permission/);
    await db.exec("reset role");
  }
});

test("the same minute twice is one row, and it goes with the match", async () => {
  await beat();
  await beat();
  const count = async () =>
    (await db.query("select count(*)::int n from match_check_beats")).rows[0].n;
  assert.equal(await count(), 1);
  await db.query("delete from matches where id = $1", [match]);
  assert.equal(await count(), 0);
});
