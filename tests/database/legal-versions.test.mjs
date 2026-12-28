/** Run: node --test tests/database/legal-versions.test.mjs
 * Isolated PostgreSQL contract test for
 * `20261225072435_legal_versions_privacy_1_6.sql`, run over
 * `20261026061004_legal_acceptances.sql` and the 1.5 / 1.2 bump, as live.
 *
 * What it holds: with the migration applied, the app that is running (1.5 and
 * 1.2) and the one about to ship (1.6 and 1.3) can both record an acceptance,
 * from the terms screen and at sign-up. Anything else is still refused.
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
const base = await read("20261026061004_legal_acceptances.sql");
const previous = await read(
  "20261108083956_legal_versions_splitstep_training.sql",
);
const migration = await read("20261225072435_legal_versions_privacy_1_6.sql");

const ME = uuid(1);
const OTHER = uuid(2);

async function boot({ migrated }) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema auth;
    grant usage on schema auth to anon, authenticated, service_role;
    create function auth.uid() returns uuid language sql stable as $$
      select (nullif(current_setting('request.jwt.claims', true), '')::jsonb ->> 'sub')::uuid
    $$;
    create table auth.users (
      id uuid primary key, email text, raw_user_meta_data jsonb
    );
    create table public.users (
      id uuid primary key, email text, first_name text, last_name text
    );
    create table public.matches (id uuid, exclude_from_training boolean);
  `);
  await db.exec(base);
  await db.exec(previous);
  await db.exec(`
    create trigger on_auth_user_created after insert on auth.users
      for each row execute function public.handle_new_user();
    insert into auth.users (id, email) values
      ('${ME}', 'me@example.com'), ('${OTHER}', 'other@example.com');
  `);
  // Twice: a re-run must change nothing.
  if (migrated) for (let i = 0; i < 2; i++) await db.exec(migration);
  return db;
}

async function agree(db, document, version, userId = ME) {
  await db.exec(`
    set role authenticated;
    select set_config('request.jwt.claims', '{"sub":"${ME}"}', false);
  `);
  try {
    await db.query(
      `insert into public.legal_acceptances (user_id, document, version)
       values ($1, $2, $3)`,
      [userId, document, version],
    );
    return true;
  } catch (error) {
    assert.match(error.message, /row-level security/);
    return false;
  } finally {
    await db.exec("reset role");
  }
}

async function signUp(db, id, metadata) {
  await db.query(
    `insert into auth.users (id, email, raw_user_meta_data) values ($1, $2, $3)`,
    [id, `${id}@example.com`, JSON.stringify(metadata)],
  );
  const { rows } = await db.query(
    `select document, version from public.legal_acceptances
      where user_id = $1 order by document`,
    [id],
  );
  const profile = await db.query(`select 1 from public.users where id = $1`, [
    id,
  ]);
  assert.equal(profile.rows.length, 1);
  return rows.map((row) => `${row.document} ${row.version}`);
}

test("before it, the new versions are refused: why the migration goes first", async () => {
  const db = await boot({ migrated: false });
  assert.equal(await agree(db, "privacy", "1.5"), true);
  assert.equal(await agree(db, "privacy", "1.6"), false);
  assert.equal(await agree(db, "guardian", "1.3"), false);
});

test("after it, the running app and the next one can both record", async () => {
  const db = await boot({ migrated: true });
  for (const [document, version] of [
    ["terms", "2.1"],
    ["privacy", "1.5"],
    ["privacy", "1.6"],
    ["guardian", "1.2"],
    ["guardian", "1.3"],
  ]) {
    assert.equal(await agree(db, document, version), true, document + version);
  }
});

test("any other version, and anyone else's row, is still refused", async () => {
  const db = await boot({ migrated: true });
  for (const [document, version] of [
    ["terms", "2.0"],
    ["privacy", "1.4"],
    ["privacy", "1.7"],
    ["guardian", "1.1"],
    // Another document's number.
    ["guardian", "1.6"],
  ]) {
    assert.equal(await agree(db, document, version), false, document + version);
  }
  assert.equal(await agree(db, "privacy", "1.6", OTHER), false);
});

test("sign-up records what the form showed, from either app", async () => {
  const db = await boot({ migrated: true });
  const consent = (privacy) => ({
    legal_terms_version: "2.1",
    legal_privacy_version: privacy,
  });
  assert.deepEqual(await signUp(db, uuid(10), consent("1.5")), [
    "privacy 1.5",
    "terms 2.1",
  ]);
  assert.deepEqual(await signUp(db, uuid(11), consent("1.6")), [
    "privacy 1.6",
    "terms 2.1",
  ]);
  assert.deepEqual(await signUp(db, uuid(12), consent("1.3")), ["terms 2.1"]);
  // Google sign-ups carry no versions; the terms screen asks them.
  assert.deepEqual(await signUp(db, uuid(13), { full_name: "Ana Ruiz" }), []);
});

test("signed-out visitors cannot ask", async () => {
  const db = await boot({ migrated: true });
  const { rows } = await db.query(`
    select has_function_privilege('anon', 'public.legal_version_accepted(text,text)', 'execute') as anon,
           has_function_privilege('authenticated', 'public.legal_version_accepted(text,text)', 'execute') as signed_in,
           public.legal_version_accepted('nope', '1.6') as unknown,
           public.legal_version_accepted('privacy', null) as empty
  `);
  assert.equal(rows[0].anon, false);
  assert.equal(rows[0].signed_in, true);
  assert.equal(rows[0].unknown, false);
  assert.equal(rows[0].empty, false);
});
