import { test } from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { PGlite } from "@electric-sql/pglite";

const MIGRATION = new URL(
  "../../supabase/migrations/20261224013606_matches_added_at.sql",
  import.meta.url,
);

test("a new match is dated; one from before, or edited later, is not", async () => {
  const db = new PGlite();
  try {
    await db.exec(
      "create table public.matches (name text); insert into matches values ('old');",
    );
    const sql = await readFile(MIGRATION, "utf8");
    await db.transaction((tx) => tx.exec(sql));
    await db.exec(
      "insert into matches (name) values ('new'); update matches set name = 'older' where name = 'old';",
    );
    const { rows } = await db.query(
      "select name, added_at is not null and added_at > now() - interval '1 minute' as dated from matches order by name",
    );
    assert.deepEqual(rows, [
      { name: "new", dated: true },
      { name: "older", dated: false },
    ]);
  } finally {
    await db.close();
  }
});
