/** Run: node --test tests/database/ask-plan-limits.test.mjs
 * Isolated PostgreSQL contract test for `20261129180000_ask_plan_limits.sql`,
 * executed byte-for-byte TWICE over the ledger it alters (the migration that
 * made it, then the one that uncapped admins), so its re-runnability is under
 * test too.
 *
 * Not proven: PostgREST, the deployed grants (the fixture models the default
 * privileges), or two sessions racing for one question: PGlite has one.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const read = (name) =>
  readFile(
    new URL(`../../supabase/migrations/${name}`, import.meta.url),
    "utf8",
  );
const ledger = await read("20261011191432_ask_usage.sql");
const adminUnlimited = await read("20261014212126_ask_admin_unlimited.sql");
const migration = await read("20261129180000_ask_plan_limits.sql");

const FREE = uuid(1);
const PLAYER = uuid(2);
const PRO = uuid(3);
const ADMIN = uuid(4);
const MATE = uuid(5);
const OUTSIDER = uuid(6);
const TEAM = uuid(10);
const NO_PLAN = uuid(11);

async function boot() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    grant usage on schema auth to anon, authenticated, service_role;
    create function auth.uid() returns uuid language sql stable as $$
      select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
    $$;
    create table public.users (
      id uuid primary key,
      is_admin boolean,
      plan text not null default 'free'
    );
    create table public.programs (id uuid primary key);
    create table public.program_members (
      program_id uuid references public.programs, user_id uuid, role text
    );
    create table public.program_plans (
      program_id uuid primary key references public.programs on delete cascade,
      plan_id text not null, plan_term text, starts_on date not null, ends_on date not null
    );
    insert into public.users (id, is_admin, plan) values
      ('${FREE}', false, 'free'), ('${PLAYER}', false, 'player'),
      ('${PRO}', null, 'player-pro'), ('${ADMIN}', true, 'free'),
      ('${MATE}', false, 'free'), ('${OUTSIDER}', false, 'free');
    insert into public.programs values ('${TEAM}'), ('${NO_PLAN}');
    insert into public.program_members values
      ('${TEAM}', '${FREE}', 'coach'), ('${TEAM}', '${MATE}', 'player'),
      ('${TEAM}', '${PLAYER}', 'player'), ('${TEAM}', '${ADMIN}', 'staff'),
      ('${NO_PLAN}', '${FREE}', 'coach');
  `);
  await db.exec(ledger);
  await db.exec(adminUnlimited);
  await db.exec(migration);
  await db.exec(migration);
  return db;
}

async function withDb(run) {
  const db = await boot();
  try {
    await run(db);
  } finally {
    await db.close();
  }
}

/** Runs one call as a signed-in user (or signed out, for null). */
async function as(db, user, sql, params = []) {
  await db.exec("begin");
  try {
    await db.query("select set_config('request.jwt.claims', $1, true)", [
      user ? JSON.stringify({ sub: user, role: "authenticated" }) : "",
    ]);
    await db.exec(`set local role ${user ? "authenticated" : "anon"}`);
    const { rows } = await db.query(sql, params);
    await db.exec("commit");
    return rows[0]?.r;
  } catch (error) {
    await db.exec("rollback");
    throw error;
  }
}

const reserve = (db, user, program = null) =>
  as(db, user, "select public.ask_reserve_question($1) as r", [program]);
const quota = (db, user, program = null) =>
  as(db, user, "select public.ask_quota($1) as r", [program]);

/** `n` questions already asked this month. */
const spend = (db, user, n, program = null, month = "0 month") =>
  db.query(
    `insert into public.ask_usage (user_id, billing_month, program_id)
     select $1, (date_trunc('month', now() at time zone 'utc') + $4::interval)::date, $3
       from generate_series(1, $2)`,
    [user, n, program, month],
  );

