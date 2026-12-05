import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

import {
  scoutingRefillFrom,
  type ScoutingRefillRow,
} from "@/components/dashboard/matches/new-match-wizard/scouting-refill";
import {
  VIDEO_CHECK_FIELDS,
  type MatchDraft,
  type OpponentTeamProgram,
} from "@/components/dashboard/matches/new-match-wizard/types";
import {
  draftTargetFromColumns,
  draftTargetMatchId,
  foldDrafts,
} from "@/lib/wizard/draft-target";
import { uploadWizardHarness } from "./fixtures/upload-wizard-hook";
import { createLoader } from "./fixtures/vm-modules";

/**
 * Uploading a scouting match's video again.
 *
 * The row exists and seats nobody of ours, so the visit opens the scouting
 * wizard with the stored answers filled in, and Save updates that row. Offline:
 * the pure seed and update are called directly, the save runs the real hook
 * (`uploadWizardHarness`), and the page's loader runs against a stubbed client.
 */

const MATCH = "0b0e8a52-6f0c-4a39-9a57-0e4a7d1f9c11";
const source = (path: string) => readFileSync(resolve(path), "utf8");

const program = (id: string, schoolName: string): OpponentTeamProgram => ({
  id,
  schoolName,
  shortCode: null,
  crestUrl: null,
  conference: null,
  division: null,
});

const row = (over: Partial<ScoutingRefillRow> = {}): ScoutingRefillRow => ({
  id: MATCH,
  player1_name: "Avery Stone",
  player2_name: "Blake Rivers",
  player1_school: null,
  opponent_school: "Riverside Academy",
  player_hand: "left",
  player_backhand: "two-handed",
  opponent_hand: "right",
  opponent_backhand: "one-handed",
  tournament_name: "Fall Regionals",
  round: "QF",
  date: "2026-11-02T00:00:00+00:00",
  court_type: "Indoor Hard Court",
  match_type: "Tournament",
  result: null,
  stop_reason: null,
  format: { best_of: 3, ad_scoring: true, play_on_lets: false },
  score: {
    player1: [7, 6],
    player2: [6, 3],
    player1_tiebreaks: [null, null],
    player2_tiebreaks: [5, null],
  },
  ...over,
});

const refillOf = (over: Partial<ScoutingRefillRow> = {}) =>
  scoutingRefillFrom(row(over), {
    playerOne: program("prog-x", "Xavier"),
    playerTwo: null,
  });

test.describe("the seed", () => {
  test("is the stored match, seat one first, with no video answer", () => {
    const { matchId, form } = refillOf();
    expect(matchId).toBe(MATCH);
    expect(form).toMatchObject({
      playerName: "Avery Stone",
      playerHand: "left",
      playerBackhand: "two-handed",
      playerTeamProgram: { id: "prog-x" },
      opponentName: "Blake Rivers",
      opponentHand: "right",
      opponentBackhand: "one-handed",
      opponentTeamSchool: "Riverside Academy",
      eventName: "Fall Regionals",
      round: "QF",
      date: "2026-11-02",
      time: "",
      courtType: "Indoor Hard Court",
      matchType: "Tournament",
      bestOf: "3",
      adScoring: true,
      playOnLets: false,
      playerScores: [7, 6],
      opponentScores: [6, 3],
      opponentTiebreaks: [5, null, null],
      numberOfSets: 2,
    });
    for (const field of VIDEO_CHECK_FIELDS)
      expect(form, field).not.toHaveProperty(field);
  });

  test("scoring nobody answered is left unanswered, never no-ad", () => {
    expect(
      refillOf({ format: { best_of: 1, ad_scoring: null } }).form,
    ).not.toHaveProperty("adScoring");
  });

  test("a stopped match keeps how it stopped", () => {
    const stopped = refillOf({
      result: "Retired",
      stop_reason: "retired",
      score: { player1: [6, 2], player2: [4, 1], winner: "player1" },
    }).form;
    expect(stopped).toMatchObject({
      result: "Retired",
      stopReason: "retired",
      retiredSide: "opponent",
    });
    expect(refillOf({ result: "Final Score" }).form).not.toHaveProperty(
      "result",
    );
  });
});

// ─── The save, through the real hook ───────────────────────────────────────

