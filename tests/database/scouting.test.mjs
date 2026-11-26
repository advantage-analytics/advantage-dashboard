import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const migrations = ["20261125180000_scouting_matches.sql"];

const program = "00000000-0000-4000-8000-000000000001";
const rival = "00000000-0000-4000-8000-000000000002";
const rosterPlayer = "00000000-0000-4000-8000-000000000003";
const scoutedPlayer = "00000000-0000-4000-8000-000000000004";
const scoutedOpponent = "00000000-0000-4000-8000-000000000005";
const user = "00000000-0000-4000-8000-000000000006";
const entry = "00000000-0000-4000-8000-000000000007";

// `matches` as the live catalog had it on 2026-11-25, cut down to the columns,
// foreign keys and checks this migration reads or sits beside. `player1_id`
// and `player2_id` carry no foreign key live either.
async function fixture() {
  const db = new PGlite();
  await db.exec(`
    create table programs(id uuid primary key);
    create table program_players(id uuid primary key, program_id uuid not null references programs(id));
    create table program_event_entries(id uuid primary key);
    create table matches(
      id uuid primary key default gen_random_uuid(),
      player1_name text not null,
      player2_name text not null,
      date timestamptz not null,
      player1_id uuid,
      player2_id uuid,
      created_by uuid,
      match_type text,
      program_id uuid references programs(id) on delete set null,
      event_entry_id uuid references program_event_entries(id) on delete set null,
      opponent_player_id uuid references program_players(id) on delete set null,
      opponent_program_id uuid references programs(id) on delete set null,
      opponent_school text,
      opponent_unattached boolean not null default false,
      exclude_from_training boolean not null default false,
      constraint matches_opponent_program_or_school_check check (opponent_program_id is null or opponent_school is null),
      constraint matches_opponent_unattached_exclusive_check check (not opponent_unattached or (opponent_program_id is null and opponent_school is null))
    );
    insert into programs values ('${program}'), ('${rival}');
    insert into program_players values ('${rosterPlayer}', '${program}'), ('${scoutedPlayer}', '${rival}'), ('${scoutedOpponent}', '${rival}');
    insert into program_event_entries values ('${entry}');
    -- A row from before the migration: it has to pass the new check untouched.
    insert into matches(player1_name, player2_name, date, player1_id, program_id, event_entry_id)
      values ('Our Player', 'Their Player', '2026-11-01', '${rosterPlayer}', '${program}', '${entry}');
  `);
  for (const file of migrations)
    await db.exec(
      await readFile(
        new URL(`../../supabase/migrations/${file}`, import.meta.url),
        "utf8",
      ),
    );
  return db;
}

const quote = (value) =>
  value === null
    ? "null"
    : typeof value === "boolean"
      ? String(value)
      : `'${value}'`;

function insert(db, columns) {
  const row = {
    player1_name: "Seat One",
    player2_name: "Seat Two",
    date: "2026-11-20",
    ...columns,
  };
  return db.query(
    `insert into matches(${Object.keys(row).join(", ")}) values (${Object.values(row).map(quote).join(", ")}) returning *`,
  );
}

const refusedByShape = (promise) =>
  assert.rejects(promise, /matches_scouting_shape/);

async function withDb(run) {
  const db = await fixture();
  try {
    await run(db);
  } finally {
    await db.close();
  }
}

test("the migration adds the four columns, their foreign keys and no audience column", () =>
  withDb(async (db) => {
    const { rows: columns } = await db.query(
      `select column_name, data_type, is_nullable, column_default
         from information_schema.columns
        where table_name = 'matches'
          and column_name in ('scouting', 'scouted_player1_id', 'player1_program_id', 'player1_school')
        order by column_name`,
    );
    assert.deepEqual(columns, [
      {
        column_name: "player1_program_id",
        data_type: "uuid",
        is_nullable: "YES",
        column_default: null,
      },
      {
        column_name: "player1_school",
        data_type: "text",
        is_nullable: "YES",
        column_default: null,
      },
      {
        column_name: "scouted_player1_id",
        data_type: "uuid",
        is_nullable: "YES",
        column_default: null,
      },
      {
        column_name: "scouting",
        data_type: "boolean",
        is_nullable: "NO",
        column_default: "false",
      },
    ]);

    const { rows: keys } = await db.query(
      `select a.attname as column_name, c.confrelid::regclass::text as target
         from pg_constraint c
         join pg_attribute a on a.attrelid = c.conrelid and a.attnum = c.conkey[1]
        where c.conrelid = 'matches'::regclass and c.contype = 'f'
          and a.attname in ('scouted_player1_id', 'player1_program_id')
        order by a.attname`,
    );
    assert.deepEqual(keys, [
      { column_name: "player1_program_id", target: "programs" },
      { column_name: "scouted_player1_id", target: "program_players" },
    ]);

    const { rows: audience } = await db.query(
      `select column_name from information_schema.columns
        where table_name = 'matches' and column_name ~* 'audience|visib'`,
    );
    assert.deepEqual(audience, []);
  }));

