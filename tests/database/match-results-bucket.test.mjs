import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const MIGRATION = "20261217230000_drop_match_results_owner_read.sql";

const owner = "00000000-0000-4000-8000-000000000001";
const key = `results/${owner}/00000000-0000-4000-8000-0000000000a1/job.json`;

// `storage.objects` cut down to the columns the policy reads, the live
// `storage.foldername()`, `auth.uid()` from a session setting, and the owner
// read policy as 20260805005801 created it.
async function fixture({ migrate = true } = {}) {
  const db = new PGlite();
  await db.exec(`
    create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to authenticated, service_role;
    create schema storage;
    create table storage.objects(bucket_id text not null, name text not null);
    create function storage.foldername(name text) returns text[] language plpgsql immutable as $$
    declare _parts text[];
    begin
      select string_to_array(name, '/') into _parts;
      return _parts[1:array_length(_parts, 1) - 1];
    end $$;
    alter table storage.objects enable row level security;
    grant usage on schema storage to authenticated, service_role;
    grant select on storage.objects to authenticated, service_role;
    create policy "Users can read own match results"
      on storage.objects for select to authenticated
      using (
        bucket_id = 'match-results'
        and (storage.foldername(name))[1] = 'results'
        and (storage.foldername(name))[2] = ((select auth.uid()))::text
      );
    insert into storage.objects values ('match-results', '${key}');
  `);
  if (migrate) {
    await db.exec(
      await readFile(
        new URL(`../../supabase/migrations/${MIGRATION}`, import.meta.url),
        "utf8",
      ),
    );
  }
  return db;
}

async function visibleTo(db, role, uid) {
  await db.exec(
    `set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ""}', false);`,
  );
  try {
    return (await db.query("select name from storage.objects")).rows.length;
  } finally {
    await db.exec(
      "reset role; select set_config('request.jwt.claim.sub', '', false);",
    );
  }
}

test("before: the uploader reads results under their id, whatever the match", async () => {
  const db = await fixture({ migrate: false });
  assert.equal(await visibleTo(db, "authenticated", owner), 1);
});

test("after: no signed-in user reads match-results directly", async () => {
  const db = await fixture();
  assert.equal(await visibleTo(db, "authenticated", owner), 0);
  const left = await db.query(
    "select 1 from pg_policies where policyname = 'Users can read own match results'",
  );
  assert.equal(left.rows.length, 0);
});

test("after: the service role, which every reader uses, still reads it", async () => {
  const db = await fixture();
  assert.equal(await visibleTo(db, "service_role", null), 1);
});