function courtVideo() {
  return new File(["video-bytes"], "court-one.mp4", {
    type: "video/mp4",
    lastModified: 1_700_000_000_000,
  });
}

type Harness = ReturnType<typeof uploadWizardHarness>;

/** Pick the new file and answer its whole video check. */
async function answerVideo(h: Harness, topIsSeatOne = true) {
  await h.current.onVideoPick(courtVideo());
  await h.flush();
  h.current.handleTrimChange(0, 3600);
  h.render();
  h.current.handleFileContinue();
  h.render();
  h.current.handleInputChange("fixedCamera", true);
  h.current.handleInputChange("initialTopPlayerIsPlayer1", topIsSeatOne);
  h.render();
  h.current.handleTrimContinue();
  h.render();
}

function refillHarness(
  over: Parameters<typeof uploadWizardHarness>[0] = {},
  refill = refillOf(),
) {
  const created: { matchId: string; won: boolean | null }[] = [];
  const h = uploadWizardHarness({
    team: true,
    recordScoutedPlayer: (args) => ({
      data: args.p_last_name === "Stone" ? "sp-1" : "sp-2",
      error: null,
    }),
    ...over,
    props: {
      initialProvider: null,
      initialSubject: { kind: "scouting" },
      scoutingRefill: refill,
      onCreated: (match) => created.push(match),
      ...over.props,
    },
  });
  return { h, created };
}

