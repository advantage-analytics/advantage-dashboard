import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import type { LabelUploadInfo } from "@/lib/data/label-overview-server";
import type { LabelWriteDependencies } from "@/lib/services/labels/edit-session";
import { switchTranscript } from "@/lib/services/labels/transcript-switch";
import {
  formatClock,
  mergeUploadEdits,
  parseClock,
  parseUploadEditsPatch,
  readUploadEdits,
} from "@/lib/services/labels/upload-edits";
import {
  ADMIN_ONLY_FIELD,
  readJobUploadState,
  readSessionUploadState,
  saveLabelMatchFields,
  saveLabelUploadEdits,
  SWITCH_NOT_PRACTICE,
  switchLabelSessionPlayers,
} from "@/lib/services/labels/upload-edits-session";
import type {
  SplitStepRally,
  Transcript,
} from "@/lib/services/splitstep/derivation";
import { createLoader } from "./fixtures/vm-modules";
import {
  fakeLabelClient,
  labelSessionFixture,
  type FakeLabelAnswer,
  type FakeLabelCall,
} from "./fixtures/label-session";

// The "Entered at upload" card: the whole-match switch and where each
// correction goes.

const SESSION = labelSessionFixture().id;

function deps(
  kind: "admin" | "labeller" | null,
  answer: (call: FakeLabelCall) => FakeLabelAnswer | undefined,
) {
  const { supabase, calls } = fakeLabelClient(answer);
  return {
    calls,
    deps: {
      requireLabelActor: async () => (kind ? { id: "u-1", kind } : null),
      createAdminClient: () => supabase,
    } as unknown as LabelWriteDependencies,
  };
}

const open = (call: FakeLabelCall): FakeLabelAnswer | undefined => {
  if (call.table === "label_sessions" && call.op === "select") {
    return {
      data: {
        status: "labelling",
        marks_enabled: true,
        publishing_since: null,
        kind: "analyst",
        match_id: "m-1",
        upload_edits: null,
        updated_at: "t0",
      },
      error: null,
    };
  }
  return undefined;
};

test.describe("what is kept with the session", () => {
  test("only the named fields, with their own values", () => {
    const good = {
      playOnLets: true,
      players: { p1: { hand: "left" }, p2: { backhand: null } },
      nextAnalysis: { fixedCamera: false, start: 24, end: 3888 },
    };
    expect(parseUploadEditsPatch(good)).toEqual({ ok: true, patch: good });
    for (const bad of [
      null,
      [],
      {},
      { playOnLets: "yes" },
      { players: { p3: { hand: "left" } } },
      { players: { p1: { hand: "both" } } },
      { players: { p1: { name: "Someone" } } },
      { nextAnalysis: { start: -1 } },
      { nextAnalysis: { start: 60, end: 60 } },
      { nextAnalysis: { topPlayer: true } },
      { score: { player1: [6], player2: [0] } },
    ]) {
      expect(parseUploadEditsPatch(bad), JSON.stringify(bad)).toHaveProperty(
        "error",
      );
    }
    // A column nobody can read is no correction, not a crash.
    expect(readUploadEdits({ nextAnalysis: { start: "x" } })).toEqual({});
  });

  test("a later pick keeps the earlier ones", () => {
    const first = mergeUploadEdits({}, { players: { p1: { hand: "left" } } });
    const second = mergeUploadEdits(first, {
      players: { p1: { backhand: "one-handed" }, p2: { hand: "right" } },
      nextAnalysis: { start: 10 },
    });
    expect(
      mergeUploadEdits(second, { nextAnalysis: { fixedCamera: true } }),
    ).toEqual({
      players: {
        p1: { hand: "left", backhand: "one-handed" },
        p2: { hand: "right" },
      },
      nextAnalysis: { start: 10, fixedCamera: true },
    });
  });

  test("a time reads both ways", () => {
    expect(parseClock("1:04:48")).toBe(3888);
    expect(parseClock("4:08")).toBe(248);
    expect(parseClock("0:00")).toBe(0);
    for (const bad of ["", "4:8:9:1", "4:75", "a", "-1", "1.5"]) {
      expect(parseClock(bad), bad).toBeNull();
    }
    expect(formatClock(3888.005)).toBe("1:04:48");
    expect(parseClock(formatClock(26.3))).toBe(26);
  });
});

