import { readFileSync } from "node:fs";

import { PGlite } from "@electric-sql/pglite";
import { expect, test } from "@playwright/test";

import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { sourceKeysOf } from "@/components/dashboard/matches/match-detail/film/clean/clean-store";
import {
  addShotRows,
  callShotRows,
  checkPointRows,
  patchPointRows,
  deleteShotRows,
  insertPointRows,
  splitRows,
} from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import { buildAppliedRows, pointInsertRow } from "@/lib/services/labels/apply";
import type { LabelApplyBackup } from "@/lib/services/labels/apply-session";
import {
  holdBackRows,
  isEmptyPlan,
  MATCH_CHANGED,
  planCleanSave,
  planHolding,
  saveLanded,
  undoCleanSave,
  withLosses,
  writeCleanSave,
} from "@/lib/services/labels/clean-save";
import {
  addedUnheard,
  knownWords,
  packRows,
  readSent,
  repeats,
  soundScore,
  tooMany,
} from "@/lib/services/labels/clean-save-wire";
import type { LabelPoint } from "@/lib/services/labels/session";
import { sampleMatchData } from "@/lib/sample-match";
import type { AdminClient } from "@/lib/supabase/admin";

import { pt } from "./fixtures/film-point";

/**
 * Check match against its real SQL (`save_match_check`, in memory): what a
 * checker does to the rows, through the save, back out of the tables and
 * undone. The other save tests stop at what is sent.
 */

type Row = Record<string, unknown>;

