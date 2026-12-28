import { readFile } from "node:fs/promises";

/** The tables save_match_check touches, with the real migrations over them. */

export const id = (n) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
export const MATCH = id(1);
export const P1 = id(11);
export const P2 = id(12);
export const S1 = id(21);
export const NO_AD = { best_of: 3, ad_scoring: false };
export const AD = { best_of: 3, ad_scoring: true, scoring_corrected: true };

const migration = (name) =>
  readFile(
    new URL(`../../../supabase/migrations/${name}`, import.meta.url),
    "utf8",
  );

export async function setupMatchCheck(db) {
  await db.exec(
    "create role anon; create role authenticated; create role service_role;",
  );
  // As the live role is: it reads the version past its row security.
  await db.exec("alter role service_role bypassrls");
  await db.exec(`
    create table matches(id uuid primary key, format jsonb, score jsonb);
    create function public.visible_match_ids() returns setof uuid
      language sql stable security definer set search_path = ''
      as $$ select id from public.matches $$;
    create table points(
      id uuid primary key,
      match_id uuid not null references matches(id) on delete cascade,
      point_number int, won_by_player1 boolean);
    create table shots(
      id uuid primary key,
      point_id uuid not null references points(id) on delete cascade,
      landing_x numeric);
    create table point_notes(
      id uuid primary key default gen_random_uuid(),
      point_id uuid not null references points(id) on delete cascade,
      author_id uuid, body text,
      created_at timestamptz not null default now(), edited_at timestamptz);
    create function public.point_notes_stamp() returns trigger
      language plpgsql as $$ begin return new; end $$;
    create trigger point_notes_stamp before insert or update on point_notes
      for each row execute function point_notes_stamp();
    insert into matches values
      ('${MATCH}', '${JSON.stringify(NO_AD)}', '{"player1":[6]}');
    insert into points values
      ('${P1}', '${MATCH}', 1, true), ('${P2}', '${MATCH}', 2, true);
    insert into shots values ('${S1}', '${P1}', 1.5);
  `);
  for (const name of [
    "20261109214402_match_points_versions.sql",
    "20261218072419_write_match_rows.sql",
    "20261218191510_write_match_rows_pg_attribute.sql",
    "20261223120000_save_match_check.sql",
    "20261226120000_save_match_check_version.sql",
  ]) {
    await db.exec(await migration(name));
  }
  await db.exec(
    "grant select, insert, update, delete on matches, points, shots, point_notes to service_role, authenticated;",
  );
}

export const point = (pid, n, won) => ({
  id: pid,
  match_id: MATCH,
  point_number: n,
  won_by_player1: won,
});

export const save = async (db, body) => (await answer(db, body)).outcome;

export const answer = async (db, body) =>
  (
    await db.query("select public.save_match_check($1, $2) r", [
      MATCH,
      JSON.stringify(body),
    ])
  ).rows[0].r;

export const version = async (db) =>
  Number(
    (
      await db.query(
        "select version from match_points_versions where match_id = $1",
        [MATCH],
      )
    ).rows[0].version,
  );