test("rows from before the migration default to not scouting", () =>
  withDb(async (db) => {
    const { rows } = await db.query(
      "select scouting, scouted_player1_id, player1_program_id, player1_school from matches",
    );
    assert.deepEqual(rows, [
      {
        scouting: false,
        scouted_player1_id: null,
        player1_program_id: null,
        player1_school: null,
      },
    ]);
  }));

test("a scouting match is accepted with both seats and the event entry empty", () =>
  withDb(async (db) => {
    const { rows } = await insert(db, {
      scouting: true,
      program_id: program,
      scouted_player1_id: scoutedPlayer,
      player1_program_id: rival,
      opponent_player_id: scoutedOpponent,
      opponent_program_id: rival,
    });
    assert.equal(rows[0].scouting, true);
    assert.equal(rows[0].scouted_player1_id, scoutedPlayer);

    // Name-only seat one, with a typed school.
    await insert(db, {
      scouting: true,
      program_id: program,
      player1_school: "Somewhere State",
    });
  }));

test("a scouting match is refused when it seats a player in player1_id", () =>
  withDb(async (db) => {
    await refusedByShape(
      insert(db, {
        scouting: true,
        program_id: program,
        player1_id: rosterPlayer,
      }),
    );
  }));

test("a scouting match is refused when it seats a player in player2_id", () =>
  withDb(async (db) => {
    await refusedByShape(
      insert(db, { scouting: true, program_id: program, player2_id: user }),
    );
  }));

test("a scouting match is refused when it is an event entry", () =>
  withDb(async (db) => {
    await refusedByShape(
      insert(db, {
        scouting: true,
        program_id: program,
        event_entry_id: entry,
      }),
    );
  }));

test("a scouting match may have no program", () =>
  withDb(async (db) => {
    const { rows } = await insert(db, {
      scouting: true,
      program_id: null,
      created_by: user,
      player1_school: "Somewhere State",
    });
    assert.equal(rows[0].program_id, null);
  }));

test("an ordinary match is accepted with its seats, its event entry and no seat-one scouting columns", () =>
  withDb(async (db) => {
    await insert(db, {
      program_id: program,
      player1_id: rosterPlayer,
      player2_id: user,
      event_entry_id: entry,
    });
    // Personal: no program at all.
    await insert(db, { player1_id: user, created_by: user });
  }));

test("an ordinary match is refused a scouted_player1_id", () =>
  withDb(async (db) => {
    await refusedByShape(
      insert(db, { program_id: program, scouted_player1_id: scoutedPlayer }),
    );
  }));

test("an ordinary match is refused a player1_program_id", () =>
  withDb(async (db) => {
    await refusedByShape(
      insert(db, { program_id: program, player1_program_id: rival }),
    );
  }));

test("an ordinary match is refused a player1_school", () =>
  withDb(async (db) => {
    await refusedByShape(
      insert(db, { program_id: program, player1_school: "Somewhere State" }),
    );
  }));

test("flipping an existing row is held to the same shape", () =>
  withDb(async (db) => {
    await refusedByShape(
      db.query(
        "update matches set scouting = true where player1_id is not null",
      ),
    );
    const { rows } = await insert(db, {
      scouting: true,
      program_id: program,
      scouted_player1_id: scoutedPlayer,
    });
    await refusedByShape(
      db.query("update matches set scouting = false where id = $1", [
        rows[0].id,
      ]),
    );
  }));

test("scouting rows have a partial index on program_id", () =>
  withDb(async (db) => {
    const { rows } = await db.query(
      `select indexdef from pg_indexes
        where tablename = 'matches' and indexname = 'matches_program_scouting_idx'`,
    );
    assert.equal(rows.length, 1);
    assert.match(rows[0].indexdef, /\(program_id\) WHERE scouting$/);
  }));

test("the migration runs twice without error", () =>
  withDb(async (db) => {
    for (const file of migrations)
      await db.exec(
        await readFile(
          new URL(`../../supabase/migrations/${file}`, import.meta.url),
          "utf8",
        ),
      );
  }));