test.describe("the refilled wizard", () => {
  test("opens as scouting on the file step, both seats filled, the court end unanswered", async () => {
    const { h } = refillHarness();
    await h.flush();
    expect(h.current.step).toBe("file");
    expect(h.current.firstStep).toBe("file");
    expect(h.current.selectedProvider).toBe("video");
    expect(h.current.whoPlayed.subject).toEqual({ kind: "scouting" });
    expect(h.current.eligibility).toMatchObject({ ok: true, scouting: true });
    expect(h.current.formData.playerName).toBe("Avery Stone");
    expect(h.current.formData.opponentName).toBe("Blake Rivers");
    expect(h.current.formData.initialTopPlayerIsPlayer1).toBeUndefined();

    // Still unanswered once the new file is in, and the new file's own date
    // does not move the stored day.
    await h.current.onVideoPick(courtVideo());
    await h.flush();
    expect(h.current.formData.initialTopPlayerIsPlayer1).toBeUndefined();
    expect(h.current.formData.fixedCamera).toBeUndefined();
    expect(h.current.formData.date).toBe("2026-11-02");
  });

  test("its subject is settled: no other choice, no starting over", async () => {
    const { h } = refillHarness();
    await h.flush();
    h.current.whoPlayed.choose({
      kind: "roster",
      playerId: "athlete",
      name: "Player athlete",
    });
    h.render();
    h.current.startOver();
    h.render();
    h.current.handleBack();
    h.render();
    expect(h.current.whoPlayed.subject).toEqual({ kind: "scouting" });
    expect(h.current.step).toBe("file");
    expect(h.current.formData.playerName).toBe("Avery Stone");
  });

  test("a re-render with an equal refill keeps the live answers", async () => {
    const { h } = refillHarness();
    await h.flush();
    h.current.handleInputChange("eventName", "Typed Event");
    h.render();
    h.props.scoutingRefill = structuredClone(refillOf());
    h.render();
    await h.flush();
    expect(h.current.formData.eventName).toBe("Typed Event");
  });

  test("a rename after the court-end answer still clears it", async () => {
    const { h } = refillHarness();
    await h.flush();
    await answerVideo(h);
    expect(h.current.formData.initialTopPlayerIsPlayer1).toBe(true);
    h.current.handleInputChange("playerName", "Casey Vale");
    h.render();
    expect(h.current.formData.initialTopPlayerIsPlayer1).toBeUndefined();
  });

  test("nothing it holds reaches localStorage", () => {
    expect(
      source(
        "src/components/dashboard/matches/new-match-wizard/useUploadMatchWizard.ts",
      ),
    ).toMatch(/if \(!refillMatchId\)\s*saveFormDataToStorage\(/);
  });
});

test.describe("saving a refill", () => {
  test("updates the existing match and inserts none", async () => {
    const { h, created } = refillHarness();
    await h.flush();
    await answerVideo(h, false);
    expect(h.current.step).toBe("match");
    await h.current.handleCreateMatch();
    h.render();
    expect(h.current.error).toBeNull();

    const on = (method: string) =>
      h.queryCalls.filter((call) => call.method === method);
    expect(on("insert")).toHaveLength(0);
    expect(on("delete")).toHaveLength(0);
    expect(on("update")).toHaveLength(1);
    const at = h.queryCalls.findIndex((call) => call.method === "update");
    expect(h.queryCalls[at - 1]).toEqual({ method: "from", args: ["matches"] });
    expect(h.queryCalls[at + 1]).toEqual({ method: "eq", args: ["id", MATCH] });

    expect(h.writes[0]).toMatchObject({
      player1_name: "Avery Stone",
      player2_name: "Blake Rivers",
      scouted_player1_id: "sp-1",
      scouted_player2_id: "sp-2",
      player1_program_id: "prog-x",
      player1_school: null,
      opponent_program_id: null,
      opponent_school: "Riverside Academy",
      player_hand: "left",
      opponent_backhand: "one-handed",
      tournament_name: "Fall Regionals",
      round: "QF",
      date: "2026-11-02",
      format: { best_of: 3, ad_scoring: true, play_on_lets: false },
      score: { player1: [7, 6], player2: [6, 3] },
      fixed_camera: true,
      initial_top_player_is_player1: false,
      duration: 3_600_000,
    });
    // The columns a match is created with. `scouting` and `program_id` are
    // the two the database refuses a change to.
    for (const key of [
      "id",
      "scouting",
      "program_id",
      "event_entry_id",
      "created_by",
      "player1_id",
      "player2_id",
      "opponent_player_id",
      "private",
      "source_provider",
      "analysis_method",
    ])
      expect(h.writes[0], key).not.toHaveProperty(key);
    // It never stopped, so its caption is left alone.
    expect(h.writes[0]).not.toHaveProperty("result");

    expect(h.contributions).toHaveLength(0);
    // The success screen, the job and the draft sweep all get the same id,
    // and scouting film was neither won nor lost.
    expect(created).toMatchObject([{ matchId: MATCH, won: null }]);
    expect(h.draftDeletesForMatch).toEqual([MATCH]);
  });

  test("hangs the new job and the new video on that match, with the new court end", async () => {
    const processingJobs: Record<string, unknown>[] = [];
    const { h } = refillHarness({ processingJobs });
    await h.flush();
    await answerVideo(h, false);
    await h.current.handleCreateMatch();
    expect(h.current.error).toBeNull();
    expect(processingJobs).toMatchObject([
      { matchId: MATCH, startSeconds: 0, endSeconds: 3600 },
      {
        matchId: MATCH,
        jobId: "job-1",
        answers: { initialTopPlayerIsPlayer1: false, fixedCamera: true },
      },
    ]);
  });

  test("a failed record keeps the stored seat, unless that seat changed", async () => {
    const { h } = refillHarness({
      recordScoutedPlayer: () => ({
        data: null,
        error: { message: "not authorized" },
      }),
    });
    await h.flush();
    h.current.handleInputChange("opponentName", "Casey Vale");
    h.render();
    await answerVideo(h);
    await h.current.handleCreateMatch();
    expect(h.writes).toHaveLength(1);
    expect(h.writes[0]).not.toHaveProperty("scouted_player1_id");
    expect(h.writes[0]).toMatchObject({
      player2_name: "Casey Vale",
      scouted_player2_id: null,
    });
  });

  test("a match that had stopped and is now finished drops the old label", async () => {
    const { h } = refillHarness(
      {},
      refillOf({ result: "Unfinished", stop_reason: "clinched" }),
    );
    await h.flush();
    await answerVideo(h);
    await h.current.handleCreateMatch();
    expect(h.writes[0]).toMatchObject({
      result: "Final Score",
      stop_reason: null,
    });
  });

  test("without a refill a scouting save still inserts", async () => {
    const { h } = refillHarness({ props: { scoutingRefill: null } });
    await h.flush();
    h.current.handleProviderContinue();
    h.render();
    for (const [field, value] of Object.entries(refillOf().form))
      h.current.handleInputChange(field as "playerName", value as string);
    h.render();
    await answerVideo(h);
    await h.current.handleCreateMatch();
    h.render();
    expect(h.current.error).toBeNull();
    expect(h.queryCalls.some((c) => c.method === "insert")).toBe(true);
    expect(h.queryCalls.some((c) => c.method === "update")).toBe(false);
    expect(h.writes[0]).toMatchObject({ scouting: true, program_id: "team-a" });
  });
});

// ─── Drafts ────────────────────────────────────────────────────────────────

function draftOf(over: Partial<MatchDraft> = {}): MatchDraft {
  return {
    id: "draft-r",
    step: "match",
    stepCount: 4,
    stepIndex: 3,
    // A source a refill never uses, as a hand-edited payload could carry.
    provider: "swing-vision",
    formData: {
      ...refillOf().form,
      eventName: "Saved Event",
    } as MatchDraft["formData"],
    fileName: "court-one.mp4",
    preset: null,
    attachedLine: null,
    subject: { kind: "scouting" },
    scoutingMatchId: MATCH,
    updatedAt: "2026-11-20T00:00:00.000Z",
    ...over,
  };
}

test.describe("a refill's draft", () => {
  test("names its match, and no other scouting draft does", async () => {
    const { h } = refillHarness({ draftSave: "saved" });
    await h.flush();
    expect(await h.current.saveDraft()).toBe(true);
    expect(h.draftSaves[0]).toMatchObject({
      subject: { kind: "scouting" },
      preset: null,
      scoutingMatchId: MATCH,
    });

    const plain = refillHarness({
      draftSave: "saved",
      props: { scoutingRefill: null },
    });
    await plain.h.flush();
    await plain.h.current.saveDraft();
    expect(plain.h.draftSaves[0]).not.toHaveProperty("scoutingMatchId");
  });

  test("resumes onto the same match, its own answers kept", async () => {
    const { h, created } = refillHarness({ props: { draft: draftOf() } });
    await h.flush();
    expect(h.current.step).toBe("file");
    expect(h.current.selectedProvider).toBe("video");
    expect(h.current.formData.eventName).toBe("Saved Event");
    await answerVideo(h);
    await h.current.handleCreateMatch();
    expect(h.queryCalls.some((c) => c.method === "insert")).toBe(false);
    expect(h.queryCalls).toContainEqual({ method: "eq", args: ["id", MATCH] });
    expect(created[0]?.matchId).toBe(MATCH);
    expect(h.draftDeletes).toEqual(["draft-r"]);
  });

  test("both pages re-resolve the match and never open it as a new upload", () => {
    for (const page of [
      "src/app/dashboard/matches/new/page.tsx",
      "src/app/dashboard/team/upload/page.tsx",
    ]) {
      const text = source(page);
      expect(text, page).toMatch(
        /if \((draft\?|loadedDraft)\.scoutingMatchId && !refill\)\s*redirect\(/,
      );
      // After `initialSubject`, so a saved subject cannot override it.
      expect(text, page).toMatch(
        /initialSubject=\{initialSubject\}\s*\{\.\.\.scoutingRefillProps\(refill\)\}/,
      );
    }
  });

  test("folds onto its match over the failed job it replaces", () => {
    expect(draftTargetMatchId(draftOf())).toBe(MATCH);
    expect(
      draftTargetFromColumns({
        preset_match_id: null,
        line_match_id: null,
        scouting_match_id: MATCH,
      }),
    ).toBe(MATCH);
    const draft = { matchId: MATCH, updatedAt: "2026-11-20T00:00:00Z" };
    expect(
      foldDrafts([{ ...draft, replacesVideo: true }], [MATCH], [MATCH])
        .byMatchId.size,
    ).toBe(1);
    // Any other draft on a match with a job is still stale.
    expect(foldDrafts([draft], [MATCH], [MATCH]).byMatchId.size).toBe(0);
  });

  test("listed until a job newer than it exists, and swept with its match", async () => {
    const list = async (jobCreatedAt: string) => {
      const removed: unknown[] = [];
      const filters: string[] = [];
      const client = {
        auth: { getUser: async () => ({ data: { user: { id: "user" } } }) },
        from(table: string) {
          let deleting = false;
          const chain: Record<string, unknown> = {
            select: () => chain,
            order: () => chain,
            eq: () => chain,
            is: () => chain,
            delete: () => ((deleting = true), chain),
            or: (text: string) => (filters.push(text), chain),
            in: (_column: string, ids: unknown) => {
              if (deleting) removed.push(ids);
              return chain;
            },
            then: (done: (value: unknown) => void) =>
              done({
                data:
                  table === "processing_jobs"
                    ? [{ match_id: MATCH, created_at: jobCreatedAt }]
                    : [
                        {
                          id: "draft-r",
                          step: "match",
                          provider: null,
                          updated_at: "2026-11-20T00:00:00Z",
                          preset_match_id: null,
                          line_match_id: null,
                          scouting_match_id: MATCH,
                        },
                      ],
                error: null,
              }),
          };
          return chain;
        },
      };
      const actions = createLoader({
        stubs: {
          "@/lib/supabase/server": { createClient: async () => client },
          "@/lib/workspace/active-workspace-server": {},
          "@/lib/workspace/types": {},
          "@/lib/data/schedule-server": {},
          "@/lib/data/opponents-server": {},
          "@/lib/data/person-name": {},
          "@/lib/schedule/entry-state": {},
          "@/lib/schedule/attach-line-state": {},
          "@/lib/data/roster-ids": {},
        },
      }).load("src/lib/wizard/actions.ts") as {
        listMatchDrafts: (scope: {
          programId: string | null;
        }) => Promise<{ matchId: string | null; replacesVideo?: boolean }[]>;
        deleteMatchDraftsForMatch: (id: string) => Promise<void>;
      };
      const drafts = await actions.listMatchDrafts({ programId: "team-a" });
      await actions.deleteMatchDraftsForMatch(MATCH);
      return { drafts, removed, filters };
    };

    const before = await list("2026-11-19T00:00:00Z");
    expect(before.drafts).toMatchObject([
      { matchId: MATCH, replacesVideo: true },
    ]);
    expect(before.removed).toEqual([]);
    expect(before.filters[0]).toContain(
      `payload->>scoutingMatchId.eq.${MATCH}`,
    );

    const after = await list("2026-11-21T00:00:00Z");
    expect(after.drafts).toEqual([]);
    expect(after.removed).toEqual([["draft-r"]]);
  });
});

// ─── Who may open it ───────────────────────────────────────────────────────

const STAFF = { id: "team-a", kind: "team", role: "coach" } as const;

async function resolveTarget(
  over: {
    workspace?: { id: string; kind: "team" | "personal"; role: string };
    viewer?: string;
    row?: Record<string, unknown> | null;
    status?: string | null;
    jobsFail?: boolean;
    readFails?: boolean;
  } = {},
) {
  const filters: unknown[][] = [];
  const dbRow =
    over.row === null
      ? null
      : {
          ...row(),
          created_by: "coach",
          source_provider: "splitstep",
          player1_program_id: "prog-x",
          opponent_program_id: null,
          player1_program: {
            id: "prog-x",
            school_name: "Xavier",
            school_abbrev: "XAV",
            crest_path: null,
            conference: null,
            division: null,
            team: "womens",
          },
          opponent_program: null,
          ...over.row,
        };
  const chain = {
    select: () => chain,
    eq: (...args: unknown[]) => (filters.push(args), chain),
    maybeSingle: async () =>
      over.readFails
        ? { data: null, error: { message: "connection reset" } }
        : { data: dbRow, error: null },
  };
  const session = { from: () => chain };
  const server = createLoader({
    stubs: {
      "@/lib/supabase/server": { createClient: async () => session },
      "@/lib/data/teams-server": { crestUrl: async () => null },
      "@/lib/services/upload": {
        providerKindOrNull: (id: string) =>
          id === "swing-vision" ? "import" : "processing",
      },
      "@/lib/data/match-analysis-server": {
        loadMatchAnalysis: async () => {
          if (over.jobsFail) throw new Error("could not read jobs");
          const status = over.status ?? null;
          return new Map(status ? [[MATCH, { status }]] : []);
        },
      },
    },
  }).load("src/lib/data/scouting-refill-server.ts") as {
    getScoutingRefillTarget: (
      workspace: unknown,
      viewer: string,
      id: string,
    ) => Promise<{ kind: string; href?: string; refill?: unknown } | null>;
  };
  const target = await server.getScoutingRefillTarget(
    over.workspace ?? STAFF,
    over.viewer ?? "coach",
    MATCH,
  );
  return { target, filters };
}

const CLOSED = { kind: "closed", href: `/dashboard/matches/${MATCH}` };

test.describe("getScoutingRefillTarget", () => {
  test("the staff member who recorded it gets the wizard, for this program's scouting row alone", async () => {
    const { target, filters } = await resolveTarget({ status: "failed" });
    expect(target).toMatchObject({
      kind: "wizard",
      refill: {
        matchId: MATCH,
        form: { playerTeamProgram: { id: "prog-x", schoolName: "Xavier" } },
      },
    });
    expect(filters).toEqual([
      ["id", MATCH],
      ["program_id", "team-a"],
      ["scouting", true],
    ]);
  });

  test("a match with no job at all opens too", async () => {
    expect((await resolveTarget()).target?.kind).toBe("wizard");
  });

  test("a player, a personal workspace and an unreadable row get nothing", async () => {
    for (const over of [
      { workspace: { ...STAFF, role: "player" } },
      { workspace: { id: "coach", kind: "personal", role: "owner" } as const },
      { row: null },
    ])
      expect((await resolveTarget(over)).target).toBeNull();
  });

  test("a failed read of the match throws rather than reading as no match", async () => {
    await expect(resolveTarget({ readFails: true })).rejects.toThrow(
      "Could not read the scouting match: connection reset",
    );
  });

  test("a live or analysed job, or an unreadable one, closes it", async () => {
    for (const status of [
      "uploading",
      "queued",
      "processing",
      "completed",
      "derivation_failed",
    ])
      expect((await resolveTarget({ status })).target, status).toEqual(CLOSED);
    expect((await resolveTarget({ jobsFail: true })).target).toEqual(CLOSED);
  });

  test("an import closes it", async () => {
    expect(
      (await resolveTarget({ row: { source_provider: "swing-vision" } }))
        .target,
    ).toEqual(CLOSED);
  });

  test("a school the read could not bring back closes it, rather than save as cleared", async () => {
    expect(
      (await resolveTarget({ row: { player1_program: null } })).target,
    ).toEqual(CLOSED);
  });

  test("only the creator may: the upload routes take a video from nobody else, the owner included", async () => {
    expect((await resolveTarget({ viewer: "other" })).target).toEqual(CLOSED);
    expect(
      (
        await resolveTarget({
          workspace: { ...STAFF, role: "owner" },
          viewer: "own",
        })
      ).target,
    ).toEqual(CLOSED);
    expect(source("src/lib/data/scouting-refill-server.ts")).not.toContain(
      "supabase/admin",
    );
  });
});

test.describe("the routes", () => {
  test("a scouting row leaves the preset path before a preset is built", () => {
    const page = source("src/app/dashboard/team/upload/page.tsx");
    const branch = page.indexOf("if (single.scouting)");
    expect(branch).toBeGreaterThan(-1);
    expect(branch).toBeLessThan(page.indexOf("singleMatchPreset({"));
    // `?subject=scouting&match=` is decided on `match`, which comes here.
    const fresh = source("src/app/dashboard/matches/new/page.tsx");
    expect(fresh.indexOf("if (match) {")).toBeLessThan(
      fresh.indexOf("linkSubject: subject"),
    );
  });

  test("a closed match leaves from the open flow, so the post-save refresh cannot", () => {
    const flow = source(
      "src/components/dashboard/matches/new-match-wizard/UploadMatchFlow.tsx",
    );
    expect(flow).toContain("useState(closedHref ?? null)");
    expect(flow).toContain("router.replace(closedAtOpen)");
    const page = source("src/app/dashboard/team/upload/page.tsx");
    expect(page).not.toContain("redirect(refill.href)");
  });

  test("a personal scouting row is not refilled as the viewer's own match", () => {
    const loader = source("src/lib/data/add-video-server.ts");
    expect(loader).toContain("if (data.scouting) return backToMatch;");
    expect(loader.indexOf("if (data.scouting)")).toBeLessThan(
      loader.indexOf("singleMatchPreset({"),
    );
  });
});