// Loaded as the ES module it is: a static import is compiled to CommonJS.
const fixture = () => import("./database/fixtures/match-check.mjs");
const id = (n: number) =>
  `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const MATCH = id(1);
const NO_AD = { best_of: 3, ad_scoring: false };
const AD = { best_of: 3, ad_scoring: true, scoring_corrected: true };

/** No ending read, and its last ball is in the net: a check fills it. */
const UNENDED = id(101);
/** No ending and no stroke on the video: checked with its winner alone. */
const NO_SHOTS = id(102);
/** Checked before a check's ending was saved. */
const CHECKED_EARLIER = id(103);
const LAST = id(108);
const shotId = (point: number, n: number) => id(1000 + point * 10 + n);

/** Eight points to 40–40 and on, the winner of each in turn, then p1 twice. */
function filed(): MatchPoint[] {
  return [true, false, true, false, true, false, true, true].map((won, i) => {
    const n = i + 1;
    const pointId = id(100 + n);
    // The last ball is p1's; in the net where p2 won.
    const shots: MatchShot[] = ["First Serve", "Backhand", "Forehand"].map(
      (shotType, s) => ({
        id: shotId(n, s + 1),
        shotNumber: s + 1,
        isPlayer1: s !== 1,
        shotType,
        spinType: "Topspin",
        zone: null,
        result: s === 2 && !won ? "Net" : "In",
        videoTime: n * 100 + s * 2,
        bounceVideoTime: null,
        contactX: 1,
        contactY: s === 1 ? 23 : 0.5,
        landingX: 2,
        landingY: s === 1 ? 4 : 20,
      }),
    );
    return pt({
      id: pointId,
      pointNumber: n,
      videoTime: n * 100,
      wonByPlayer1: won,
      serverIsPlayer1: true,
      resultType: won ? "Forehand Winner" : "Forehand Unforced Error",
      shots: pointId === NO_SHOTS ? [] : shots,
    });
  });
}

async function withMatch(
  run: (match: {
    pg: PGlite;
    db: AdminClient;
    /** The match as the page loads it. */
    load: () => Promise<MatchPoint[]>;
    /** The backups in storage. */
    backups: Map<string, string>;
    /** The notes on the match's points, as stored. */
    notes: Row[];
    /** What was put back on a point that came back. */
    returned: { table: string; rows: Row[] }[];
    /** Every stored value, to compare before and after. */
    everything: () => Promise<unknown>;
    save: (
      source: MatchPoint[],
      edit: (rows: LabelPoint[]) => LabelPoint[],
      adScoring?: boolean,
      /** Runs once the match is read, before it is written. */
      meanwhile?: () => Promise<unknown>,
      /** The backup an open check began with. */
      opened?: string | null,
    ) => ReturnType<typeof writeCleanSave>;
  }) => Promise<void>,
) {
  const pg = new PGlite();
  try {
    await (await fixture()).setupMatchCheck(pg);
    await pg.exec(`
      delete from points;
      alter table points add set_number int, add game_number int,
        add set_score text, add game_score text, add point_score text,
        add server_is_player1 boolean, add is_break_point boolean,
        add is_set_point boolean, add is_match_point boolean,
        add rally_length int, add result_type text, add video_time real,
        add duration real, add is_pressure_point boolean,
        add saved boolean default false, add derived boolean default false,
        add flags jsonb default '[]';
      alter table points alter won_by_player1 set not null;
      alter table shots add shot_number int, add is_player1 boolean,
        add shot_type text, add spin_type text, add speed_mph float8,
        add contact_x float8, add contact_y float8, add landing_y float8,
        add result text, add video_time real, add zone text,
        add derived boolean default false, add flags jsonb default '[]',
        add bounce_video_time real;
      set role service_role;`);
    const select = async (table: string) =>
      (
        await pg.query<Row>(
          `select to_jsonb(t) r from ${table} t order by ${table === "points" ? "point_number" : "1"}`,
        )
      ).rows.map((row) => row.r as Row);

    const backups = new Map<string, string>();
    const notes: Row[] = [];
    const returned: { table: string; rows: Row[] }[] = [];
    const keys: string[] = [];
    const from = (table: string) => {
      const read = async (): Promise<Row[]> =>
        ["points", "shots", "matches", "match_points_versions"].includes(table)
          ? select(table)
          : table === "processing_jobs"
            ? [{ id: "job", label_backup_keys: keys }]
            : [];
      const chain: Row = {
        then: (ok: (v: unknown) => unknown, no: (e: unknown) => unknown) =>
          read().then((data) => ok({ data, error: null }), no),
        maybeSingle: async () => ({
          data: (await read())[0] ?? null,
          error: null,
        }),
      };
      for (const op of [
        "select",
        "eq",
        "in",
        "order",
        "limit",
        "range",
        "update",
      ]) {
        chain[op] = () => chain;
      }
      chain.upsert = async (rows: Row[]) => {
        if (rows.length > 0) returned.push({ table, rows });
        return { error: null };
      };
      return chain;
    };
    const db = {
      from,
      rpc: async (name: string, args: { p_match_id: string; p_save: Row }) => {
        if (name !== "save_match_check") return { data: true, error: null };
        try {
          const { rows } = await pg.query<{ r: unknown }>(
            "select public.save_match_check($1, $2) r",
            [args.p_match_id, JSON.stringify(args.p_save)],
          );
          return { data: rows[0].r, error: null };
        } catch (error) {
          return { data: null, error };
        }
      },
      storage: {
        from: () => ({
          upload: async (key: string, body: Blob | string | Uint8Array) => {
            backups.set(key, await new Response(body as BodyInit).text());
            if (!keys.includes(key)) keys.push(key);
            return { error: null };
          },
          download: async (key: string) =>
            backups.has(key)
              ? { data: { text: async () => backups.get(key)! }, error: null }
              : { data: null, error: { message: "gone" } },
          remove: async (gone: string[]) => {
            for (const key of gone) backups.delete(key);
            return { error: null };
          },
        }),
      },
    } as unknown as AdminClient;

    const load = async () => {
      const shots = await select("shots");
      return (await select("points")).map((p) => {
        const flags = p.flags as string[];
        return pt({
          id: p.id as string,
          pointNumber: p.point_number as number,
          setNumber: p.set_number as number,
          gameNumber: p.game_number as number,
          pointScore: p.point_score as string,
          pointScoreRaw: p.point_score as string,
          serverIsPlayer1: p.server_is_player1 as boolean,
          wonByPlayer1: p.won_by_player1 as boolean,
          resultType: (p.result_type as string | null) ?? "",
          videoTime: p.video_time as number,
          cleaned: flags.includes("self_cleaned"),
          cleanEdited: flags.includes("self_edited"),
          shots: shots
            .filter((s) => s.point_id === p.id)
            .sort((a, b) => Number(a.shot_number) - Number(b.shot_number))
            .map((s) => ({
              id: s.id as string,
              shotNumber: s.shot_number as number,
              isPlayer1: s.is_player1 as boolean,
              shotType: s.shot_type as string,
              spinType: s.spin_type as string,
              zone: null,
              result: s.result as string,
              videoTime: s.video_time as number,
              bounceVideoTime: null,
              contactX: s.contact_x as number,
              contactY: s.contact_y as number,
              landingX: s.landing_x as number,
              landingY: s.landing_y as number,
            })),
        });
      });
    };

    // The match as published, no-ad, then as the analysis left three points.
    const built = buildAppliedRows({
      points: toLabelPoints(filed()),
      adScoring: false,
      bestOf: 3,
    });
    await pg.query("select write_match_rows($1, $2, '[]', $3)", [
      MATCH,
      JSON.stringify(
        built.points.map((p) => {
          const point: Row = {
            id: p.labelPointId,
            ...pointInsertRow(MATCH, p),
            flags: [],
          };
          if ([UNENDED, NO_SHOTS, CHECKED_EARLIER].includes(p.labelPointId!)) {
            point.result_type = null;
            point.flags = [
              "result_type_unknown",
              ...(p.labelPointId === CHECKED_EARLIER ? ["self_cleaned"] : []),
            ];
          }
          return point;
        }),
      ),
      JSON.stringify(
        built.points.flatMap((p) =>
          p.shots.map((s, i) => ({
            id: p.shotIds[i],
            point_id: p.labelPointId,
            ...s,
            speed_mph: 88,
          })),
        ),
      ),
    ]);
    // Point 1's last ball in the net, so its strokes say p2 won it.
    await pg.exec(
      `update shots set result = 'Net' where id = '${shotId(1, 3)}'`,
    );

    await run({
      pg,
      db,
      load,
      backups,
      notes,
      returned,
      everything: async () => ({
        points: await select("points"),
        shots: await select("shots"),
        matches: await select("matches"),
      }),
      save: async (source, edit, adScoring = false, meanwhile, opened) => {
        const [versions, matches, points, shots] = await Promise.all(
          ["match_points_versions", "matches", "points", "shots"].map(select),
        );
        const now = await load();
        const adBefore = (matches[0].format as Row).ad_scoring === true;
        // As the server action does, before it plans anything.
        if (
          sourceKeysOf(now, adBefore).exact !==
          sourceKeysOf(source, adBefore).exact
        ) {
          return { ok: false, error: MATCH_CHANGED };
        }
        const before = toLabelPoints(source);
        const plan = planCleanSave({
          matchId: MATCH,
          published: { points, shots },
          before,
          after: edit(before),
          adScoring,
          adScoringBefore: adBefore,
          bestOf: 3,
          start: null,
          newId: (browserId) => browserId,
        });
        await meanwhile?.();
        return writeCleanSave({
          db,
          matchId: MATCH,
          plan,
          opened,
          published: { points, shots, bookmarks: [], notes },
          read: {
            version: Number(versions[0].version),
            format: matches[0].format as LabelApplyBackup["format"] as Row,
          },
          format: adScoring === adBefore ? undefined : AD,
        });
      },
    });
  } finally {
    await pg.close();
  }
}

const tick =
  (...points: string[]) =>
  (rows: LabelPoint[]) =>
    points.reduce((list, point) => {
      const next = checkPointRows(list, point, "2026-12-23T00:00:00.000Z");
      if ("error" in next) throw new Error(next.error);
      return next;
    }, rows);

const stored = async (pg: PGlite, point: string) =>
  (
    await pg.query<{
      result_type: string | null;
      won: boolean;
      flags: string[];
    }>(
      "select result_type, won_by_player1 won, flags from points where id = $1",
      [point],
    )
  ).rows[0];

test("filled-in endings and a point with no shots save, read back as checked, and undo", () =>
  withMatch(async ({ pg, db, load, everything, save }) => {
    const first = await everything();
    const saved = await save(await load(), tick(UNENDED, NO_SHOTS));
    expect(saved).toMatchObject({ ok: true });

    // The strokes gave it to the other player: ending and winner both.
    expect(await stored(pg, UNENDED)).toEqual({
      result_type: "Forehand Unforced Error",
      won: false,
      flags: ["self_cleaned", "self_edited"],
    });
    // Nothing on the video: its winner stands and no ending is made up.
    expect(await stored(pg, NO_SHOTS)).toMatchObject({
      result_type: null,
      won: false,
    });
    expect((await stored(pg, NO_SHOTS)).flags).toContain("self_cleaned");
    // One checked before endings were saved gets its own with this save.
    expect((await stored(pg, CHECKED_EARLIER)).result_type).toBe(
      "Forehand Winner",
    );

    // Loaded again, all three are still checked and there is nothing to save.
    const again = await load();
    const rows = toLabelPoints(again);
    for (const point of [UNENDED, NO_SHOTS, CHECKED_EARLIER]) {
      expect(rows.find((r) => r.id === point)!.checkedAt).not.toBeNull();
    }
    expect(await save(again, (r) => r)).toMatchObject({
      ok: true,
      backupKey: null,
    });

    expect((await undoCleanSave({ db, matchId: MATCH })).ok).toBe(true);
    expect(await everything()).toEqual(first);
  }));

test("a change of scoring saves with filled-in endings, and undo puts both back", () =>
  withMatch(async ({ pg, db, load, everything, save }) => {
    const first = await everything();
    const saved = await save(await load(), tick(UNENDED, NO_SHOTS), true);
    expect(saved).toMatchObject({ ok: true });
    const { rows } = await pg.query("select format, score from matches");
    // The entered score is never written.
    expect(rows).toEqual([{ format: AD, score: { player1: [6] } }]);
    expect((await stored(pg, UNENDED)).result_type).toBe(
      "Forehand Unforced Error",
    );

    expect((await undoCleanSave({ db, matchId: MATCH })).ok).toBe(true);
    expect(await everything()).toEqual(first);
    expect((first as { matches: Row[] }).matches[0].format).toEqual(NO_AD);
  }));

test("a screen opened before someone else filled an ending or changed the scoring is refused", () =>
  withMatch(async ({ load, everything, save }) => {
    const stale = await load();
    expect(await save(await load(), tick(UNENDED), true)).toMatchObject({
      ok: true,
    });
    const now = await everything();
    expect(await save(stale, tick(NO_SHOTS))).toEqual({
      ok: false,
      error: MATCH_CHANGED,
    });
    expect(await everything()).toEqual(now);
  }));

test("a change that lands while the save is being worked out refuses it, scoring and all", () =>
  withMatch(async ({ pg, db, load, everything, save }) => {
    let now: unknown;
    const result = await save(
      await load(),
      tick(UNENDED, NO_SHOTS),
      true,
      async () => {
        await pg.exec(
          `update points set result_type = 'Ace' where id = '${LAST}'`,
        );
        now = await everything();
      },
    );
    expect(result).toEqual({ ok: false, error: MATCH_CHANGED });
    expect(await everything()).toEqual(now);
    // No backup of a save that never was, so there is nothing to undo.
    expect(await undoCleanSave({ db, matchId: MATCH })).toEqual({
      ok: false,
      error: "There is nothing saved to undo.",
    });
  }));

/* ── A check that saves as it goes ─────────────────────────────────────── */

const fine = (rows: LabelPoint[] | { error: string }) => {
  if ("error" in rows) throw new Error(rows.error);
  return rows;
};
const NEW_SHOT = id(9001);
const HALF = id(9002);
const MADE = id(9003);
const MADE_SERVE = id(9004);
const lost = (point: string) => (rows: LabelPoint[]) =>
  patchPointRows(rows, point, { ending: "not_a_point" });

/** Every kind of edit, one after another, as one check makes them. */
const STEPS: [string, (rows: LabelPoint[]) => LabelPoint[]][] = [
  ["ticks", tick(UNENDED, NO_SHOTS)],
  [
    "calls a ball out",
    (rows) => callShotRows(rows, shotId(5, 3), { result: "out" }),
  ],
  ["deletes a shot", (rows) => deleteShotRows(rows, shotId(7, 3))],
  [
    "adds a shot",
    (rows) =>
      callShotRows(fine(addShotRows(rows, id(105), null, NEW_SHOT)), NEW_SHOT, {
        result: "out",
        result_called: true,
      }),
  ],
  [
    "splits a point",
    (rows) => fine(splitRows(rows, id(106), shotId(6, 3), HALF)),
  ],
  [
    "adds a point",
    (rows) =>
      callShotRows(
        fine(insertPointRows(rows, LAST, "after", MADE, MADE_SERVE)),
        MADE_SERVE,
        { result: "in", result_called: true },
      ),
  ],
  ["removes a point", lost(id(104))],
  ["ticks once more", tick(id(107), MADE)],
];

test("saved after every edit: each save lands, says nothing twice, and one Undo takes back all of it", () =>
  withMatch(async ({ db, load, backups, everything, save }) => {
    const first = await everything();
    let rows = toLabelPoints(await load());
    let opened: string | null = null;
    for (const [what, edit] of STEPS) {
      rows = edit(rows);
      const now = rows;
      const saved = await save(
        await load(),
        () => now,
        false,
        undefined,
        opened,
      );
      expect(saved, what).toMatchObject({ ok: true });
      if (!saved.ok) return;
      opened = saved.backupKey ?? opened;
      expect(backups.size, `${what}: still the check's one backup`).toBe(1);
      // The rows the list still holds are the ones stored: nothing is left.
      expect(
        await save(await load(), () => now, false, undefined, opened),
        `${what}: saved again`,
      ).toMatchObject({ ok: true, changed: 0, backupKey: null });
    }
    expect((await undoCleanSave({ db, matchId: MATCH })).ok).toBe(true);
    expect(await everything()).toEqual(first);
    // All of the check, so there is nothing before it to take back.
    expect((await undoCleanSave({ db, matchId: MATCH })).ok).toBe(false);
  }));

