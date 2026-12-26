import { test } from "node:test";
import assert from "node:assert/strict";
import { PGlite } from "@electric-sql/pglite";
import {
  AD,
  MATCH,
  NO_AD,
  P1,
  P2,
  S1,
  answer,
  id,
  point,
  save,
  setupMatchCheck,
  version,
} from "./fixtures/match-check.mjs";

/**
 * `save_match_check` (20261223120000): a save of Check match lands whole, and
 * only on the match it was made from.
 */

async function withDb(fn) {
  const db = new PGlite();
  try {
    await setupMatchCheck(db);
    await db.exec("set role service_role");
    await fn(db);
  } finally {
    await db.close();
  }
}
const one = async (db, sql) => (await db.query(sql)).rows[0];
const format = async (db) =>
  (await one(db, `select format from matches where id = '${MATCH}'`)).format;

test("a save writes the points, the shots, the removals and the scoring", () =>
  withDb(async (db) => {
    const outcome = await save(db, {
      version: await version(db),
      format_read: NO_AD,
      format: AD,
      points: [point(P1, 1, false)],
      shots: [{ id: S1, point_id: P1, landing_x: 3 }],
      delete_points: [P2],
    });
    assert.equal(outcome, "saved");
    assert.deepEqual(await format(db), AD);
    const { rows } = await db.query("select id, won_by_player1 w from points");
    assert.deepEqual(rows, [{ id: P1, w: false }]);
    assert.equal(Number((await one(db, "select landing_x x from shots")).x), 3);
    // The entered score is never touched.
    assert.deepEqual((await one(db, "select score from matches")).score, {
      player1: [6],
    });
  }));

test("a save says which version it left", () =>
  withDb(async (db) => {
    const seen = await version(db);
    const said = await answer(db, {
      version: seen,
      format_read: NO_AD,
      points: [point(P1, 1, false)],
      delete_points: [P2],
    });
    assert.equal(Number(said.version), await version(db));
    assert.ok(Number(said.version) > seen);
  }));

test("a save made before another change is refused and writes nothing", () =>
  withDb(async (db) => {
    const seen = await version(db);
    await db.exec(`update shots set landing_x = 9 where id = '${S1}'`);
    const outcome = await save(db, {
      version: seen,
      format_read: NO_AD,
      format: AD,
      points: [point(P1, 1, false)],
    });
    assert.equal(outcome, "changed");
    assert.deepEqual(await format(db), NO_AD);
    assert.equal(
      (await one(db, `select won_by_player1 w from points where id = '${P1}'`))
        .w,
      true,
    );
  }));

test("a scoring change that moved no point still refuses an older save", () =>
  withDb(async (db) => {
    const seen = await version(db);
    assert.equal(
      await save(db, { version: seen, format_read: NO_AD, format: AD }),
      "saved",
    );
    assert.equal(await version(db), seen);
    assert.equal(
      await save(db, {
        version: seen,
        format_read: NO_AD,
        points: [point(P1, 1, false)],
      }),
      "changed",
    );
  }));

test("a missing version is refused, and a null format is a value like any other", () =>
  withDb(async (db) => {
    const seen = await version(db);
    assert.equal(await save(db, { format_read: NO_AD }), "changed");
    assert.equal(
      await save(db, { version: seen, format_read: NO_AD, format: null }),
      "saved",
    );
    assert.equal(await format(db), null);
    assert.equal(
      await save(db, { version: seen, format_read: null, format: NO_AD }),
      "saved",
    );
  }));

test("a row the write refuses takes the scoring back with it", () =>
  withDb(async (db) => {
    await assert.rejects(
      save(db, {
        version: await version(db),
        format_read: NO_AD,
        format: AD,
        points: [{ ...point(P1, 1, false), match_id: id(99) }],
      }),
      /not of match/,
    );
    assert.deepEqual(await format(db), NO_AD);
  }));

test("only the service role may call it", () =>
  withDb(async (db) => {
    for (const role of ["authenticated", "anon"]) {
      await db.exec(`reset role; set role ${role}`);
      await assert.rejects(save(db, {}), /permission denied/);
    }
  }));

test("a note put back keeps its dates; a user's own insert is dated now", () =>
  withDb(async (db) => {
    const note = (n) => `insert into point_notes
      (id, point_id, body, created_at, edited_at) values
      ('${id(n)}', '${P1}', 'x', '2026-11-02T10:00Z', '2026-11-03T10:00Z')
      returning created_at < '2026-11-03' as kept, edited_at is not null as edited`;
    assert.deepEqual(await one(db, note(31)), { kept: true, edited: true });
    await db.exec("reset role; set role authenticated");
    assert.deepEqual(await one(db, note(32)), { kept: false, edited: false });
  }));
