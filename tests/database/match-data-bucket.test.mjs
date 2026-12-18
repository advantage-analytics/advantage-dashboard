import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

// Applied in order: the lock-down, then the tighter write rule.
const MIGRATIONS = [
  "20261217213824_match_data_bucket_private.sql",
  "20261218192101_match_data_upload_rule.sql",
];

const uploader = "00000000-0000-4000-8000-000000000001";
const stranger = "00000000-0000-4000-8000-000000000002";
const ownMatch = "00000000-0000-4000-8000-0000000000a1";
const othersMatch = "00000000-0000-4000-8000-0000000000a2";
// Two more of the uploader's own matches: one whose file row already exists,
// one that already has points.
const filedMatch = "00000000-0000-4000-8000-0000000000a3";
const scoredMatch = "00000000-0000-4000-8000-0000000000a4";

const path = (uid, match, file = "export.xlsx") =>
  `${uid}/swingvision/${match}/${file}`;

// `storage.buckets` / `storage.objects` cut down to the columns the policies
// read, `storage.foldername()` by its live definition, and `auth.uid()` reading
// a session setting. Around them, the live state the migration replaces: a
// public bucket, the four dashboard-made "u2qs36" policies for role `public`,
// and the RESTRICTIVE console namespace fence that stays. `matches` carries the
// creator's read policy the INSERT check depends on.
// `migrations` is how many of MIGRATIONS to apply, in order (0 = none).
async function fixture({ migrations = MIGRATIONS.length } = {}) {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth;
    create function auth.uid() returns uuid language sql stable
      as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    grant usage on schema auth to anon, authenticated, service_role;

    create schema storage;
    create table storage.buckets(id text primary key, public boolean not null default false);
    create table storage.objects(
      id uuid primary key default gen_random_uuid(),
      bucket_id text not null references storage.buckets(id),
      name text not null,
      owner_id text,
      unique (bucket_id, name)
    );
    create function storage.foldername(name text) returns text[] language plpgsql immutable as $$
    declare _parts text[];
    begin
      select string_to_array(name, '/') into _parts;
      return _parts[1:array_length(_parts, 1) - 1];
    end $$;
    alter table storage.objects enable row level security;
    grant usage on schema storage to anon, authenticated, service_role;
    grant all on storage.objects to anon, authenticated, service_role;
    grant select on storage.buckets to anon, authenticated, service_role;

    insert into storage.buckets values ('match-data', true), ('user-avatars', true);

    create policy "Allow Authenticated Actions u2qs36_0" on storage.objects for select using (bucket_id = 'match-data');
    create policy "Allow Authenticated Actions u2qs36_1" on storage.objects for insert with check (bucket_id = 'match-data');
    create policy "Allow Authenticated Actions u2qs36_2" on storage.objects for update using (bucket_id = 'match-data');
    create policy "Allow Authenticated Actions u2qs36_3" on storage.objects for delete using (bucket_id = 'match-data');
    create policy admin_file_storage_namespace on storage.objects as restrictive for all to anon, authenticated
      using (bucket_id <> 'match-data' or name not like '\\_admin-console/%' escape '\\')
      with check (bucket_id <> 'match-data' or name not like '\\_admin-console/%' escape '\\');

    create table public.matches(id uuid primary key, created_by uuid);
    alter table public.matches enable row level security;
    create policy "creators read" on public.matches for select to authenticated
      using (created_by = (select auth.uid()));
    grant select on public.matches to anon, authenticated, service_role;

    -- The route's step-7 view: a user sees their own file rows and the points
    -- of matches they can read.
    create table public.match_files(id uuid primary key default gen_random_uuid(), match_id uuid, uploaded_by uuid);
    alter table public.match_files enable row level security;
    create policy "own files" on public.match_files for select to authenticated
      using (uploaded_by = (select auth.uid()));
    grant select on public.match_files to authenticated, service_role;
    create table public.points(id uuid primary key default gen_random_uuid(), match_id uuid);
    alter table public.points enable row level security;
    create policy "points of readable matches" on public.points for select to authenticated
      using (exists (select 1 from public.matches m where m.id = match_id));
    grant select on public.points to authenticated, service_role;

    insert into public.matches values
      ('${ownMatch}', '${uploader}'), ('${othersMatch}', '${stranger}'),
      ('${filedMatch}', '${uploader}'), ('${scoredMatch}', '${uploader}');
    insert into public.match_files(match_id, uploaded_by) values ('${filedMatch}', '${uploader}');
    insert into public.points(match_id) values ('${scoredMatch}');
    insert into storage.objects(bucket_id, name, owner_id) values
      ('match-data', '${path(uploader, ownMatch)}', '${uploader}'),
      ('match-data', '${path(stranger, othersMatch)}', '${stranger}');
  `);
  for (const file of MIGRATIONS.slice(0, migrations)) {
    await db.exec(
      await readFile(
        new URL(`../../supabase/migrations/${file}`, import.meta.url),
        "utf8",
      ),
    );
  }
  return db;
}

async function as(db, role, uid, run) {
  await db.exec(
    `set role ${role}; select set_config('request.jwt.claim.sub', '${uid ?? ""}', false);`,
  );
  try {
    return await run();
  } finally {
    await db.exec(
      "reset role; select set_config('request.jwt.claim.sub', '', false);",
    );
  }
}

const names = async (db) =>
  (
    await db.query(
      "select name from storage.objects where bucket_id = 'match-data' order by name",
    )
  ).rows.map((r) => r.name);

const insert = (db, name) =>
  db.query(
    "insert into storage.objects(bucket_id, name) values ('match-data', $1)",
    [name],
  );

const rejects = (promise) =>
  assert.rejects(promise, /row-level security|violates/);

test("before: anyone, signed out included, reads, writes and deletes every object", async () => {
  const db = await fixture({ migrations: 0 });
  await as(db, "anon", null, async () => {
    assert.equal((await names(db)).length, 2);
    await insert(db, "anything/at/all.xlsx");
    await db.query(
      "delete from storage.objects where bucket_id = 'match-data'",
    );
    assert.equal((await names(db)).length, 0);
  });
});

test("the bucket goes private and the u2qs36 policies are gone", async () => {
  const db = await fixture();
  const bucket = await db.query(
    "select public from storage.buckets where id = 'match-data'",
  );
  assert.equal(bucket.rows[0].public, false);
  const left = await db.query(
    "select policyname from pg_policies where policyname like 'Allow Authenticated Actions u2qs36%'",
  );
  assert.equal(left.rows.length, 0);
  // Another bucket's public flag is untouched.
  const other = await db.query(
    "select public from storage.buckets where id = 'user-avatars'",
  );
  assert.equal(other.rows[0].public, true);
});

test("signed out: nothing visible, nothing writable, nothing removable", async () => {
  const db = await fixture();
  await as(db, "anon", null, async () => {
    assert.deepEqual(await names(db), []);
    await rejects(insert(db, path(uploader, ownMatch, "x.xlsx")));
    const del = await db.query(
      "delete from storage.objects where bucket_id = 'match-data' returning name",
    );
    assert.equal(del.rows.length, 0);
  });
  assert.equal((await names(db)).length, 2);
});

test("the uploader writes, replaces, reads and removes under their own folder for their own match", async () => {
  const db = await fixture();
  await as(db, "authenticated", uploader, async () => {
    // /api/upload's path for a match the caller created.
    await insert(db, path(uploader, ownMatch, "second.xlsx"));
    // upsert: true on an existing object becomes an update.
    const upd = await db.query(
      "update storage.objects set owner_id = $1 where bucket_id = 'match-data' and name = $2 returning name",
      [uploader, path(uploader, ownMatch)],
    );
    assert.equal(upd.rows.length, 1);
    assert.deepEqual(await names(db), [
      path(uploader, ownMatch),
      path(uploader, ownMatch, "second.xlsx"),
    ]);
    // The cleanup after a failed match_files insert.
    const del = await db.query(
      "delete from storage.objects where bucket_id = 'match-data' and name = $1 returning name",
      [path(uploader, ownMatch, "second.xlsx")],
    );
    assert.equal(del.rows.length, 1);
  });
});

test("a signed-in user cannot touch another user's folder or another user's match", async () => {
  const db = await fixture();
  await as(db, "authenticated", uploader, async () => {
    // Someone else's folder: invisible, unwritable, unremovable.
    assert.ok(!(await names(db)).includes(path(stranger, othersMatch)));
    await rejects(insert(db, path(stranger, othersMatch, "x.xlsx")));
    const upd = await db.query(
      "update storage.objects set owner_id = $1 where name = $2 returning name",
      [uploader, path(stranger, othersMatch)],
    );
    assert.equal(upd.rows.length, 0);
    const del = await db.query(
      "delete from storage.objects where name = $1 returning name",
      [path(stranger, othersMatch)],
    );
    assert.equal(del.rows.length, 0);

    // Own folder, but a match they did not create, a match that does not
    // exist, or no match segment at all.
    await rejects(insert(db, path(uploader, othersMatch, "x.xlsx")));
    await rejects(
      insert(db, path(uploader, "00000000-0000-4000-8000-0000000000ff")),
    );
    await rejects(insert(db, `${uploader}/loose.xlsx`));
    // Moving an own object under someone else's match is refused too.
    await rejects(
      db.query("update storage.objects set name = $1 where name = $2", [
        path(uploader, othersMatch),
        path(uploader, ownMatch),
      ]),
    );
  });
  assert.equal((await names(db)).length, 2);
});

test("the console namespace stays fenced even from its would-be owner", async () => {
  const db = await fixture();
  await as(db, "authenticated", uploader, async () => {
    await rejects(insert(db, `_admin-console/${uploader}/${ownMatch}/x.xlsx`));
  });
});

test("the service role (process-match, deletion, the console) keeps full access", async () => {
  const db = await fixture();
  await as(db, "service_role", null, async () => {
    assert.equal((await names(db)).length, 2);
    await insert(db, "_admin-console/op/item/hash.xlsx");
    const del = await db.query(
      "delete from storage.objects where bucket_id = 'match-data' returning name",
    );
    assert.equal(del.rows.length, 3);
  });
});

test("a match that already has its file, or its points, takes no new file and no overwrite", async () => {
  const db = await fixture();
  await as(db, "authenticated", uploader, async () => {
    await rejects(insert(db, path(uploader, filedMatch)));
    await rejects(insert(db, path(uploader, scoredMatch)));
  });
  // An object already there for a filed match cannot have its bytes swapped.
  await db.query(
    "insert into storage.objects(bucket_id, name, owner_id) values ('match-data', $1, $2)",
    [path(uploader, filedMatch), uploader],
  );
  await as(db, "authenticated", uploader, async () => {
    await rejects(
      db.query("update storage.objects set owner_id = $1 where name = $2", [
        uploader,
        path(uploader, filedMatch),
      ]),
    );
    // Still readable and removable by its uploader.
    assert.ok((await names(db)).includes(path(uploader, filedMatch)));
    const del = await db.query(
      "delete from storage.objects where name = $1 returning name",
      [path(uploader, filedMatch)],
    );
    assert.equal(del.rows.length, 1);
  });
});

test("only the {uid}/{provider}/{match}/{file} shape is writable", async () => {
  const db = await fixture();
  await as(db, "authenticated", uploader, async () => {
    await rejects(
      insert(db, `${uploader}/swingvision/${ownMatch}/deeper/x.xlsx`),
    );
    await rejects(insert(db, `${uploader}/${ownMatch}/x.xlsx`));
    // Any provider folder name, so a new import provider needs no migration.
    await insert(db, `${uploader}/some-new-provider/${ownMatch}/x.xlsx`);
  });
});

test("the same file uploaded to two different matches gets two folders, both allowed", async () => {
  const db = await fixture();
  const second = "00000000-0000-4000-8000-0000000000a5";
  await db.query("insert into public.matches values ($1, $2)", [
    second,
    uploader,
  ]);
  await as(db, "authenticated", uploader, async () => {
    await insert(db, path(uploader, ownMatch, "shared.xlsx"));
    await insert(db, path(uploader, second, "shared.xlsx"));
  });
});

test("the first migration alone still allowed writes the second now refuses", async () => {
  const db = await fixture({ migrations: 1 });
  await as(db, "authenticated", uploader, async () => {
    await insert(db, path(uploader, filedMatch));
    await insert(db, `${uploader}/swingvision/${ownMatch}/deeper/x.xlsx`);
  });
});