test("a point removed by one save and brought back by the next is the point it was", () =>
  withMatch(async ({ load, notes, returned, everything, save }) => {
    const first = (await everything()) as { points: Row[]; shots: Row[] };
    const opening = toLabelPoints(await load());
    const ticked = tick(id(105))(opening);
    const begun = await save(await load(), () => ticked);
    if (!begun.ok) throw new Error(begun.error);
    const { backupKey } = begun;
    // Written after the check began, so its backup does not have it yet.
    notes.push({ id: "n1", point_id: id(104), body: "Great get" });
    const gone = lost(id(104))(ticked);
    expect(
      await save(await load(), () => gone, false, undefined, backupKey),
    ).toMatchObject({ ok: true, backupKey });
    notes.length = 0;
    expect((await load()).some((p) => p.id === id(104))).toBe(false);

    expect(
      await save(await load(), () => ticked, false, undefined, backupKey),
    ).toMatchObject({ ok: true, backupKey });
    const now = (await everything()) as { points: Row[]; shots: Row[] };
    const of = (all: Row[], key: string) =>
      all.filter((row) => row[key] === id(104));
    // A serve's speed and the rest of what the list never holds, too.
    expect(of(now.points, "id")).toEqual(of(first.points, "id"));
    expect(of(now.shots, "point_id")).toEqual(of(first.shots, "point_id"));
    expect(returned).toEqual([
      {
        table: "point_notes",
        rows: [{ id: "n1", point_id: id(104), body: "Great get" }],
      },
    ]);
  }));

