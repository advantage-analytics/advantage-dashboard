import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const SESSION = "00000000-0000-4000-8000-000000000001";
const OTHER = "00000000-0000-4000-8000-000000000002";

// The label tables cut down to what the switch reads and writes, with the live
// CHECKs on the two seats and the journal's own trigger body (label_redo.sql)
// so a switch that was journaled would show.
async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create table public.label_sessions (
      id uuid primary key, kind text not null default 'analyst',
      status text not null default 'labelling',
      practice_source_session_id uuid,
      first_server text check (first_server in ('p1','p2')),
      final_score jsonb, start_score jsonb);
    create table public.label_points (
      id uuid primary key default gen_random_uuid(),
      session_id uuid not null references public.label_sessions(id),
      n int, server text check (server in ('p1','p2')),
      winner text check (winner in ('p1','p2')),
      ended_by text check (ended_by in ('p1','p2')),
      status text, seed jsonb);
    create table public.label_shots (
      id uuid primary key default gen_random_uuid(),
      session_id uuid not null references public.label_sessions(id),
      n int, hitter text check (hitter in ('p1','p2')), status text, seed jsonb);
    create table public.label_row_history (
      id bigint generated always as identity, session_id uuid, what text,
      created_at timestamptz not null default now());
    create table public.label_redo_history (
      id bigint generated always as identity, session_id uuid, what text);
    create function public.journal() returns trigger language plpgsql as $$
    begin
      if current_setting('app.label_undo', true) = 'on' then return null; end if;
      insert into public.label_row_history (session_id, what)
        values (new.session_id, tg_table_name);
      return null;
    end $$;
    create trigger j after update on public.label_points
      for each row execute function public.journal();
    create trigger j after update on public.label_shots
      for each row execute function public.journal();
  `);
  await db.exec(
    await readFile(
      "supabase/migrations/20261201031756_label_session_player_switch.sql",
      "utf8",
    ),
  );
  await db.exec(`
    insert into public.label_sessions (id, first_server, final_score, start_score) values
      ('${SESSION}', 'p1', '[[8,7],[2,1]]',
       '{"sets":[1,0],"games":[2,3],"points":[0,1],"server":"p2"}'),
      ('${OTHER}', null, null, null);
    insert into public.label_points (session_id, n, server, winner, ended_by, status, seed) values
      ('${SESSION}', 1, 'p1', 'p2', 'p1', 'unchanged',
       '{"server":"p1","winner":"p2","ended_by":"p1","ending":"error","serve_side":null,"set_number":1}'),
      ('${SESSION}', 2, 'p2', null, null, 'deleted', '{"server":"p2","winner":null,"ended_by":null}'),
      ('${SESSION}', 3, 'p1', 'p1', 'p1', 'added', null),
      ('${OTHER}', 1, 'p1', 'p1', 'p1', 'unchanged', '{"server":"p1"}');
    insert into public.label_shots (session_id, n, hitter, status, seed) values
      ('${SESSION}', 1, 'p1', 'kept', '{"hitter":"p1","stroke":"first_serve","contact_x":1.5}'),
      ('${SESSION}', 2, 'p2', 'edited', '{"hitter":"p1"}'),
      ('${SESSION}', 3, null, 'deleted', '{"stroke":"forehand"}'),
      ('${OTHER}', 1, 'p1', 'kept', '{"hitter":"p1"}');
    insert into public.label_row_history (session_id, what, created_at) values
      ('${SESSION}', 'before', now() - interval '1 minute'),
      ('${OTHER}', 'before', now() - interval '1 minute');
    insert into public.label_redo_history (session_id, what) values
      ('${SESSION}', 'before'), ('${OTHER}', 'before');
  `);
  const rows = async (sql) => (await db.query(sql)).rows;
  const snapshot = async (id = SESSION) => ({
    session: (
      await rows(
        `select first_server, final_score, start_score, players_switched from public.label_sessions where id='${id}'`,
      )
    )[0],
    points: await rows(
      `select n, server, winner, ended_by, status, seed from public.label_points where session_id='${id}' order by n`,
    ),
    shots: await rows(
      `select n, hitter, status, seed from public.label_shots where session_id='${id}' order by n`,
    ),
  });
  const flip = async (to, by = "admin", id = SESSION) =>
    (
      await rows(
        `select public.switch_label_session_players('${id}', ${to}, '${by}') as changed`,
      )
    )[0].changed;
  return { db, rows, snapshot, flip };
}

test("every row, seed and session field changes hands, and nothing else", async () => {
  const { rows, snapshot, flip } = await fixture();
  const other = await snapshot(OTHER);
  assert.equal(await flip(true, "labeller"), true);
  const after = await snapshot();
  assert.deepEqual(after.points, [
    {
      n: 1,
      server: "p2",
      winner: "p1",
      ended_by: "p2",
      status: "unchanged",
      seed: {
        server: "p2",
        winner: "p1",
        ended_by: "p2",
        ending: "error",
        serve_side: null,
        set_number: 1,
      },
    },
    {
      n: 2,
      server: "p1",
      winner: null,
      ended_by: null,
      status: "deleted",
      seed: { server: "p1", winner: null, ended_by: null },
    },
    {
      n: 3,
      server: "p2",
      winner: "p2",
      ended_by: "p2",
      status: "added",
      seed: null,
    },
  ]);
  assert.deepEqual(after.shots, [
    {
      n: 1,
      hitter: "p2",
      status: "kept",
      seed: { hitter: "p2", stroke: "first_serve", contact_x: 1.5 },
    },
    { n: 2, hitter: "p1", status: "edited", seed: { hitter: "p2" } },
    { n: 3, hitter: null, status: "deleted", seed: { stroke: "forehand" } },
  ]);
  assert.deepEqual(after.session, {
    first_server: "p2",
    final_score: [
      [7, 8],
      [1, 2],
    ],
    start_score: { sets: [0, 1], games: [3, 2], points: [1, 0], server: "p1" },
    players_switched: true,
  });
  assert.deepEqual(
    await rows(
      `select players_switched_by as by from public.label_sessions where id='${SESSION}'`,
    ),
    [{ by: "labeller" }],
  );
  // Another session is not touched.
  assert.deepEqual(await snapshot(OTHER), other);
});

test("switching back is exactly the start; asking twice changes nothing", async () => {
  const { rows, snapshot, flip } = await fixture();
  const start = await snapshot();
  assert.equal(await flip(true), true);
  const once = await snapshot();
  assert.equal(await flip(true), false);
  assert.deepEqual(await snapshot(), once);
  assert.equal(await flip(false), true);
  assert.deepEqual(await snapshot(), start);
  assert.deepEqual(
    await rows(
      `select players_switched_by as by from public.label_sessions where id='${SESSION}'`,
    ),
    [{ by: null }],
  );
});

test("the journals are emptied for this session alone, and the switch is not journaled", async () => {
  const { db, rows, flip } = await fixture();
  await flip(true);
  for (const table of ["label_row_history", "label_redo_history"]) {
    assert.deepEqual(await rows(`select session_id from public.${table}`), [
      { session_id: OTHER },
    ]);
  }
  // The setting does not outlive the call: the next edit is journaled again.
  await db.exec(
    `update public.label_points set winner='p1' where session_id='${SESSION}' and n=1`,
  );
  assert.equal(
    (
      await rows(
        `select 1 from public.label_row_history where session_id='${SESSION}'`,
      )
    ).length,
    1,
  );
});

test("a session that is not an open analyst session is refused whole", async () => {
  const { db, snapshot, flip } = await fixture();
  for (const set of [
    "status='complete'",
    "status='submitted'",
    "status='labelling', kind='practice'",
  ]) {
    await db.exec(
      `update public.label_sessions set ${set} where id='${SESSION}'`,
    );
    const before = await snapshot();
    await assert.rejects(flip(true), /not open for labelling/);
    assert.deepEqual(await snapshot(), before);
  }
});

test("refused while an edit is still landing", async () => {
  const { db, snapshot, flip } = await fixture();
  const before = await snapshot();
  await db.exec(
    `insert into public.label_row_history (session_id, what) values ('${SESSION}', 'now')`,
  );
  await assert.rejects(flip(true), /just saved here/);
  assert.deepEqual(await snapshot(), before);
  // Another session's edit does not hold this one up.
  assert.equal(await flip(true, "admin", OTHER), true);
  // Nor is switching back held up by the switch itself.
  assert.equal(await flip(false, "admin", OTHER), true);
});

test("refused once practice copies are graded against the rows", async () => {
  const { db, snapshot, flip } = await fixture();
  await db.exec(
    `update public.label_sessions set kind='practice', practice_source_session_id='${SESSION}' where id='${OTHER}'`,
  );
  const before = await snapshot();
  await assert.rejects(flip(true), /Practice copies were made/);
  assert.deepEqual(await snapshot(), before);
});

test("a missing match score array or start score is left as it was", async () => {
  const { snapshot, flip } = await fixture();
  assert.equal(await flip(true, "admin", OTHER), true);
  const { session } = await snapshot(OTHER);
  assert.equal(session.final_score, null);
  assert.equal(session.start_score, null);
});

test("only the service role may call it", async () => {
  const { rows } = await fixture();
  const can = async (role) =>
    (
      await rows(
        `select has_function_privilege('${role}', 'public.switch_label_session_players(uuid, boolean, text)', 'execute') as ok`,
      )
    )[0].ok;
  assert.equal(await can("service_role"), true);
  assert.equal(await can("authenticated"), false);
  assert.equal(await can("anon"), false);
});
