/** Run: node --test tests/database/school-pilot-hours.test.mjs
 * Isolated PostgreSQL contract test for `20261224044207_school_pilot_hours.sql`,
 * executed byte-for-byte (and twice) so its own assertion block runs too.
 *
 * The tables are the minimal shape the migration reads and writes, from the
 * live catalog as read on 2026-12-23. The schools are made up.
 *
 * Not proven: PostgREST's embedding, or concurrent calls.
 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const uuid = (n) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const migration = await readFile(
  new URL(
    "../../supabase/migrations/20261224044207_school_pilot_hours.sql",
    import.meta.url,
  ),
  "utf8",
);

const ADMIN = uuid(1);
const COACH = uuid(2);
const STRANGER = uuid(3);
const RUNNING = uuid(10);
const ENDED = uuid(11);
const LAPSED = uuid(12);
const NEVER = uuid(13);

const LATEST_END = "2027-05-31";

async function boot() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    grant usage on schema auth to anon, authenticated, service_role;
    create function auth.uid() returns uuid language sql stable as $$
      select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
    $$;
    create table auth.users (id uuid primary key);
    create table public.users (
      id uuid primary key,
      is_admin boolean not null default false
    );
    create function public.is_admin() returns boolean
    language sql stable security definer set search_path = '' as $$
      select coalesce((select u.is_admin from public.users u
                        where u.id = (select auth.uid())), false)
    $$;
    create table public.programs (
      id uuid primary key,
      school_name text not null,
      pilot_eligible boolean not null default false,
      pilot_approved_by uuid,
      pilot_approved_at timestamptz,
      pilot_ends_on date,
      pilot_ended_at timestamptz,
      updated_at timestamptz not null default now()
    );
    create table public.program_members (program_id uuid, user_id uuid);
    create function public.user_program_ids() returns setof uuid
    language sql stable security definer set search_path = '' as $$
      select pm.program_id from public.program_members pm
       where pm.user_id = (select auth.uid())
    $$;
    create table public.program_audit_log (
      id bigint generated always as identity primary key,
      program_id uuid,
      actor_user_id uuid,
      action text not null
        constraint program_audit_log_action_check check (action = any (array[
          'pilot.end_changed', 'pilot.ended', 'pilot.eligibility_changed'
        ])),
      subject_id uuid,
      details jsonb not null default '{}',
      created_at timestamptz not null default now()
    );

    insert into auth.users values ('${ADMIN}'), ('${COACH}'), ('${STRANGER}');
    insert into public.users (id, is_admin) values
      ('${ADMIN}', true), ('${COACH}', false), ('${STRANGER}', false);
    insert into public.programs
      (id, school_name, pilot_eligible, pilot_approved_by, pilot_approved_at,
       pilot_ends_on, pilot_ended_at) values
      ('${RUNNING}', 'Harbor College', true, '${COACH}', '2026-09-01Z', current_date + 5, null),
      ('${ENDED}', 'Summit State', true, '${COACH}', '2026-09-01Z', current_date + 5, '2026-12-01Z'),
      ('${LAPSED}', 'Mesa Tech', true, '${COACH}', '2026-09-01Z', current_date - 3, null),
      ('${NEVER}', 'Lakeside', false, null, null, null, null);
    insert into public.program_members values ('${RUNNING}', '${COACH}');
  `);
  await db.exec(migration);
  await db.exec(migration);
  return db;
}

/** Run `work` as a PostgREST caller: the role, and the JWT claims beside it. */
async function as(db, role, userId, work) {
  const claims = JSON.stringify({ role, ...(userId ? { sub: userId } : {}) });
  await db.query("select set_config('request.jwt.claims', $1, false)", [
    claims,
  ]);
  await db.exec(`set role ${role}`);
  try {
    return await work();
  } finally {
    await db.exec("reset role");
    await db.query("select set_config('request.jwt.claims', '', false)");
  }
}

const save = (
  db,
  programId,
  over = {},
  role = "authenticated",
  user = ADMIN,
) => {
  const v = {
    hours: 30,
    ends: LATEST_END,
    free: null,
    note: null,
    start: false,
    ...over,
  };
  return as(db, role, user, () =>
    db.query("select public.admin_save_school_pilot($1,$2,$3,$4,$5,$6)", [
      programId,
      v.hours,
      v.ends,
      v.free,
      v.note,
      v.start,
    ]),
  );
};