test("the scoring changed part way through a check goes back with the rest", () =>
  withMatch(async ({ db, load, everything, save }) => {
    const first = await everything();
    let rows = tick(id(105))(toLabelPoints(await load()));
    const begun = await save(await load(), () => rows);
    if (!begun.ok) throw new Error(begun.error);
    rows = tick(id(106))(rows);
    expect(
      await save(await load(), () => rows, true, undefined, begun.backupKey),
    ).toMatchObject({ ok: true, backupKey: begun.backupKey });
    expect((await undoCleanSave({ db, matchId: MATCH })).ok).toBe(true);
    expect(await everything()).toEqual(first);
  }));

test("a save by someone else in between is not folded into the open check's backup", () =>
  withMatch(async ({ load, backups, save }) => {
    const mine = await save(await load(), tick(id(105)));
    if (!mine.ok) throw new Error(mine.error);
    await new Promise((done) => setTimeout(done, 5));
    await save(await load(), tick(id(106)));
    await new Promise((done) => setTimeout(done, 5));
    const next = await save(
      await load(),
      tick(id(107)),
      false,
      undefined,
      mine.backupKey,
    );
    expect(next.ok && next.backupKey).not.toBe(mine.backupKey);
    expect(backups.size).toBe(3);
  }));

/** The filed match, and the plan of its rows edited. */
function filedPlan() {
  const before = toLabelPoints(filed());
  const published = buildAppliedRows({
    points: before,
    adScoring: false,
    bestOf: 3,
  });
  const plan = (after: LabelPoint[], stored = before) =>
    planCleanSave({
      matchId: MATCH,
      published: {
        points: published.points.map((p) => ({
          id: p.labelPointId,
          ...pointInsertRow(MATCH, p),
          flags: [],
        })),
        shots: published.points.flatMap((p) =>
          p.shots.map((s, i) => ({
            id: p.shotIds[i],
            point_id: p.labelPointId,
            ...s,
          })),
        ),
      },
      before: stored,
      after,
      adScoring: false,
      bestOf: 3,
      start: null,
      newId: (browserId) => browserId,
    });
  return { before, plan };
}