test.describe("who may save what", () => {
  test("a labeller keeps label corrections, never the next analysis", async () => {
    const allowed = deps("labeller", open);
    expect(
      await saveLabelUploadEdits(SESSION, { playOnLets: true }, allowed.deps),
    ).toEqual({ ok: true });
    const write = allowed.calls.find((call) => call.op === "update");
    expect(write?.table).toBe("label_sessions");
    expect(write?.values).toEqual({ upload_edits: { playOnLets: true } });
    // Only over the row it read, and only while the session is open.
    expect(write?.filters).toMatchObject({
      status: "labelling",
      updated_at: "t0",
    });

    const refused = deps("labeller", open);
    expect(
      await saveLabelUploadEdits(
        SESSION,
        { nextAnalysis: { fixedCamera: false } },
        refused.deps,
      ),
    ).toEqual({ error: ADMIN_ONLY_FIELD });
    expect(refused.calls.filter((call) => call.op === "update")).toEqual([]);
  });

  test("one end of the window is held to the other the job was sent", async () => {
    const job = (call: FakeLabelCall) =>
      call.table === "processing_jobs"
        ? {
            data: { start_time_seconds: 24, end_time_seconds: "3888.5" },
            error: null,
          }
        : call.table === "label_sessions" && call.op === "select"
          ? {
              data: {
                status: "labelling",
                marks_enabled: true,
                kind: "analyst",
                job_id: "j-1",
                upload_edits: null,
                updated_at: "t0",
              },
              error: null,
            }
          : undefined;
    const late = deps("admin", job);
    expect(
      await saveLabelUploadEdits(
        SESSION,
        { nextAnalysis: { start: 4000 } },
        late.deps,
      ),
    ).toEqual({ error: "The end must come after the start." });
    expect(late.calls.filter((call) => call.op === "update")).toEqual([]);
    const fine = deps("admin", job);
    expect(
      await saveLabelUploadEdits(
        SESSION,
        { nextAnalysis: { start: 60 } },
        fine.deps,
      ),
    ).toEqual({ ok: true });
  });

  test("the match record is an admin's alone", async () => {
    const labeller = deps("labeller", open);
    expect(
      await saveLabelMatchFields(
        SESSION,
        { score: { player1: [6], player2: [0] } },
        labeller.deps,
      ),
    ).toEqual({ error: ADMIN_ONLY_FIELD });
    expect(labeller.calls).toEqual([]);
    const nobody = deps(null, open);
    expect(
      await saveLabelMatchFields(
        SESSION,
        { court_type: "Clay Court" },
        nobody.deps,
      ),
    ).toHaveProperty("error");
    expect(nobody.calls).toEqual([]);
  });

  const match = (row: Record<string, unknown>) => (call: FakeLabelCall) =>
    call.table === "matches" && call.op === "select"
      ? {
          data: {
            id: "m-1",
            score: { player1: [8], player2: [7] },
            format: { best_of: 1, ad_scoring: true },
            event_entry_id: null,
            program_id: null,
            match_type: null,
            round: null,
            verified: false,
            scouting: false,
            ...row,
          },
          error: null,
        }
      : open(call);

  test("an admin's format change keeps the rest of the format", async () => {
    const run = deps("admin", match({}));
    expect(
      await saveLabelMatchFields(SESSION, { format: { best_of: 3 } }, run.deps),
    ).toEqual({ ok: true });
    const write = run.calls.find((call) => call.op === "update");
    expect(write).toMatchObject({
      table: "matches",
      values: { format: { best_of: 3, ad_scoring: true } },
      filters: { id: "m-1" },
    });
  });

  test("a score is validated and its winner worked out by Edit match's rules", async () => {
    const run = deps("admin", match({ format: { best_of: 3 } }));
    expect(
      await saveLabelMatchFields(
        SESSION,
        { score: { player1: [6, 6], player2: [2, 3] } },
        run.deps,
      ),
    ).toEqual({ ok: true });
    expect(
      run.calls.find((call) => call.op === "update")?.values,
    ).toMatchObject({
      score: { player1: [6, 6], player2: [2, 3], winner: "player1" },
    });
    const bad = deps("admin", match({}));
    expect(
      await saveLabelMatchFields(
        SESSION,
        { score: { player1: [6] } },
        bad.deps,
      ),
    ).toHaveProperty("error");
    expect(bad.calls.filter((call) => call.op === "update")).toEqual([]);
  });

  test("a scheduled line, a Verified match and a stray field are refused", async () => {
    for (const [row, patch] of [
      [{ event_entry_id: "e-1" }, { date: "2026-11-30" }],
      [{ event_entry_id: "e-1" }, { format: { best_of: 3 } }],
      [{ verified: true }, { score: { player1: [6], player2: [0] } }],
      [{ verified: true }, { format: { best_of: 3 } }],
      [{}, { player1_name: "Someone Else" }],
      [{}, { initial_top_player_is_player1: false }],
    ] as const) {
      const run = deps("admin", match(row));
      expect(
        await saveLabelMatchFields(SESSION, patch, run.deps),
        JSON.stringify(patch),
      ).toHaveProperty("error");
      expect(run.calls.filter((call) => call.op === "update")).toEqual([]);
    }
  });
});

