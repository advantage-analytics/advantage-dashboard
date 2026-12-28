import { test } from "node:test";
import assert from "node:assert/strict";
import {
  overlapping,
  postgresHarness,
  role,
} from "../fixtures/postgres-harness.mjs";
import {
  NO_AD,
  P1,
  P2,
  point,
  save,
  setupMatchCheck,
  version,
} from "../fixtures/match-check.mjs";

async function harness() {
  const p = await postgresHarness();
  try {
    await setupMatchCheck(p.db);
    const a = await p.connect();
    const b = await p.connect();
    await role(a, null);
    await role(b, null);
    return { ...p, a, b };
  } catch (error) {
    await p.close();
    throw error;
  }
}
const winners = async (db) =>
  (
    await db.query("select won_by_player1 w from points order by point_number")
  ).rows.map((r) => r.w);

test("two saves at once: one lands, the other writes nothing", async () => {
  const p = await harness();
  try {
    const seen = await version(p.db);
    const body = (rows) => ({
      version: seen,
      format_read: NO_AD,
      points: rows,
    });
    const { winner, loser } = await overlapping(
      p.a,
      p.b,
      p.db,
      () => save(p.a, body([point(P1, 1, false)])),
      () => save(p.b, body([point(P2, 2, false)])),
    );
    assert.equal(winner, "saved");
    assert.ifError(loser.error);
    assert.equal(loser.value, "changed");
    assert.deepEqual(await winners(p.db), [false, true]);
  } finally {
    await p.close();
  }
});

test("a save meeting another writer's update waits for it, never deadlocks, and is refused", async () => {
  const p = await harness();
  try {
    const seen = await version(p.db);
    const { loser } = await overlapping(
      p.a,
      p.b,
      p.db,
      () =>
        p.a.query("update points set won_by_player1 = false where id = $1", [
          P2,
        ]),
      () =>
        save(p.b, {
          version: seen,
          format_read: NO_AD,
          points: [point(P1, 1, false)],
        }),
    );
    assert.ifError(loser.error);
    assert.equal(loser.value, "changed");
    assert.deepEqual(await winners(p.db), [true, false]);
  } finally {
    await p.close();
  }
});