const season = (db, plan, from, to) =>
  db.query(
    `insert into public.program_plans (program_id, plan_id, plan_term, starts_on, ends_on)
     values ($1, $2, 'spring', (now() at time zone 'utc')::date + $3::int, (now() at time zone 'utc')::date + $4::int)
     on conflict (program_id) do update set plan_id = excluded.plan_id, starts_on = excluded.starts_on, ends_on = excluded.ends_on`,
    [TEAM, plan, from, to],
  );

const refusal = async (promise) => {
  const error = await promise.then(
    () => null,
    (e) => e,
  );
  assert.ok(error, "expected a refusal");
  assert.equal(error.code, "54000");
  return error.message;
};

test("Free keeps 20, counted on screen, and the call with no arguments still works", () =>
  withDb(async (db) => {
    await spend(db, FREE, 19);
    const last = await as(
      db,
      FREE,
      "select public.ask_reserve_question() as r",
    );
    assert.equal(last.used, 20);
    assert.equal(last.cap, 20);
    assert.equal(last.scope, "personal");
    assert.equal(last.limit_reached, true);
    assert.match(
      await refusal(reserve(db, FREE)),
      /^ask_limit_reached: 20 questions this month, resets on \d{4}-\d{2}-01$/,
    );
    const read = await as(db, FREE, "select public.ask_quota() as r");
    assert.deepEqual([read.used, read.cap, read.limit_reached], [20, 20, true]);
  }));

for (const [name, user, cap] of [
  ["Player", PLAYER, 150],
  ["Player Pro", PRO, 300],
]) {
  test(`${name}: ${cap} is fair use, and the figure never leaves the database`, () =>
    withDb(async (db) => {
      assert.equal((await quota(db, user)).cap, null);
      await spend(db, user, cap - 2);
      const before = await reserve(db, user);
      assert.deepEqual([before.cap, before.limit_reached], [null, false]);
      const last = await reserve(db, user);
      assert.deepEqual([last.cap, last.limit_reached], [null, true]);
      const message = await refusal(reserve(db, user));
      assert.match(message, /^ask_limit_reached: fair use, resets on /);
      assert.ok(!message.includes(String(cap)));
      const read = await quota(db, user);
      assert.deepEqual([read.cap, read.limit_reached], [null, true]);
      // Last month's questions are last month's.
      await db.query("delete from public.ask_usage");
      await spend(db, user, cap, null, "-1 month");
      assert.equal((await reserve(db, user)).used, 1);
    }));
}

test("an upgrade mid-month raises the limit and keeps what is used", () =>
  withDb(async (db) => {
    await spend(db, FREE, 20);
    await refusal(reserve(db, FREE));
    await db.query("update public.users set plan = 'player' where id = $1", [
      FREE,
    ]);
    const next = await reserve(db, FREE);
    assert.deepEqual([next.used, next.cap], [21, null]);
  }));

test("a platform admin has no limit and never spends a team's pool", () =>
  withDb(async (db) => {
    await season(db, "starter", 0, 0);
    await spend(db, ADMIN, 2500);
    const asked = await reserve(db, ADMIN, TEAM);
    assert.deepEqual(
      [asked.used, asked.cap, asked.scope, asked.limit_reached],
      [2501, null, "personal", false],
    );
    assert.equal((await quota(db, FREE, TEAM)).used, 0);
  }));

for (const [plan, cap] of [
  ["starter", 500],
  ["program", 1000],
  ["elite", 2000],
]) {
  test(`${plan}: one pool of ${cap} for the whole team, refused when spent`, () =>
    withDb(async (db) => {
      await season(db, plan, -10, 10);
      await spend(db, FREE, cap - 2, TEAM);
      const mate = await reserve(db, MATE, TEAM);
      assert.deepEqual(
        [mate.used, mate.cap, mate.scope, mate.limit_reached],
        [cap - 1, cap, "team", false],
      );
      const last = await reserve(db, FREE, TEAM);
      assert.equal(last.limit_reached, true);
      assert.match(
        await refusal(reserve(db, MATE, TEAM)),
        new RegExp(`^ask_limit_reached: team, ${cap} questions this month`),
      );
      // A spent pool does not fall back to anyone's own questions, and a
      // member's own month was never touched by it.
      assert.equal((await quota(db, MATE)).used, 0);
      assert.equal((await reserve(db, MATE)).used, 1);
      assert.equal((await quota(db, MATE, TEAM)).used, cap);
    }));
}

