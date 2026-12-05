/** Run: node --test tests/database/program-scouting-usage.test.mjs
 * Isolated PostgreSQL contract test for
 * `20261129100000_program_scouting_usage.sql`, executed byte-for-byte so its
 * own assertion block runs too, beside the real totals it is a share of:
 * `program_usage_total` (the body from 20260818040338) and
 * `program_usage_total_between` (20261126070000, executed whole). The ledger,
 * membership helpers and default privileges are
 * `fixtures/plans-2027-allowances-live.sql`; `matches` carries only the two
 * columns read here.
 *
 * Not proven: PostgREST, the deployed grants (the fixture models them), or
 * the deployed `is_program_staff` (the fixture carries its live body over a
 * modelled membership lookup).
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const read = (path) => readFile(new URL(path, import.meta.url), "utf8");
const migrations = "../../supabase/migrations/";
const live = await read("./fixtures/plans-2027-allowances-live.sql");
const allowances = await read(
  `${migrations}20261126070000_plans_2027_allowances.sql`,
);
const migration = await read(
  `${migrations}20261129100000_program_scouting_usage.sql`,
);
const settings = await read(
  `${migrations}20260818040338_program_settings_and_usage.sql`,
);
const monthTotal = settings.match(
  /create or replace function public\.program_usage_total\([\s\S]*?\n\$\$;/,
)[0];

const OWNER = uuid(1);
const COACH = uuid(2);
const STAFF = uuid(3);
const PLAYER = uuid(4);
const OUTSIDER = uuid(5);
const TEAM = uuid(10);
const OTHER = uuid(11);

const NOV = "2026-11-01";
const WINDOW = ["2026-11-10T00:00:00Z", "2026-12-05T00:00:00Z"];

let next = 100;
async function match(db, scouting) {
  const id = uuid(next++);
  await db.query("insert into public.matches (id, scouting) values ($1, $2)", [
    id,
    scouting,
  ]);
  return id;
}

/** One ledger row, through a job for `matchId` (null: the match is gone). */
async function usage(db, matchId, row = {}) {
  const job = uuid(next++);
  await db.query(
    "insert into public.processing_jobs (id, match_id) values ($1, $2)",
    [job, matchId],
  );
  const at = row.at ?? "2026-11-20T12:00:00Z";
  await db.query(
    `insert into public.processing_usage
       (account_id, account_type, billing_month, job_id, created_by,
        reserved_seconds, actual_seconds, released, created_at)
     values ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
    [
      row.account ?? TEAM,
      row.type ?? "program",
      row.month ?? NOV,
      row.noJob ? null : job,
      row.by ?? COACH,
      row.reserved ?? 1000,
      row.actual ?? null,
      row.released ?? false,
      at,
    ],
  );
}

async function boot() {
  const db = new PGlite();
  await db.exec(live);
  await db.exec(`
    create table public.matches (
      id uuid primary key,
      scouting boolean not null default false
    );
    alter table public.matches enable row level security;
    ${monthTotal}
  `);
  await db.exec(allowances);
  for (const id of [OWNER, COACH, STAFF, PLAYER, OUTSIDER]) {
    await db.query("insert into auth.users (id) values ($1)", [id]);
    await db.query("insert into public.users (id) values ($1)", [id]);
  }
  await db.exec(`
    insert into public.programs (id, school_name) values
      ('${TEAM}', 'Team U'), ('${OTHER}', 'Other U');
    insert into public.program_members (program_id, user_id, role) values
      ('${TEAM}', '${OWNER}', 'owner'), ('${TEAM}', '${COACH}', 'coach'),
      ('${TEAM}', '${STAFF}', 'staff'), ('${TEAM}', '${PLAYER}', 'player'),
      ('${OTHER}', '${OUTSIDER}', 'coach');
  `);
  return db;
}

async function as(db, role, userId, work) {
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    JSON.stringify({ role, ...(userId ? { sub: userId } : {}) }),
  ]);
  await db.exec(`set role ${role}`);
  try {
    return await work();
  } finally {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claims', '', false)");
  }
}

const value = async (db, sql, args) =>
  Number(Object.values((await db.query(sql, args)).rows[0])[0]);
const monthShare = (db, month = NOV, team = TEAM) =>
  value(db, "select public.program_scouting_usage($1, $2)", [team, month]);
const windowShare = (db, [start, end] = WINDOW, team = TEAM) =>
  value(db, "select public.program_scouting_usage_between($1, $2, $3)", [
    team,
    start,
    end,
  ]);

const totals = async (db) => [
  await value(db, "select public.program_usage_total($1, $2)", [TEAM, NOV]),
  await value(db, "select public.program_usage_total_between($1, $2, $3)", [
    TEAM,
    ...WINDOW,
  ]),
];

/** Scouting: 2400 (actual) + 600 (reserved). Not scouting: 900. */
async function seed(db) {
  const film = await match(db, true);
  const ours = await match(db, false);
  await usage(db, film, { reserved: 3000, actual: 2400 });
  await usage(db, film, { reserved: 600, by: STAFF });
  await usage(db, ours, { reserved: 900 });
  return { film, ours };
}

test("the share is the scouting rows of the total, in both periods", async () => {
  const db = await boot();
  await seed(db);
  const before = await as(db, "authenticated", COACH, () => totals(db));
  await db.exec(migration);
  await as(db, "authenticated", COACH, async () => {
    assert.deepEqual(await totals(db), before, "the totals are untouched");
    assert.deepEqual(before, [3900, 3900]);
    assert.equal(await monthShare(db), 3000);
    assert.equal(await windowShare(db), 3000);
  });
});

test("the same accounting as the totals: released, other ledgers and other periods are out", async () => {
  const db = await boot();
  await db.exec(migration);
  const { film } = await seed(db);
  // Make every row of the ledger scouting, so share and total must agree.
  await db.exec("update public.matches set scouting = true");
  await usage(db, film, { released: true });
  await usage(db, film, { type: "individual" });
  await usage(db, film, { account: OTHER, by: OUTSIDER });
  await usage(db, film, { reserved: 700, actual: 0 });
  // In the month and not the window; in the window and not the month.
  await usage(db, film, { reserved: 50, at: "2026-11-02T00:00:00Z" });
  await usage(db, film, {
    reserved: 70,
    month: "2026-12-01",
    at: "2026-12-01T00:00:00Z",
  });
  // The window's edges: its first instant is in, its last is out.
  await usage(db, film, { reserved: 3, at: WINDOW[0] });
  await usage(db, film, {
    reserved: 5,
    month: "2026-12-01",
    at: WINDOW[1],
  });
  await as(db, "authenticated", OWNER, async () => {
    assert.deepEqual(
      [await monthShare(db), await windowShare(db)],
      await totals(db),
    );
    assert.equal(await monthShare(db), 3900 + 50 + 3);
    assert.equal(await windowShare(db), 3900 + 70 + 3);
    assert.equal(await monthShare(db, "2026-12-01"), 75);
  });
});

test("a row with no job, no match or a match since removed is not scouting", async () => {
  const db = await boot();
  await db.exec(migration);
  const film = await match(db, true);
  await usage(db, film, { noJob: true });
  await usage(db, null);
  await usage(db, uuid(9999));
  await as(db, "authenticated", COACH, async () => {
    assert.equal(await monthShare(db), 0);
    assert.equal(await windowShare(db), 0);
    assert.deepEqual(await totals(db), [3000, 3000]);
  });
});

test("owner, coach and staff read it; a player and an outsider get 0", async () => {
  const db = await boot();
  await db.exec(migration);
  await seed(db);
  // Film a player somehow paid for changes nothing for them.
  await usage(db, await match(db, true), { by: PLAYER });
  for (const [user, expected] of [
    [OWNER, 4000],
    [COACH, 4000],
    [STAFF, 4000],
    [PLAYER, 0],
    [OUTSIDER, 0],
    [null, 0],
  ]) {
    await as(db, "authenticated", user, async () => {
      assert.equal(await monthShare(db), expected, `month, ${user}`);
      assert.equal(await windowShare(db), expected, `window, ${user}`);
    });
  }
  // Another program's staff are asked about their own program only.
  await as(db, "authenticated", OUTSIDER, async () => {
    assert.equal(await monthShare(db, NOV, OTHER), 0);
  });
  await as(db, "authenticated", COACH, async () => {
    assert.equal(await monthShare(db, NOV, null), 0);
  });
});

test("executable by authenticated alone, definer, with an empty search_path", async () => {
  const db = await boot();
  await db.exec(migration);
  await db.exec(migration);
  const { rows } = await db.query(
    `select p.oid::regprocedure::text as fn, p.prosecdef, p.proconfig,
            p.provolatile, pg_get_function_result(p.oid) as result,
            has_function_privilege('anon', p.oid, 'EXECUTE') as anon,
            has_function_privilege('service_role', p.oid, 'EXECUTE') as service,
            has_function_privilege('authenticated', p.oid, 'EXECUTE') as authed,
            exists (select 1 from aclexplode(p.proacl) a where a.grantee = 0) as public
       from pg_proc p join pg_namespace n on n.oid = p.pronamespace
      where n.nspname = 'public' and p.proname like 'program_scouting_usage%'
      order by 1`,
  );
  assert.equal(rows.length, 2);
  for (const row of rows) {
    assert.deepEqual(
      [row.anon, row.service, row.public, row.authed],
      [false, false, false, true],
      row.fn,
    );
    assert.equal(row.prosecdef, true);
    assert.equal(row.provolatile, "s");
    assert.equal(row.result, "bigint");
    assert.deepEqual(row.proconfig, ['search_path=""']);
  }
  await as(db, "anon", null, () => assert.rejects(monthShare(db)));
});