test("an unfinished point stays out and the rest is saved, both halves of a split together", () => {
  const { before, plan } = filedPlan();
  const split = fine(splitRows(before, id(104), shotId(4, 3), HALF)).map((p) =>
    p.id === HALF ? { ...p, winner: null } : p,
  );
  const after = tick(id(105))(split);
  const blocked = plan(after);
  expect(blocked.problemPointIds).toEqual([HALF]);
  const { rows, held } = holdBackRows(before, after, blocked.problemPointIds);
  expect(held.sort()).toEqual([id(104), HALF].sort());
  expect(rows.map((p) => p.id)).toEqual(before.map((p) => p.id));
  const rest = plan(rows);
  expect(rest.problems).toEqual([]);
  expect(isEmptyPlan(rest)).toBe(false);
  expect(rest.updatePoints.map((u) => u.id)).toEqual([id(105)]);
  expect([rest.insertPoints, rest.deletePoints, rest.updateShots]).toEqual([
    [],
    [],
    [],
  ]);
});

test("a save says which version it left, and a later write is another", () =>
  withMatch(async ({ pg, load, save }) => {
    const version = async () =>
      Number(
        (
          await pg.query<{ v: string }>(
            "select version v from match_points_versions",
          )
        ).rows[0].v,
      );
    const mine = await save(await load(), tick(id(105)));
    if (!mine.ok) throw new Error(mine.error);
    expect(Number(mine.version)).toBe(await version());
    await save(await load(), tick(id(106)));
    expect(await version()).toBeGreaterThan(Number(mine.version));
  }));