test.describe("the whole-match switch", () => {
  test("asks the database for a state, naming who asked", async () => {
    for (const kind of ["admin", "labeller"] as const) {
      const run = deps(kind, (call) =>
        call.op === "rpc" ? { data: true, error: null } : open(call),
      );
      expect(await switchLabelSessionPlayers(SESSION, true, run.deps)).toEqual({
        ok: true,
        changed: true,
      });
      expect(run.calls.find((call) => call.op === "rpc")).toMatchObject({
        table: "switch_label_session_players",
        values: { p_session_id: SESSION, p_to: true, p_by: kind },
      });
      // The database does all of it: no row is written from here.
      expect(run.calls.filter((call) => call.op === "update")).toEqual([]);
    }
  });

  test("refused for a practice copy, a stranger and anything but a state", async () => {
    const practice = deps("labeller", (call) =>
      call.table === "label_sessions"
        ? {
            data: {
              status: "labelling",
              marks_enabled: true,
              kind: "practice",
            },
            error: null,
          }
        : undefined,
    );
    expect(
      await switchLabelSessionPlayers(SESSION, true, practice.deps),
    ).toEqual({ error: SWITCH_NOT_PRACTICE });
    const stranger = deps(null, open);
    expect(
      await switchLabelSessionPlayers(SESSION, true, stranger.deps),
    ).toHaveProperty("error");
    const vague = deps("admin", open);
    expect(
      await switchLabelSessionPlayers(SESSION, "yes", vague.deps),
    ).toHaveProperty("error");
    for (const run of [practice, stranger, vague]) {
      expect(run.calls.filter((call) => call.op === "rpc")).toEqual([]);
    }
  });

  test("the marks' transcript flips with it, and twice is the start", () => {
    const rally = (label: string) =>
      ({
        rallyId: 1,
        strokes: [{ playerLabel: label }],
      }) as unknown as SplitStepRally;
    const rallies = [rally("A"), rally("B")];
    const transcript = {
      ok: true,
      reconciliation: { player1Label: "A" },
      points: [
        {
          rally_id: 1,
          server_is_player1: true,
          won_by_player1: false,
          flags: ["winner_disputed"],
          shots: [{ event_id: 7, is_player1: true }],
        },
      ],
      segmentation: {
        status: "fit",
        games: [{ set: 1, game: 1, server: "player1", winner: "player2" }],
      },
    } as unknown as Transcript;
    const once = switchTranscript(transcript, rallies);
    expect(once.reconciliation.player1Label).toBe("B");
    expect(once.points[0]).toMatchObject({
      server_is_player1: false,
      won_by_player1: true,
      flags: ["winner_disputed"],
      shots: [{ event_id: 7, is_player1: false }],
    });
    expect(once.segmentation?.games[0]).toMatchObject({
      server: "player2",
      winner: "player1",
    });
    expect(switchTranscript(once, rallies)).toEqual(transcript);
  });

  test("a database without the columns reads as not switched; any other failure is not", async () => {
    const answering = (error: { message: string; code?: string }) =>
      fakeLabelClient(() => ({ data: null, error }) as FakeLabelAnswer)
        .supabase;
    const missing = answering({ message: "no column", code: "42703" });
    expect(
      (await readSessionUploadState(missing, SESSION)).playersSwitched,
    ).toBe(false);
    const down = answering({ message: "timeout" });
    await expect(readSessionUploadState(down, SESSION)).rejects.toThrow();
    const chain: Record<string, unknown> = {};
    for (const key of ["from", "select", "eq", "order", "limit"])
      chain[key] = () => chain;
    chain.maybeSingle = async () => ({
      data: null,
      error: { message: "timeout" },
    });
    expect((await readJobUploadState(chain as never, "j-1")).error).toBe(
      "timeout",
    );
  });
});

