import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { expect, test } from "@playwright/test";

import {
  netApproachShotOf,
  netEndingOf,
  netEntryOf,
} from "@/components/dashboard/matches/match-detail/match-filters/net-game";
import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";

/**
 * `rebuild_shot_labels` (20261230201419) is the SQL twin of the report's net
 * game rules. Random points go through both and must come out the same, so
 * neither can move alone. Then what only the SQL does: heights, trust, and
 * staying current as a match is rewritten.
 */

const MATCH = "00000000-0000-4000-8000-00000000000a";
const uuid = (n: number) =>
  `00000000-0000-4000-9000-${n.toString(16).padStart(12, "0")}`;

const MIGRATIONS = [
  "20261230201419_shot_labels.sql",
  "20261230203551_shot_labels_drop_shot_rule.sql",
  "20261230204932_shot_labels_drop_shot_35.sql",
  "20261230220000_replace_shot_heights_lock_order.sql",
];
const migrate = (db: PGlite, file: string) =>
  db.exec(readFileSync(resolve("supabase/migrations", file), "utf8"));

async function openDb(files = MIGRATIONS): Promise<PGlite> {
  const db = new PGlite();
  await db.exec(`
    create role anon; create role authenticated; create role service_role;
    create schema ask_private;
    create table matches(id uuid primary key);
    create table points(
      id uuid primary key,
      match_id uuid not null references matches(id) on delete cascade,
      server_is_player1 boolean not null, won_by_player1 boolean not null,
      result_type text, flags jsonb not null default '[]');
    create table shots(
      id uuid primary key,
      point_id uuid not null references points(id) on delete cascade,
      match_id uuid not null, shot_number int not null,
      is_player1 boolean not null, shot_type text, spin_type text,
      contact_y float8, landing_y float8, result text, video_time real,
      speed_mph float8);
    create index on shots(point_id);
    create table match_points_versions(match_id uuid primary key);
    create function net_attempt_shot(
      p_shot_type text, p_shot_number integer, p_contact_y double precision)
    returns boolean language sql immutable set search_path to '' as $f$
      select case
        when p_shot_type in ('First Serve', 'Second Serve', 'Feed') then false
        when lower(btrim(coalesce(p_shot_type, ''))) like '%volley%' then true
        when lower(btrim(coalesce(p_shot_type, ''))) = 'overhead' then
          p_contact_y is null or abs(p_contact_y - 11.885) <= 8
        else p_shot_number >= 3 and p_contact_y is not null
          and abs(p_contact_y - 11.885) <= 6.4
      end $f$;
    insert into matches values ('${MATCH}');
  `);
  for (const file of files) await migrate(db, file);
  return db;
}

function random(seed: number) {
  let s = seed;
  const next = () => {
    s = (s * 1664525 + 1013904223) % 4294967296;
    return s / 4294967296;
  };
  return {
    next,
    pick: <T>(items: readonly T[]): T =>
      items[Math.floor(next() * items.length)],
  };
}

function randomPoints(count: number): MatchPoint[] {
  const { next, pick } = random(7);
  let shotId = 1;
  return Array.from({ length: count }, (_, i) => {
    const serverIsPlayer1 = next() < 0.5;
    const shots: MatchShot[] = [];
    const add = (shotNumber: number, isPlayer1: boolean, shotType: string) =>
      shots.push({
        id: uuid(100000 + shotId++),
        shotNumber,
        isPlayer1,
        shotType,
        spinType: pick(["Topspin", "Backspin", "Slice", "Flat", null]),
        contactY: next() < 0.1 ? null : next() * 26 - 1,
        landingY: next() < 0.1 ? null : next() * 24,
        result: "In",
        videoTime: i * 60 + shots.length * 1.4 + 1,
      } as MatchShot);
    if (next() < 0.1) add(0, serverIsPlayer1, "Feed");
    add(1, serverIsPlayer1, "First Serve");
    if (next() < 0.3) add(1, serverIsPlayer1, "Second Serve");
    const length = Math.floor(next() * 8);
    for (let n = 0; n < length; n += 1)
      add(
        n + 2,
        // Mostly alternating; the vendor sometimes credits one side twice.
        next() < 0.05 ? next() < 0.5 : (n % 2 === 0) !== serverIsPlayer1,
        pick(["Forehand", "Backhand", "Forehand", "Volley", "Overhead"]),
      );
    return {
      id: uuid(i + 1),
      serverIsPlayer1,
      wonByPlayer1: next() < 0.5,
      resultType: pick([
        "Winner",
        "Forehand Winner",
        "Unforced Error",
        "Ace",
        "Service Winner",
        "Double Fault",
        "",
      ]),
      shots,
    } as unknown as MatchPoint;
  });
}