test("the season's first and last days are in; the days either side are the asker's own", () =>
  withDb(async (db) => {
    for (const [from, to, scope] of [
      [0, 30, "team"],
      [-30, 0, "team"],
      [1, 30, "personal"],
      [-30, -1, "personal"],
    ]) {
      await season(db, "program", from, to);
      assert.equal(
        (await quota(db, FREE, TEAM)).scope,
        scope,
        `${from}..${to}`,
      );
    }
  }));

test("a team with no plan, a stranger, and somebody removed all spend their own", () =>
  withDb(async (db) => {
    await season(db, "program", -1, 1);
    assert.deepEqual((await reserve(db, FREE, NO_PLAN)).scope, "personal");
    for (const program of [TEAM, uuid(99)]) {
      const stranger = await reserve(db, OUTSIDER, program);
      assert.deepEqual([stranger.scope, stranger.cap], ["personal", 20]);
    }
    assert.equal((await reserve(db, MATE, TEAM)).scope, "team");
    await db.query("delete from public.program_members where user_id = $1", [
      MATE,
    ]);
    assert.equal((await reserve(db, MATE, TEAM)).scope, "personal");
    // A subscriber asking for their team spends the team's, not their own.
    assert.equal((await reserve(db, PLAYER, TEAM)).scope, "team");
    assert.equal((await quota(db, PLAYER)).used, 0);
  }));

test("a released pool question goes back to the pool", () =>
  withDb(async (db) => {
    await season(db, "starter", 0, 0);
    const asked = await reserve(db, FREE, TEAM);
    const { rows } = await db.query(
      "select program_id from public.ask_usage where id = $1",
      [asked.usage_id],
    );
    assert.equal(rows[0].program_id, TEAM);
    // `ask_release_question` deletes by id and asker.
    await db.query(
      "delete from public.ask_usage where id = $1 and user_id = $2",
      [asked.usage_id, FREE],
    );
    assert.equal((await quota(db, FREE, TEAM)).used, 0);
  }));

test("a deleted team takes its questions with it, never into its members' months", () =>
  withDb(async (db) => {
    await season(db, "program", -1, 1);
    await spend(db, FREE, 30, TEAM);
    await db.query("delete from public.program_members where program_id = $1", [
      TEAM,
    ]);
    await db.query("delete from public.programs where id = $1", [TEAM]);
    assert.equal((await quota(db, FREE)).used, 0);
  }));

test("only a signed-in user calls them, and nobody calls the allowance", () =>
  withDb(async (db) => {
    const { rows } = await db.query(
      `select r, f, has_function_privilege(r, f, 'execute') as ok
         from unnest(array['anon', 'authenticated', 'service_role']) r,
              unnest(array['public.ask_reserve_question(uuid)', 'public.ask_quota(uuid)', 'public.ask_question_allowance(uuid, uuid)']) f
        order by f, r`,
    );
    const open = rows.filter((x) => x.ok).map((x) => `${x.r} ${x.f}`);
    assert.deepEqual(open, [
      "authenticated public.ask_quota(uuid)",
      "service_role public.ask_quota(uuid)",
      "authenticated public.ask_reserve_question(uuid)",
      "service_role public.ask_reserve_question(uuid)",
    ]);
    // One of each: an overload beside the old signature would be ambiguous.
    const { rows: names } = await db.query(
      "select proname, count(*)::int as n from pg_proc where proname in ('ask_quota', 'ask_reserve_question') group by 1 order by 1",
    );
    assert.deepEqual(names, [
      { proname: "ask_quota", n: 1 },
      { proname: "ask_reserve_question", n: 1 },
    ]);
    await assert.rejects(
      as(db, null, "select public.ask_quota() as r"),
      /permission denied/,
    );
  }));