test.describe("what the card shows", () => {
  const card = createLoader().load(
    "src/components/admin/labels/label-upload-card.tsx",
  ) as {
    typePatch: (n: string, u: object) => unknown;
    farSideOf: (u: LabelUploadInfo) => string | null;
    scoreLeader: (
      u: LabelUploadInfo,
      n: Record<string, string>,
    ) => string | null;
    scoreText: (s: unknown) => string | null;
    scoreFromCells: (c: unknown) => {
      ok: boolean;
      score?: unknown;
      error?: string;
    };
    switchDescription: (p: Record<string, unknown>) => string;
  };
  const { UPLOAD } = createLoader().load(
    "src/app/design/labels/fixture.ts",
  ) as {
    UPLOAD: LabelUploadInfo;
  };
  const names = { p1: "Player 1", p2: "Player 2" };
  const jerry: LabelUploadInfo = {
    ...UPLOAD,
    bestOf: 1,
    topPlayerIsPlayer1: true,
    score: {
      player1: [8],
      player2: [7],
      player1_tiebreaks: [11],
      player2_tiebreaks: [9],
    } as LabelUploadInfo["score"],
  };

  test("the far side follows the upload's answer and the switch", () => {
    expect(card.farSideOf(jerry)).toBe("p1");
    expect(card.farSideOf({ ...jerry, playersSwitched: true })).toBe("p2");
    expect(
      card.farSideOf({
        ...jerry,
        topPlayerIsPlayer1: false,
        playersSwitched: true,
      }),
    ).toBe("p1");
    expect(
      card.farSideOf({
        ...jerry,
        topPlayerIsPlayer1: null,
        playersSwitched: true,
      }),
    ).toBeNull();
  });

  test("a labeller is told who the score gives it to, by seat", () => {
    expect(card.scoreText(jerry.score)).toBe("8–7 (11–9)");
    expect(card.scoreLeader(jerry, names)).toMatch(
      /^Player 1 (won|is ahead) 8–7 \(11–9\)$/,
    );
    expect(
      card.scoreLeader(
        {
          ...jerry,
          bestOf: 3,
          score: {
            player1: [6, 4],
            player2: [3, 6],
          } as LabelUploadInfo["score"],
        },
        names,
      ),
    ).toBeNull();
    expect(card.scoreLeader({ ...jerry, score: null }, names)).toBeNull();
    const ask = card.switchDescription({
      upload: jerry,
      names,
      far: "p1",
      labeller: true,
      pointCount: 101,
    });
    expect(ask).toContain("switch only if they lose on the video");
    expect(ask).toContain("All 101 points change hands");
    expect(ask).toContain("clears Undo");
  });

  test("a type change drops a round the new type cannot have", () => {
    const at = (matchType: string | null, round: string | null) => ({
      matchType,
      round,
    });
    expect(card.typePatch("Dual Match", at("Tournament", "R16"))).toEqual({
      match_type: "Dual Match",
      round: null,
    });
    expect(card.typePatch("Practice", at("Tournament", "F"))).toEqual({
      match_type: "Practice",
      round: null,
    });
    // An older spelling, and a round that still fits, stay.
    expect(card.typePatch("Tournament", at(null, "R2"))).toEqual({
      match_type: "Tournament",
    });
    expect(card.typePatch("Tournament", at("Tournament", "QF"))).toEqual({
      match_type: "Tournament",
    });
  });

  test("score cells: trailing sets drop, half a set is refused", () => {
    const cell = (a: string, b: string, x = "", y = "") => ({
      games: [a, b],
      breaker: [x, y],
    });
    expect(
      card.scoreFromCells([
        cell("7", "6", "7", "4"),
        cell("6", "3"),
        cell("", ""),
      ]),
    ).toEqual({
      ok: true,
      score: {
        player1: [7, 6],
        player2: [6, 3],
        player1_tiebreaks: [7, null],
        player2_tiebreaks: [4, null],
      },
    });
    expect(card.scoreFromCells([cell("6", "")]).error).toBe(
      "Set 1 needs both players' games.",
    );
    expect(card.scoreFromCells([cell("", "")]).ok).toBe(false);
  });

  test("nothing that names the match reaches a labeller's page", () => {
    const { labellerUploadInfo } = createLoader({
      stubs: {
        "@/lib/supabase/admin": { createAdminClient: () => null },
        "@/lib/services/programs/admin-guard": {
          requireAdmin: async () => null,
        },
        "@/lib/data/labels-server": { parseMatchScore: (s: unknown) => s },
        "@/lib/admin/seen-server": {},
        "./teams-server": { PROGRAM_CRESTS_BUCKET: "x" },
      },
    }).load("src/lib/data/label-overview-server.ts") as {
      labellerUploadInfo: (
        u: LabelUploadInfo | null,
        kind?: "analyst" | "practice",
      ) => LabelUploadInfo | null;
    };
    const stripped = labellerUploadInfo(UPLOAD);
    const said = JSON.stringify(stripped);
    for (const secret of [
      UPLOAD.event,
      UPLOAD.uploadedBy,
      UPLOAD.program,
      UPLOAD.playedAt,
      UPLOAD.submittedAt,
    ]) {
      expect(said).not.toContain(secret as string);
    }
    expect(stripped?.score).toEqual(UPLOAD.score);
    expect(labellerUploadInfo(null)).toBeNull();
    // A practice copy is graded on who is who, so its page is not told.
    expect(labellerUploadInfo(UPLOAD, "practice")).toMatchObject({
      topPlayerIsPlayer1: null,
      playersSwitched: false,
      player1: { hand: null, backhand: null },
    });
    // And the page passes it through that, never the whole of it.
    const page = readFileSync("src/app/label/[sessionId]/page.tsx", "utf8");
    expect(page).toContain("upload={labellerUploadInfo(upload, session.kind)}");
    expect(page).not.toContain("saveMatchFields");
  });
});