async function insertPoints(db: PGlite, points: readonly MatchPoint[]) {
  await db.query(
    `insert into points(id, match_id, server_is_player1, won_by_player1, result_type)
     select id, '${MATCH}', s, w, r from jsonb_to_recordset($1) as x(id uuid, s boolean, w boolean, r text)`,
    [
      JSON.stringify(
        points.map((p) => ({
          id: p.id,
          s: p.serverIsPlayer1,
          w: p.wonByPlayer1,
          r: p.resultType,
        })),
      ),
    ],
  );
  await db.query(
    `insert into shots(id, point_id, match_id, shot_number, is_player1, shot_type, spin_type, contact_y, landing_y, result, video_time)
     select id, p, '${MATCH}', n, one, t, sp, c, l, r, v from jsonb_to_recordset($1)
       as x(id uuid, p uuid, n int, one boolean, t text, sp text, c float8, l float8, r text, v real)`,
    [
      JSON.stringify(
        points.flatMap((p) =>
          (p.shots ?? []).map((s) => ({
            id: s.id,
            p: p.id,
            n: s.shotNumber,
            one: s.isPlayer1,
            t: s.shotType,
            sp: s.spinType,
            c: s.contactY,
            l: s.landingY,
            r: s.result,
            v: s.videoTime,
          })),
        ),
      ),
    ],
  );
}

/** A trusted file: `peaks` by shot, and enough clean net crossings. */
const heightsOf = (peaks: readonly { time: number; peak: number }[]) =>
  JSON.stringify([
    ...peaks.map(({ time, peak }) => ({
      contact_time: time,
      peak_height_m: peak,
    })),
    ...Array.from({ length: 30 }, (_, i) => ({
      contact_time: 900000 + i,
      peak_height_m: 2,
      net_height_m: 1.5,
      landed_over: true,
    })),
  ]);

type Play = {
  point_id: string;
  is_player1: boolean;
  entry: string;
  ending: string;
  approach_shot_number: number;
};
const kebab = (value: string) => value.replaceAll("_", "-");

test("net play and labels match the report's rules on random points", async () => {
  const db = await openDb();
  const points = randomPoints(1500);
  await insertPoints(db, points);

  // Every ball measured: lobs at 6 m, the rest at 2 m.
  const { next } = random(11);
  const shots = points.flatMap((p) => p.shots ?? []);
  const lobs = new Set(shots.filter(() => next() < 0.3).map((s) => s.id));
  const lobKeys = new Set(
    shots
      .filter((s) => lobs.has(s.id))
      .map((s) => Math.round(s.videoTime! * 1000) / 1000),
  );
  const trusted = await db.query<{ t: boolean }>(
    "select replace_shot_heights($1, true, $2) as t",
    [
      MATCH,
      heightsOf(
        shots.map((s) => ({
          time: s.videoTime!,
          peak: lobs.has(s.id) ? 6 : 2,
        })),
      ),
    ],
  );
  expect(trusted.rows[0].t).toBe(true);

  const plays = (await db.query<Play>("select * from point_net_play")).rows;
  const bySide = new Map(
    plays.map((r) => [`${r.point_id}|${r.is_player1}`, r]),
  );
  const labels = new Map(
    (
      await db.query<{
        shot_id: string;
        is_approach: boolean | null;
      }>("select * from shot_labels")
    ).rows.map((r) => [r.shot_id, r]),
  );
  expect(labels.size).toBe(shots.length);

  const seen = { entries: new Set<string>(), endings: new Set<string>() };
  for (const point of points) {
    for (const side of [true, false]) {
      const entry = netEntryOf(point, side);
      const row = bySide.get(`${point.id}|${side}`);
      expect(row ? kebab(row.entry) : null).toBe(entry);
      if (!row || !entry) continue;
      expect(kebab(row.ending)).toBe(netEndingOf(point, side, lobKeys));
      const shot = netApproachShotOf(point, side)!;
      expect(row.approach_shot_number).toBe(shot.shotNumber);
      expect(labels.get(shot.id)!.is_approach).toBe(
        entry === "approach" && !/Serve|Feed/.test(shot.shotType ?? ""),
      );
      seen.entries.add(row.entry);
      seen.endings.add(row.ending);
    }
  }
  // The random points reached every branch, so the agreement means something.
  expect([...seen.entries].sort()).toEqual([
    "approach",
    "drawn_in",
    "serve_volley",
  ]);
  expect([...seen.endings].sort()).toEqual([
    "lobbed",
    "opponent_error",
    "own_error",
    "passed",
    "winner",
  ]);
  await db.close();
});