const one = (db, sql, params) =>
  db.query(sql, params).then(({ rows }) => rows[0]);
const program = (db, id) =>
  one(
    db,
    `select pilot_eligible as eligible, pilot_approved_by as by,
            pilot_ends_on::text as ends, pilot_ended_at is not null as ended
       from public.programs where id = $1`,
    [id],
  );
const hours = (db, id) =>
  one(
    db,
    "select monthly_hours from public.program_pilot_hours where program_id = $1",
    [id],
  ).then((row) => row?.monthly_hours ?? null);
const audit = (db, id) =>
  db
    .query(
      "select action, details from public.program_audit_log where program_id = $1 order by id",
      [id],
    )
    .then(({ rows }) => rows);
const adminLog = (db, id) =>
  db
    .query(
      "select details from public.program_pilot_admin_log where program_id = $1 order by id",
      [id],
    )
    .then(({ rows }) => rows.map((row) => row.details));
const day = (db, offset) =>
  one(db, `select (current_date + ${offset})::text as d`).then((r) => r.d);

test("an edit saves every field, logs each once, and a repeat writes nothing", async () => {
  const db = await boot();
  const from = (await program(db, RUNNING)).ends;
  const edit = { hours: 30, free: "2027-03-31", note: "  Agreed by phone " };
  await save(db, RUNNING, edit);
  await save(db, RUNNING, edit);

  assert.deepEqual(await program(db, RUNNING), {
    eligible: true,
    by: COACH,
    ends: LATEST_END,
    ended: false,
  });
  assert.equal(await hours(db, RUNNING), 30);
  assert.deepEqual(await audit(db, RUNNING), [
    {
      action: "pilot.end_changed",
      details: {
        from,
        to: LATEST_END,
        by_admin: true,
        cleared_ended_at: false,
      },
    },
    {
      action: "pilot.hours_changed",
      details: { from: 75, to: 30, by_admin: true },
    },
  ]);
  // The team's staff read program_audit_log, so neither fact is in it.
  assert.deepEqual(await adminLog(db, RUNNING), [
    {
      free_until: { from: null, to: "2027-03-31" },
      note: { from: null, to: "Agreed by phone" },
    },
  ]);
});

test("empty hours and 75 both mean no row, and the change is logged as 75", async () => {
  for (const cleared of [null, 75]) {
    const db = await boot();
    await save(db, RUNNING, { hours: 20 });
    await save(db, RUNNING, { hours: cleared });
    assert.equal(await hours(db, RUNNING), null);
    const last = (await audit(db, RUNNING)).at(-1);
    assert.deepEqual(last.details, { from: 20, to: 75, by_admin: true });
  }
});

test("hours outside 1 to 75, a late end and a missing end are refused", async () => {
  const db = await boot();
  for (const [over, message] of [
    [{ hours: 0 }, /from 1 to 75/],
    [{ hours: 76 }, /from 1 to 75/],
    [{ hours: -1 }, /from 1 to 75/],
    [{ ends: "2027-06-01" }, /cannot run past May 31, 2027/],
    [{ ends: null }, /last day is required/],
    [{ ends: await day(db, -1) }, /already passed/],
    [{ note: "x".repeat(281) }, /280 characters/],
  ]) {
    await assert.rejects(save(db, RUNNING, over), message);
  }
  assert.deepEqual(await audit(db, RUNNING), []);
  await assert.rejects(
    db.query(
      "insert into public.program_pilot_hours (program_id, monthly_hours) values ($1, 76)",
      [RUNNING],
    ),
    /range_check/,
  );
});

