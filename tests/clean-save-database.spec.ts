import { PGlite } from "@electric-sql/pglite";
import { expect, test } from "@playwright/test";

import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { sourceKeysOf } from "@/components/dashboard/matches/match-detail/film/clean/clean-store";
import { checkPointRows } from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import type { MatchPoint, MatchShot } from "@/lib/data/match-points-server";
import { buildAppliedRows, pointInsertRow } from "@/lib/services/labels/apply";
import type { LabelApplyBackup } from "@/lib/services/labels/apply-session";
import {
  MATCH_CHANGED,
  planCleanSave,
  undoCleanSave,
  writeCleanSave,
} from "@/lib/services/labels/clean-save";
import type { LabelPoint } from "@/lib/services/labels/session";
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
    /** Every stored value, to compare before and after. */
    everything: () => Promise<unknown>;
    save: (
      source: MatchPoint[],
      edit: (rows: LabelPoint[]) => LabelPoint[],
      adScoring?: boolean,
      /** Runs once the match is read, before it is written. */
      meanwhile?: () => Promise<unknown>,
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
            keys.push(key);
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
      everything: async () => ({
        points: await select("points"),
        shots: await select("shots"),
        matches: await select("matches"),
      }),
      save: async (source, edit, adScoring = false, meanwhile) => {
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
          newId: () => crypto.randomUUID(),
        });
        await meanwhile?.();
        return writeCleanSave({
          db,
          matchId: MATCH,
          plan,
          published: { points, shots, bookmarks: [] },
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