const shot = (n: number, over: Partial<MatchShot>): MatchShot =>
  ({
    id: uuid(500 + n),
    shotNumber: n,
    isPlayer1: n % 2 === 1,
    shotType: n === 1 ? "First Serve" : "Forehand",
    spinType: "Topspin",
    contactY: n % 2 === 1 ? 0 : 23,
    landingY: n % 2 === 1 ? 20 : 4,
    result: "In",
    videoTime: 10 + n * 1.3,
    ...over,
  }) as MatchShot;

/** Player 1 volleys at shot 5 and player 2's shot 6 beats it. */
const passedPoint = {
  id: uuid(1),
  serverIsPlayer1: true,
  wonByPlayer1: false,
  resultType: "Winner",
  shots: [
    shot(1, {}),
    shot(2, {}),
    shot(3, {}),
    shot(4, {}),
    shot(5, { shotType: "Volley", contactY: 9 }),
    shot(6, {}),
  ],
} as unknown as MatchPoint;

test("height types, the 4 m and 4.5 m limits, and matches we cannot trust", async () => {
  const db = await openDb();
  await insertPoints(db, [passedPoint]);
  const last = async () =>
    (
      await db.query<{ h: string | null; e: string; p: boolean | null }>(
        `select l.height_type h, n.ending e, l.is_passing_shot p
           from shot_labels l, point_net_play n where l.shot_id = '${uuid(506)}'`,
      )
    ).rows[0];
  const time = 10 + 6 * 1.3;
  const measure = (peak: number, newModel = true) =>
    db.query("select replace_shot_heights($1, $2, $3)", [
      MATCH,
      newModel,
      heightsOf([{ time, peak }]),
    ]);

  // No file yet: unknown, never "passed".
  expect(await last()).toEqual({ h: null, e: "passed_or_lobbed", p: null });
  await measure(3.99);
  expect(await last()).toEqual({ h: "normal", e: "passed", p: true });
  await measure(4);
  expect(await last()).toEqual({ h: "high", e: "lobbed", p: false });
  await measure(4.49);
  expect((await last()).h).toBe("high");
  await measure(4.5);
  expect((await last()).h).toBe("lob");
  // The old ball model.
  await measure(4.5, false);
  expect(await last()).toEqual({ h: null, e: "passed_or_lobbed", p: null });

  // More than one ball in ten measured below the net.
  const low = JSON.stringify(
    Array.from({ length: 30 }, (_, i) => ({
      contact_time: i,
      peak_height_m: 2,
      net_height_m: i < 4 ? 0.5 : 1.5,
      landed_over: true,
    })),
  );
  const answer = await db.query<{ t: boolean }>(
    "select replace_shot_heights($1, true, $2) as t",
    [MATCH, low],
  );
  expect(answer.rows[0].t).toBe(false);
  await db.close();
});

test("the lock migration drops heights stored as 0, and judges the file again", async () => {
  const db = await openDb(MIGRATIONS.slice(0, -1));
  await insertPoints(db, [passedPoint]);
  const time = 10 + 6 * 1.3;
  // 4 of 34 "too low", but only because 0 stands for a height never given.
  const zeros = Array.from({ length: 4 }, (_, i) => ({
    contact_time: i === 0 ? time : 800000 + i,
    peak_height_m: 0,
    net_height_m: 0,
    landed_over: true,
  }));
  const real = Array.from({ length: 30 }, (_, i) => ({
    contact_time: 900000 + i,
    peak_height_m: 2,
    net_height_m: 1.5,
    landed_over: true,
  }));
  await db.query("select replace_shot_heights($1, true, $2)", [
    MATCH,
    JSON.stringify([...zeros, ...real]),
  ]);
  const judged = async () =>
    (
      await db.query(
        `select q.net_checked c, q.net_too_low l, q.trusted t, s.height_type h
           from match_height_quality q, shot_labels s
          where s.shot_id = '${uuid(506)}'`,
      )
    ).rows[0];
  expect(await judged()).toEqual({ c: 34, l: 4, t: false, h: null });
  await migrate(db, MIGRATIONS[3]);
  expect(await judged()).toEqual({ c: 30, l: 0, t: true, h: null });
  await db.close();
});

/**
 * Balls labelled on video, with the numbers they measured: speed (mph), metres
 * from the net at contact and landing, whether it hit the net, peak height.
 */