test("starting a pilot asks for hours, stamps the admin, and refuses a running one", async () => {
  const db = await boot();
  await assert.rejects(
    save(db, NEVER, { start: true, hours: null }),
    /Hours a month are required/,
  );
  await assert.rejects(save(db, NEVER), /not on a pilot/);
  await assert.rejects(
    save(db, RUNNING, { start: true }),
    /already on a pilot/,
  );

  await save(db, NEVER, { start: true, hours: 25, ends: "2027-03-31" });
  assert.deepEqual(await program(db, NEVER), {
    eligible: true,
    by: ADMIN,
    ends: "2027-03-31",
    ended: false,
  });
  assert.equal(await hours(db, NEVER), 25);
  assert.deepEqual(
    (await audit(db, NEVER)).map((row) => row.action),
    ["pilot.eligibility_changed", "pilot.end_changed", "pilot.hours_changed"],
  );
});

test("an ended pilot: a note leaves it ended, a new last day or a start reopens it", async () => {
  const db = await boot();
  const { ends } = await program(db, ENDED);
  await save(db, ENDED, { hours: null, ends, note: "Asked to come back" });
  assert.equal((await program(db, ENDED)).ended, true);
  assert.deepEqual(await audit(db, ENDED), []);

  await save(db, ENDED, { hours: null });
  assert.equal((await program(db, ENDED)).ended, false);

  // Lapsed: its past last day can stay, but a start needs a new one.
  const past = (await program(db, LAPSED)).ends;
  await save(db, LAPSED, { hours: 10, ends: past });
  await assert.rejects(
    save(db, LAPSED, { ends: past, start: true }),
    /already passed/,
  );
  await save(db, LAPSED, { start: true });
  assert.equal((await program(db, LAPSED)).by, ADMIN);
});

test("starting again keeps the stored date and note unless new ones are given", async () => {
  const db = await boot();
  const facts = () =>
    one(
      db,
      "select free_until::text as free, note from public.program_pilot_admin where program_id = $1",
      [ENDED],
    );
  const { ends } = await program(db, ENDED);
  await save(db, ENDED, { ends, free: "2027-03-31", note: "Fall trial" });

  await save(db, ENDED, { start: true });
  assert.deepEqual(await facts(), { free: "2027-03-31", note: "Fall trial" });
  assert.equal((await adminLog(db, ENDED)).length, 1);

  await db.query(
    "update public.programs set pilot_ended_at = now() where id = $1",
    [ENDED],
  );
  await save(db, ENDED, { start: true, free: "2027-04-30" });
  assert.deepEqual(await facts(), { free: "2027-04-30", note: "Fall trial" });

  // An edit shows both fields, so there a blank clears.
  await save(db, ENDED);
  assert.deepEqual(await facts(), { free: null, note: null });
});

test("only an admin can save", async () => {
  const db = await boot();
  await assert.rejects(
    save(db, RUNNING, {}, "authenticated", COACH),
    /not authorized/,
  );
  await assert.rejects(
    save(db, RUNNING, {}, "anon", null),
    /permission denied/,
  );
  assert.equal(await hours(db, RUNNING), null);
});

test("a member reads their own team's hours and nothing else", async () => {
  const db = await boot();
  await save(db, RUNNING, { free: "2027-03-31", note: "Private" });
  await save(db, ENDED);
  const read = (user, columns, table = "program_pilot_hours") =>
    as(db, "authenticated", user, () =>
      db.query(`select ${columns} from public.${table}`),
    ).then(({ rows }) => rows);

  assert.deepEqual(await read(COACH, "program_id, monthly_hours"), [
    { program_id: RUNNING, monthly_hours: 30 },
  ]);
  assert.deepEqual(await read(STRANGER, "monthly_hours"), []);
  assert.equal((await read(ADMIN, "monthly_hours")).length, 2);

  await assert.rejects(read(COACH, "set_by"), /permission denied/);
  for (const user of [COACH, ADMIN]) {
    for (const table of ["program_pilot_admin", "program_pilot_admin_log"]) {
      await assert.rejects(read(user, "*", table), /permission denied/);
    }
  }
  await assert.rejects(
    as(db, "anon", null, () =>
      db.query("select monthly_hours from public.program_pilot_hours"),
    ),
    /permission denied/,
  );
  await assert.rejects(
    as(db, "authenticated", COACH, () =>
      db.exec("update public.program_pilot_hours set monthly_hours = 75"),
    ),
    /permission denied/,
  );
});