test("rows saved with a point held back are what is stored, held back again", () => {
  const { before, plan } = filedPlan();
  const split = fine(splitRows(before, id(104), shotId(4, 3), HALF)).map((p) =>
    p.id === HALF ? { ...p, winner: null } : p,
  );
  // As stored when the answer was lost: everything but the split.
  expect(isEmptyPlan(plan(split))).toBe(false);
  const again = planHolding(before, split, plan);
  expect(isEmptyPlan(again.plan)).toBe(true);
  expect([...again.held.keys()]).toEqual([HALF]);
});

test("a removed point's backup holds what was on it then, not what its owner took off", () => {
  const note = (key: string, point: string) => ({ id: key, point_id: point });
  const backup = {
    points: [{ id: "a" }, { id: "b" }],
    bookmarks: [],
    notes: [note("deleted", "a"), note("other", "b")],
  } as unknown as LabelApplyBackup;
  const published = {
    points: [],
    shots: [],
    bookmarks: [],
    notes: [note("new", "a"), note("on-added", "added")],
  };
  expect(
    withLosses(backup, published, ["a", "added"], undefined)?.notes,
  ).toEqual([note("other", "b"), note("new", "a")]);
  expect(withLosses(backup, published, [], undefined)).toBeNull();
});

test("a lost save is known by its rows, unless its unfinished point has moved since", () => {
  const { before, plan } = filedPlan();
  const sent = before.map((p) =>
    p.id === id(105) ? { ...p, winner: null, ending: null } : p,
  );
  const landed = (stored: LabelPoint[], format: unknown = NO_AD) =>
    saveLanded({
      stored,
      sent,
      before: [before[4]],
      format,
      adScoring: false,
      planOf: (after) => plan(after, stored),
    });
  expect(landed(before)).toBe(true);
  // The record says nothing, and its eight-point game alone would read as ad.
  expect(landed(before, null)).toBe(true);
  expect(landed(before, { best_of: 3 })).toBe(true);
  // Somebody changed the scoring since.
  expect(landed(before, AD)).toBe(false);
  // Somebody else put the unfinished one right.
  const theirs = before.map((p) =>
    p.id === id(105) ? { ...p, winner: "p2" as const } : p,
  );
  expect(landed(theirs)).toBe(false);
});

test("a point named twice in a save is seen, and one named once is not", () => {
  expect(repeats([id(101), id(102)])).toBe(false);
  expect(repeats([id(101), id(102), id(101)])).toBe(true);
});