const LABELLED: [string, number, number, number, boolean, number, unknown][] = [
  ["Beau 24, drop shot", 24.9, 12, 1.7, false, 2.3, true],
  ["Beau 41, drop shot", 30.6, 8.4, 3.98, false, 1.5, true],
  ["Beau 60, drop shot", 25.8, 7.1, 3.8, false, 1.8, true],
  ["Kodat 42, drop shot at 40 mph", 40.3, 11.3, 3.6, false, 2, null],
  ["Ryan 82, not one at 41 mph", 40.7, 8.6, 3.4, false, 2.2, null],
  ["35 mph exactly", 35, 11, 2, false, 2, true],
  ["40 mph, landed deep", 40, 11, 6, false, 2, false],
  ["42 mph, landed short", 42, 11, 2, false, 2, false],
  ["Beau 40, defensive slice", 37, 13.8, 1.3, false, 1.4, false],
  ["Tarvet 36, no shot at all", 30.9, 14.3, 3.3, false, 0.6, false],
  ["Beau 50, drop shot into the net", 18.8, 11, 0, true, 1.6, null],
  ["Gibson 111, missed groundstroke", 23.1, 11.5, 1.9, true, 2.6, null],
  ["Beau 82, missed groundstroke", 46.3, 11.6, 0, true, 1.1, false],
  ["Beau 67, missed groundstroke", 31.3, 13.6, 0, true, 1.8, false],
  ["Gibson 109, missed lob", 29.6, 12.5, 9.2, true, 9.8, false],
];

test("drop shots: the labelled balls, the return, and what was not measured", async () => {
  const db = await openDb();
  await insertPoints(db, [passedPoint]);
  await db.query("select replace_shot_heights($1, true, $2)", [
    MATCH,
    heightsOf([{ time: 10 + 4 * 1.3, peak: 2 }]),
  ]);
  const label = async (n: number, set: string) => {
    await db.exec(`update shots set ${set} where shot_number = ${n}`);
    const { rows } = await db.query<{ d: boolean | null }>(
      `select is_drop_shot d from shot_labels where shot_id = '${uuid(500 + n)}'`,
    );
    return rows[0].d;
  };
  const ball = (mph: number, from: number, lands: number, net: boolean) =>
    `spin_type = 'Backspin', speed_mph = ${mph}, contact_y = 11.885 + ${from},
     landing_y = 11.885 - ${lands}, result = '${net ? "Net" : "In"}'`;

  for (const [name, mph, from, lands, net, peak, want] of LABELLED) {
    await db.query("select replace_shot_heights($1, true, $2)", [
      MATCH,
      heightsOf([{ time: 10 + 4 * 1.3, peak }]),
    ]);
    expect(await label(4, ball(mph, from, lands, net)), name).toBe(want);
  }

  const good = ball(25, 12, 2, false);
  expect(await label(4, good)).toBe(true);
  expect(await label(2, good), "the return").toBe(false);
  expect(await label(4, "speed_mph = null")).toBe(null);
  expect(await label(4, "speed_mph = 25, spin_type = null")).toBe(null);
  expect(await label(4, "spin_type = 'Topspin'")).toBe(false);
  await db.close();
});

test("labels follow the match as it is rewritten, and heights survive it", async () => {
  const db = await openDb();
  await insertPoints(db, [passedPoint]);
  await db.query("select replace_shot_heights($1, true, $2)", [
    MATCH,
    heightsOf([{ time: 10 + 6 * 1.3, peak: 6 }]),
  ]);
  const count = async (table: string) =>
    (await db.query<{ n: number }>(`select count(*)::int n from ${table}`))
      .rows[0].n;

  // Deleted and written again under new ids, as a label publish does.
  await db.exec("delete from points");
  expect(await count("shot_labels")).toBe(0);
  expect(await count("point_net_play")).toBe(0);
  await insertPoints(db, [
    {
      ...passedPoint,
      id: uuid(2),
      shots: passedPoint.shots!.map((s, i) => ({ ...s, id: uuid(700 + i) })),
    } as MatchPoint,
  ]);
  expect(
    (await db.query<{ ending: string }>("select ending from point_net_play"))
      .rows,
  ).toEqual([{ ending: "lobbed" }]);

  await db.exec(
    "update shots set contact_y = 0, shot_type = 'Forehand' where shot_number = 5",
  );
  expect(await count("point_net_play")).toBe(0);
  await db.exec(`update points set flags = '["let_replayed"]'`);
  expect(await count("shot_labels")).toBe(0);
  await db.exec("delete from matches");
  expect(await count("shot_heights")).toBe(0);
  await db.close();
});

test("no client role can read a table or run a function", async () => {
  const db = await openDb();
  for (const role of ["anon", "authenticated"]) {
    for (const table of [
      "shot_heights",
      "match_height_quality",
      "shot_labels",
      "point_net_play",
    ])
      expect(
        (
          await db.query<{ ok: boolean }>(
            "select has_table_privilege($1, $2, 'select') ok",
            [role, table],
          )
        ).rows[0].ok,
      ).toBe(false);
    for (const fn of [
      "rebuild_shot_labels(uuid[])",
      "replace_shot_heights(uuid,boolean,jsonb)",
    ])
      expect(
        (
          await db.query<{ ok: boolean }>(
            "select has_function_privilege($1, $2, 'execute') ok",
            [role, fn],
          )
        ).rows[0].ok,
      ).toBe(false);
  }
  await db.close();
});