test("what no check sends is turned away; the longest match is not", () => {
  const row = (n: number, shots: number, more = {}) =>
    ({
      id: `p${n}`,
      setNumber: 1,
      gameNumber: null,
      shots: Array(shots).fill({}),
      ...more,
    }) as unknown as Parameters<typeof tooMany>[0][number];
  const rows = (n: number, shots: number) =>
    Array.from({ length: n }, (_, i) => row(i, shots));
  expect(tooMany(rows(300, 8))).toBe(false);
  expect(tooMany(rows(1001, 1))).toBe(true);
  expect(tooMany([row(1, 6001)])).toBe(true);
  expect(tooMany([row(1, 1), row(1, 1)])).toBe(true);
  // Made by hand: a count that is no count, and a set to count up from.
  for (const length of [-1e9, "x"]) {
    expect(tooMany([row(1, 1, { shots: { length } })])).toBe(true);
  }
  expect(tooMany([row(1, 1, { setNumber: -1e15 })])).toBe(true);
  expect(tooMany([row(1, 1, { gameNumber: 1.5 })])).toBe(true);
});

test("a word that is on no list is turned away; a real point is not", () => {
  const shot = {
    hitter: "p1",
    stroke: "forehand",
    result: "in",
    spin: "topspin",
  };
  const row = (more = {}, of = {}) =>
    [
      {
        server: "p1",
        winner: null,
        endedBy: "p2",
        ending: "winner",
        shots: [{ ...shot, ...of }],
        ...more,
      },
    ] as unknown as Parameters<typeof knownWords>[0];
  expect(knownWords(row())).toBe(true);
  const { points } = sampleMatchData();
  const played = toLabelPoints(points);
  expect(played.flatMap((point) => point.shots).length).toBeGreaterThan(200);
  expect(knownWords(packRows(played))).toBe(true);
  expect(knownWords(row({ server: null }, { spin: null }))).toBe(true);
  // What an object answers to without being asked.
  expect(knownWords(row({ server: "constructor" }))).toBe(false);
  expect(knownWords(row({ winner: ["p1"] }))).toBe(false);
  expect(knownWords(row({ ending: "x" }))).toBe(false);
  expect(knownWords(row({}, { stroke: "toString" }))).toBe(false);
  expect(knownWords(row({}, { hitter: "p3" }))).toBe(false);
  expect(knownWords(row({}, { result: "long" }))).toBe(false);
  expect(knownWords(row({}, { spin: "x" }))).toBe(false);
});

test("whether an analyst has the match is asked as the caller", () => {
  // Asked with the service role, `match_label_states` never says yes.
  const own = readFileSync("src/lib/services/labels/scoring-change.ts", "utf8");
  expect(own).toContain("loadVerificationPending(own, [matchId])");
  expect(own).not.toContain("loadVerificationPending(db");
  const actions = readFileSync(
    "src/app/dashboard/matches/(detail)/[matchId]/clean-save-actions.ts",
    "utf8",
  );
  expect(actions).not.toContain("loadVerificationPending(");
  expect(actions.split("withAnalysts(db, matchId)")).toHaveLength(3);
});

test("a score to start from is one, or none", () => {
  const start = { sets: [1, 0], games: [3, 2], points: [0, 0], server: "p1" };
  const sound = (more: object) => soundScore({ ...start, ...more } as never);
  expect(soundScore(null)).toBe(true);
  expect(sound({})).toBe(true);
  expect(sound({ sets: [-1e15, 0] })).toBe(false);
  expect(sound({ games: undefined })).toBe(false);
  expect(sound({ server: "x" })).toBe(false);
  expect(sound({ sets: [1e15, 0] })).toBe(false);
});

test("only text is read as a save", () => {
  expect(readSent('{"matchId":"m"}')).toEqual({ matchId: "m" });
  expect(readSent("{")).toBeNull();
  // Joined into text, this one would read as a list.
  expect(readSent(["[1", "1", "1]"])).toBeNull();
  let turned = false;
  readSent({ toString: () => ((turned = true), "1") });
  expect(turned).toBe(false);
});

test("a lost save that only added a point is seen to have landed", () => {
  const stored = new Map([1, 2, 9].map((n) => [`p${n}`, {}]));
  const known = ["p1", "p2"];
  expect(addedUnheard(known, ["p1", "p2", "p9"], stored)).toBe(true);
  // Not in yet, and nothing unheard.
  expect(addedUnheard(known, ["p1", "p2", "p8"], stored)).toBe(false);
  expect(addedUnheard(known, undefined, stored)).toBe(false);
});
