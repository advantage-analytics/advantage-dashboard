import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { expect, test } from "@playwright/test";

import {
  playerTeamColumns,
  resolveScoutingSeats,
  type RecordScoutedPlayer,
} from "@/components/dashboard/matches/new-match-wizard/scouting-seats";
import {
  draftResumeStep,
  draftScoutingSubject,
  rosterSubjectOrNull,
  scoutingSubjectOffered,
  seedIsDraftsOwnSubject,
  wizardUploadEligibility,
} from "@/components/dashboard/matches/new-match-wizard/subject-eligibility";
import {
  DEFAULT_FORM_DATA,
  type FormData,
  type MatchDraft,
  type OpponentTeamProgram,
} from "@/components/dashboard/matches/new-match-wizard/types";
import {
  buildMatchData,
  determineWinner,
  type MatchMetadata,
} from "@/components/dashboard/matches/new-match-wizard/utils";
import type { UseUploadMatchWizardProps } from "@/components/dashboard/matches/new-match-wizard/useUploadMatchWizard";
import type { RosterPlayerOption } from "@/lib/data/roster-shared";
import { resolveRosterSubject } from "@/lib/wizard/roster-subject";
import type { Workspace } from "@/lib/workspace/types";
import {
  SCOUTING_STAFF_ONLY_REFUSAL,
  SCOUTING_TEAM_ONLY_REFUSAL,
} from "@/lib/workspace/upload-eligibility";
import {
  parsedNames,
  uploadWizardHarness,
} from "./fixtures/upload-wizard-hook";
import { createLoader } from "./fixtures/vm-modules";

/**
 * T14 (plan step D1) — the scouting subject in the wizard's MODEL and WRITER.
 *
 * A scouting match is film of two players who are both somebody else's, so
 * the row has no "our" seat: `player1_id`, `player2_id` and `event_entry_id`
 * are NULL (`matches_scouting_shape`), seat one lives in `scouted_player1_id`
 * / `player1_program_id` / `player1_school`, seat two in the `opponent_*`
 * columns. Offline throughout: the pure rules are called directly, and the
 * save runs the real hook through `uploadWizardHarness` (a VM — no DOM, no
 * network, no database).
 *
 * Nothing here is on screen yet. The step-1 choice, the two typed players
 * and the crest are later tasks; this pins what they will write.
 */

const WIZARD = "src/components/dashboard/matches/new-match-wizard";
const source = (path: string) => readFileSync(resolve(path), "utf8");

function workspace(over: Partial<Workspace> = {}): Workspace {
  return {
    id: "team-a",
    kind: "team",
    name: "Team A",
    team: null,
    orgType: "college",
    timeZone: "UTC",
    role: "coach",
    mark: "T",
    canSubmitVideo: true,
    programStatus: "active",
    playersCanUpload: true,
    memberUploadEnabled: true,
    uploadPolicy: "everyone",
    eventsPolicy: "staff",
    myPlayerId: null,
    ...over,
  } as Workspace;
}

const program = (id: string, schoolName: string): OpponentTeamProgram => ({
  id,
  schoolName,
  shortCode: null,
  crestUrl: null,
  conference: null,
  division: null,
});

const form = (over: Partial<FormData> = {}): FormData => ({
  ...DEFAULT_FORM_DATA,
  playerName: "Avery Stone",
  opponentName: "Blake Rivers",
  playerScores: [6, 6],
  opponentScores: [3, 4],
  date: "2026-11-20",
  ...over,
});

const metadata = (over: Partial<MatchMetadata> = {}): MatchMetadata => ({
  userId: "coach-login",
  sourceProvider: "splitstep",
  analysisMethod: "ai",
  programId: "team-a",
  ...over,
});

/** The row `buildMatchData` writes for a form, attributed to `subjectId`. */
function rowFor(
  data: FormData,
  meta: MatchMetadata,
  subjectId: string | null = null,
) {
  const { winner, loser } = determineWinner(
    data.playerScores,
    data.opponentScores,
    3,
    subjectId,
    data.playerName,
    data.opponentName,
  );
  return buildMatchData("match-1", data, winner, loser, false, meta);
}

// ─── The subject, and who is offered it ────────────────────────────────────

test.describe("the scouting subject is offered to a team's staff only", () => {
  test("owner, coach and staff of a team are offered it", () => {
    for (const role of ["owner", "coach", "staff"] as const) {
      expect(scoutingSubjectOffered(workspace({ role })), role).toBe(true);
    }
  });

  test("a player is not, whatever the upload policy says", () => {
    expect(
      scoutingSubjectOffered(
        workspace({ role: "player", uploadPolicy: "everyone" }),
      ),
    ).toBe(false);
  });

  test("a personal workspace is not, though its role is owner", () => {
    expect(
      scoutingSubjectOffered(workspace({ kind: "personal", role: "owner" })),
    ).toBe(false);
  });

  test("the contract passes staff with no attribution and no roster read", () => {
    expect(
      wizardUploadEligibility({
        workspace: workspace(),
        viewerId: "coach-login",
        subject: { kind: "scouting" },
        // Not loaded — a played match would be refused as `roster-unknown`.
        roster: undefined,
      }),
    ).toEqual({ ok: true, attribution: null, scouting: true });
  });

  test("a hand-built scouting subject is refused for a player and a personal workspace", () => {
    expect(
      wizardUploadEligibility({
        workspace: workspace({ role: "player" }),
        viewerId: "player-login",
        subject: { kind: "scouting" },
        roster: [],
      }),
    ).toMatchObject({ ok: false, message: SCOUTING_STAFF_ONLY_REFUSAL });
    expect(
      wizardUploadEligibility({
        workspace: workspace({
          kind: "personal",
          role: "owner",
          programStatus: null,
        }),
        viewerId: "me",
        subject: { kind: "scouting" },
        roster: undefined,
      }),
    ).toMatchObject({ ok: false, message: SCOUTING_TEAM_ONLY_REFUSAL });
  });

  test("a played match still resolves to an id, never to scouting", () => {
    const result = wizardUploadEligibility({
      workspace: workspace(),
      viewerId: "coach-login",
      subject: { kind: "roster", playerId: "p1", name: "Sam Player" },
      roster: [{ playerId: "p1", userId: null }],
    });
    expect(result).toEqual({ ok: true, attribution: "p1" });
  });

  test("a loaded roster does not clear a scouting subject", () => {
    const scouting = { kind: "scouting" } as const;
    expect(
      rosterSubjectOrNull(scouting, [{ playerId: "p1", userId: null }]),
    ).toBe(scouting);
    // `self` in a team picker still clears, as before.
    expect(
      rosterSubjectOrNull({ kind: "self" }, [{ playerId: "p1", userId: null }]),
    ).toBeNull();
  });

  test("the hook refuses to install it for a player, and installs it for a coach", async () => {
    const player = uploadWizardHarness({
      team: true,
      workspace: { role: "player" },
    });
    await player.flush();
    player.current.whoPlayed.choose({ kind: "scouting" });
    player.render();
    expect(player.current.whoPlayed.subject).toBeNull();

    const coach = uploadWizardHarness({ team: true });
    await coach.flush();
    coach.current.whoPlayed.choose({ kind: "scouting" });
    coach.render();
    expect(coach.current.whoPlayed.subject).toEqual({ kind: "scouting" });
    // Seat one is typed later: never the uploader's name.
    expect(coach.current.formData.playerName).toBe("");
    expect(coach.current.eligibility).toEqual({
      ok: true,
      attribution: null,
      scouting: true,
    });
  });

  test("a personal workspace's hook refuses it too", async () => {
    const h = uploadWizardHarness();
    await h.flush();
    h.current.whoPlayed.choose({ kind: "scouting" });
    h.render();
    expect(h.current.whoPlayed.subject).toBeNull();
  });
});

// ─── The row ───────────────────────────────────────────────────────────────

test.describe("the scouting row shape", () => {
  test("scouting: true, both seat ids null, seat one's school a directory program", () => {
    const row = rowFor(
      form({
        playerTeamProgram: program("prog-x", "Xavier"),
        // A typed school under a picked program is the same answer said
        // less precisely: the program wins and the text is not written.
        playerTeamSchool: "Xavier U",
        opponentTeamProgram: program("prog-y", "Yale"),
      }),
      metadata({
        // A remembered `program_players` id is a played match's: a scouting
        // row never writes it (`matches_scouting_shape`).
        opponentPlayerId: "roster-row",
        scouting: { scoutedPlayer1Id: "sp-1", scoutedPlayer2Id: "sp-2" },
      }),
    );
    expect(row).toMatchObject({
      scouting: true,
      player1_id: null,
      player2_id: null,
      player1_name: "Avery Stone",
      player2_name: "Blake Rivers",
      scouted_player1_id: "sp-1",
      scouted_player2_id: "sp-2",
      player1_program_id: "prog-x",
      player1_school: null,
      opponent_player_id: null,
      opponent_program_id: "prog-y",
      opponent_school: null,
      program_id: "team-a",
      created_by: "coach-login",
    });
    // `event_entry_id` is the insert's to add; the row never carries a line.
    expect(row).not.toHaveProperty("event_entry_id");
  });

  test("a typed school fills player1_school and leaves the program null", () => {
    const row = rowFor(
      form({ playerTeamSchool: "  Riverside Academy " }),
      metadata({
        scouting: { scoutedPlayer1Id: null, scoutedPlayer2Id: null },
      }),
    );
    expect(row).toMatchObject({
      scouting: true,
      scouted_player1_id: null,
      scouted_player2_id: null,
      player1_program_id: null,
      player1_school: "Riverside Academy",
    });
    expect(playerTeamColumns({})).toEqual({
      player1_program_id: null,
      player1_school: null,
    });
  });

  test("no id reaches either seat, whatever the caller was holding", () => {
    // A subject id handed to `determineWinner`, and a teammate seat, are both
    // things a scouting row must not write: the shape check would refuse the
    // insert, and `player1_id` / `player2_id` are arms of the SELECT policy.
    const row = rowFor(
      form(),
      metadata({
        teammateSeatId: "teammate-seat",
        scouting: { scoutedPlayer1Id: null, scoutedPlayer2Id: null },
      }),
      "someone-of-ours",
    );
    expect(row.player1_id).toBeNull();
    expect(row.player2_id).toBeNull();
  });

  test("the score and names are written exactly as for a played match", () => {
    const data = form({ playerTeamProgram: program("prog-x", "Xavier") });
    const scouting = rowFor(
      data,
      metadata({
        scouting: { scoutedPlayer1Id: null, scoutedPlayer2Id: null },
      }),
    );
    const played = rowFor(data, metadata(), "p1");
    expect(scouting.score).toEqual(played.score);
    expect(scouting.format).toEqual(played.format);
    expect(scouting.date).toBe(played.date);
  });

  test("a played match's row carries none of the scouting keys", () => {
    // The non-scouting shape is unchanged: not `scouting: false`, not null
    // seat-one columns — the keys are absent, so the insert is what it was.
    const row = rowFor(
      // Seat-one school left on the form by a subject change is not read.
      form({ playerTeamProgram: program("prog-x", "Xavier") }),
      metadata({ opponentPlayerId: "opp-1" }),
      "p1",
    );
    for (const key of [
      "scouting",
      "scouted_player1_id",
      "scouted_player2_id",
      "player1_program_id",
      "player1_school",
    ]) {
      expect(row, key).not.toHaveProperty(key);
    }
    expect(row.player1_id).toBe("p1");
    expect(row.opponent_player_id).toBe("opp-1");
  });
});

// ─── The two scouted players ───────────────────────────────────────────────

/** A recording `record`, answering from a map of last names. */
function recorder(answers: Record<string, string | null | Error>) {
  const calls: Parameters<RecordScoutedPlayer>[0][] = [];
  const record: RecordScoutedPlayer = async (player) => {
    calls.push(player);
    const answer = answers[player.lastName] ?? null;
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { calls, record };
}

test.describe("record_scouted_player, once per named seat", () => {
  test("both seats in the directory: two calls, each with that seat's school and style", async () => {
    const { calls, record } = recorder({ Stone: "sp-1", Rivers: "sp-2" });
    const seats = await resolveScoutingSeats({
      form: form({
        playerTeamProgram: program("prog-x", "Xavier"),
        opponentTeamProgram: program("prog-y", "Yale"),
        playerHand: "right",
        playerBackhand: "two-handed",
        opponentHand: "left",
      }),
      programId: "team-a",
      record,
    });
    expect(calls).toEqual([
      {
        schoolProgramId: "prog-x",
        school: null,
        firstName: "Avery",
        lastName: "Stone",
        hand: "right",
        backhand: "two-handed",
      },
      {
        schoolProgramId: "prog-y",
        school: null,
        firstName: "Blake",
        lastName: "Rivers",
        hand: "left",
        backhand: null,
      },
    ]);
    expect(seats).toEqual({
      scoutedPlayer1Id: "sp-1",
      scoutedPlayer2Id: "sp-2",
    });
  });

  test("a typed school, or none, is recorded too: the row is the team's own", async () => {
    const { calls, record } = recorder({ Stone: "sp-1", Rivers: "sp-2" });
    const seats = await resolveScoutingSeats({
      form: form({
        playerTeamSchool: "  Riverside Academy ",
        // A typed school under a picked program: the program wins, as on
        // the match row.
        opponentTeamProgram: program("prog-y", "Yale"),
        opponentTeamSchool: "Yale U",
      }),
      programId: "team-a",
      record,
    });
    expect(calls.map((c) => [c.lastName, c.schoolProgramId, c.school])).toEqual(
      [
        ["Stone", null, "Riverside Academy"],
        ["Rivers", "prog-y", null],
      ],
    );
    expect(seats).toEqual({
      scoutedPlayer1Id: "sp-1",
      scoutedPlayer2Id: "sp-2",
    });

    const none = recorder({ Stone: "sp-1", Rivers: "sp-2" });
    expect(
      await resolveScoutingSeats({
        form: form(),
        programId: "team-a",
        record: none.record,
      }),
    ).toEqual({ scoutedPlayer1Id: "sp-1", scoutedPlayer2Id: "sp-2" });
    expect(none.calls.map((c) => [c.schoolProgramId, c.school])).toEqual([
      [null, null],
      [null, null],
    ]);
  });

  test("a refusal leaves that seat name-only and still resolves the other", async () => {
    // The function's answer as a null result and as a thrown error.
    for (const refused of [null, new Error("not authorized")]) {
      const { calls, record } = recorder({ Stone: refused, Rivers: "sp-2" });
      const seats = await resolveScoutingSeats({
        form: form({
          playerTeamProgram: program("prog-x", "Xavier"),
          opponentTeamProgram: program("prog-y", "Yale"),
        }),
        programId: "team-a",
        record,
      });
      expect(calls).toHaveLength(2);
      expect(seats).toEqual({
        scoutedPlayer1Id: null,
        scoutedPlayer2Id: "sp-2",
      });
    }
  });

  test("a single-token name is recorded as a last name; our own school and a blank seat make no call", async () => {
    const { calls, record } = recorder({ Kim: "sp-1", Rivers: "x" });
    const seats = await resolveScoutingSeats({
      form: form({
        playerName: " Kim ",
        playerTeamProgram: program("prog-x", "Xavier"),
        // Our own school: a roster row, never a scouted one.
        opponentTeamProgram: program("team-a", "Team A"),
      }),
      programId: "team-a",
      record,
    });
    expect(calls).toEqual([
      {
        schoolProgramId: "prog-x",
        school: null,
        firstName: null,
        lastName: "Kim",
        hand: null,
        backhand: null,
      },
    ]);
    expect(seats).toEqual({ scoutedPlayer1Id: "sp-1", scoutedPlayer2Id: null });

    const blank = recorder({});
    expect(
      await resolveScoutingSeats({
        form: form({ playerName: "   ", opponentName: "" }),
        programId: "team-a",
        record: blank.record,
      }),
    ).toEqual({ scoutedPlayer1Id: null, scoutedPlayer2Id: null });
    expect(blank.calls).toHaveLength(0);
  });

  test("an id the form remembers from the opponent menu is never read", () => {
    const seats = source(`${WIZARD}/scouting-seats.ts`);
    const body = seats.slice(seats.indexOf("export async function resolve"));
    expect(body).not.toContain("opponentPlayerId:");
    expect(body).not.toContain("form.opponentPlayerId");
  });

  test("the save records scouted players and never contributes one to the shared registry", () => {
    const hook = source(`${WIZARD}/useUploadMatchWizard.ts`);
    const save = hook.slice(
      hook.indexOf("scoutedSeats = await resolveScoutingSeats("),
      hook.indexOf("const metadata: MatchMetadata = {"),
    );
    expect(save).toContain('"record_scouted_player"');
    expect(save).not.toContain("contribute_opponent_player");
  });
});

// ─── The save, through the real hook ───────────────────────────────────────

/** Drive the hook from a fresh team wizard to a saved scouting match. */
async function saveScouting(
  recordScoutedPlayer: NonNullable<
    Parameters<typeof uploadWizardHarness>[0]
  >["recordScoutedPlayer"],
  onCreated?: UseUploadMatchWizardProps["onCreated"],
) {
  const h = uploadWizardHarness({
    team: true,
    props: { onCreated },
    recordScoutedPlayer,
    // A scouting save must never reach the shared registry.
    contributeOpponentPlayer: () => ({ data: "never", error: null }),
  });
  await h.flush();
  h.current.whoPlayed.choose({ kind: "scouting" });
  h.render();
  h.current.handleProviderContinue();
  h.render();
  const file = await h.pick("match.csv");
  file.resolve(parsedNames("Avery Stone", "Blake Rivers"));
  await h.flush();
  // An export names nobody of ours, so its player 1 is confirmed by hand.
  h.current.importIdentity.confirm();
  h.render();
  h.current.handleInputChange("playerHand", "right");
  h.current.handleInputChange("playerBackhand", "two-handed");
  h.current.handleInputChange("opponentHand", "left");
  h.current.handleInputChange("opponentBackhand", "one-handed");
  h.current.handleInputChange("playerTeamProgram", program("prog-x", "Xavier"));
  h.current.handleInputChange("opponentTeamProgram", program("prog-y", "Yale"));
  h.render();
  h.current.handleFileContinue();
  h.render();
  await h.current.handleCreateMatch();
  h.render();
  return h;
}

test.describe("saving a scouting match", () => {
  test("inserts one scouting row with both scouted ids, no opponent_player_id and no line", async () => {
    const h = await saveScouting((args) => ({
      data: args.p_school_program_id === "prog-x" ? "sp-1" : "sp-2",
      error: null,
    }));
    expect(h.current.error).toBeNull();
    // One call per seat, for this team, with the seat's school and style.
    expect(h.scoutedRecords).toEqual([
      {
        p_program_id: "team-a",
        p_first_name: "Avery",
        p_last_name: "Stone",
        p_school_program_id: "prog-x",
        p_school: null,
        p_hand: "right",
        p_backhand: "two-handed",
      },
      {
        p_program_id: "team-a",
        p_first_name: "Blake",
        p_last_name: "Rivers",
        p_school_program_id: "prog-y",
        p_school: null,
        p_hand: "left",
        p_backhand: "one-handed",
      },
    ]);
    expect(h.contributions).toHaveLength(0);
    expect(h.writes).toHaveLength(1);
    expect(h.queryCalls.some((c) => c.method === "insert")).toBe(true);
    expect(h.queryCalls.some((c) => c.method === "update")).toBe(false);
    expect(h.writes[0]).toMatchObject({
      scouting: true,
      player1_id: null,
      player2_id: null,
      event_entry_id: null,
      player1_name: "Avery Stone",
      player2_name: "Blake Rivers",
      scouted_player1_id: "sp-1",
      scouted_player2_id: "sp-2",
      player1_program_id: "prog-x",
      player1_school: null,
      opponent_player_id: null,
      opponent_program_id: "prog-y",
      program_id: "team-a",
      // The uploader is `created_by` and nothing else.
      created_by: "user",
    });
    // Nobody of ours: the winner is decided with no attribution at all.
    expect(h.winnerCalls[0]?.[3]).toBeNull();
  });

  test("the success screen says neither Won nor Lost", async () => {
    const created: (boolean | null)[] = [];
    const h = await saveScouting(
      () => ({ data: "sp-1", error: null }),
      (match) => created.push(match.won),
    );
    expect(h.current.error).toBeNull();
    expect(created).toEqual([null]);
  });

  test("a refused record still saves, with that seat name-only", async () => {
    const h = await saveScouting((args) =>
      args.p_school_program_id === "prog-x"
        ? { data: null, error: { message: "not authorized" } }
        : { data: "sp-2", error: null },
    );
    expect(h.current.error).toBeNull();
    expect(h.scoutedRecords).toHaveLength(2);
    expect(h.writes).toHaveLength(1);
    expect(h.writes[0]).toMatchObject({
      scouting: true,
      player1_name: "Avery Stone",
      // The name and the school stay; only the identity is missing.
      scouted_player1_id: null,
      player1_program_id: "prog-x",
      scouted_player2_id: "sp-2",
      opponent_player_id: null,
    });
  });

  test("both refused: the match is still the record", async () => {
    const h = await saveScouting(() => ({
      data: null,
      error: { message: "not authorized" },
    }));
    expect(h.current.error).toBeNull();
    expect(h.writes).toHaveLength(1);
    expect(h.writes[0]).toMatchObject({
      scouting: true,
      scouted_player1_id: null,
      scouted_player2_id: null,
      opponent_player_id: null,
    });
  });

  test("a played team match is written as before: no scouting keys, no contribution", async () => {
    const h = uploadWizardHarness({
      team: true,
      contributeOpponentPlayer: () => ({ data: "never", error: null }),
      recordScoutedPlayer: () => ({ data: "never", error: null }),
    });
    await h.flush();
    h.current.whoPlayed.choose({
      kind: "roster",
      playerId: "athlete",
      name: "Player athlete",
    });
    h.render();
    h.current.handleProviderContinue();
    h.render();
    const file = await h.pick("match.csv");
    file.resolve(parsedNames("Player athlete"));
    await h.flush();
    h.current.handleInputChange("playerHand", "right");
    h.current.handleInputChange("playerBackhand", "two-handed");
    h.current.handleInputChange("opponentHand", "left");
    h.current.handleInputChange("opponentBackhand", "one-handed");
    h.render();
    h.current.handleFileContinue();
    h.render();
    await h.current.handleCreateMatch();
    h.render();
    expect(h.writes).toHaveLength(1);
    expect(h.winnerCalls[0]?.[3]).toBe("athlete");
    expect(h.contributions).toHaveLength(0);
    expect(h.scoutedRecords).toHaveLength(0);
    for (const key of [
      "scouting",
      "scouted_player1_id",
      "scouted_player2_id",
      "player1_program_id",
      "player1_school",
    ]) {
      expect(h.writes[0], key).not.toHaveProperty(key);
    }
  });
});

// ─── Drafts ────────────────────────────────────────────────────────────────

function draftOf(over: Partial<MatchDraft> = {}): MatchDraft {
  return {
    id: "draft-s",
    step: "file",
    stepCount: 3,
    stepIndex: 1,
    provider: "swing-vision",
    formData: form({
      playerTeamProgram: program("prog-x", "Xavier"),
      opponentTeamSchool: "Riverside Academy",
    }),
    fileName: "film.csv",
    preset: null,
    attachedLine: null,
    subject: { kind: "scouting" },
    discipline: "singles",
    updatedAt: "2026-11-20T00:00:00.000Z",
    ...over,
  };
}

const rosterOption = (playerId: string, name: string): RosterPlayerOption =>
  ({
    playerId,
    userId: null,
    name,
    ladderPosition: null,
    classYear: null,
    email: null,
  }) as RosterPlayerOption;

test.describe("a draft that resumes as a scouting subject", () => {
  test("Save draft stores the scouting answer", async () => {
    const h = uploadWizardHarness({ team: true, draftSave: "saved" });
    await h.flush();
    h.current.whoPlayed.choose({ kind: "scouting" });
    h.render();
    expect(await h.current.saveDraft()).toBe(true);
    expect(h.draftSaves).toHaveLength(1);
    expect(h.draftSaves[0]).toMatchObject({ subject: { kind: "scouting" } });
  });

  test("the saved answer is re-checked against the viewer's role", () => {
    const draft = draftOf();
    for (const role of ["owner", "coach", "staff"] as const) {
      expect(draftScoutingSubject(draft, workspace({ role })), role).toEqual({
        kind: "scouting",
      });
    }
    // Since demoted to player, or resumed in a personal workspace.
    expect(
      draftScoutingSubject(draft, workspace({ role: "player" })),
    ).toBeNull();
    expect(
      draftScoutingSubject(
        draft,
        workspace({ kind: "personal", role: "owner" }),
      ),
    ).toBeNull();
    // A line is a match one of ours played.
    expect(
      draftScoutingSubject(
        draftOf({ preset: {} as MatchDraft["preset"] }),
        workspace(),
      ),
    ).toBeNull();
    // Every other draft.
    expect(
      draftScoutingSubject(draftOf({ subject: null }), workspace()),
    ).toBeNull();
    expect(
      draftScoutingSubject(
        draftOf({
          subject: { kind: "roster", playerId: "p1", name: "Sam Player" },
        }),
        workspace(),
      ),
    ).toBeNull();
    expect(draftScoutingSubject(null, workspace())).toBeNull();
  });

  test("a scouting draft never resolves to a roster player by name", () => {
    // The older-draft name guess is for rows with NO saved subject. A
    // scouting draft has one, and its seat-one name is somebody else's —
    // even when one of ours happens to share it.
    expect(
      resolveRosterSubject([rosterOption("p1", "Avery Stone")], {
        draft: draftOf(),
      }),
    ).toBeNull();
  });

  test("the seed is the draft's own answer only when both are scouting", () => {
    const roster = { kind: "roster", playerId: "p1", name: "Sam" } as const;
    expect(
      seedIsDraftsOwnSubject({ kind: "scouting" }, { kind: "scouting" }),
    ).toBe(true);
    expect(seedIsDraftsOwnSubject(roster, { kind: "scouting" })).toBe(false);
    expect(seedIsDraftsOwnSubject({ kind: "scouting" }, roster)).toBe(false);
    expect(seedIsDraftsOwnSubject({ kind: "scouting" }, null)).toBe(false);
    expect(seedIsDraftsOwnSubject(null, { kind: "scouting" })).toBe(false);
    expect(seedIsDraftsOwnSubject(roster, roster)).toBe(true);
    expect(seedIsDraftsOwnSubject(roster, { ...roster, playerId: "p2" })).toBe(
      false,
    );
    // And that answer is what lets the draft land past the step that asks.
    expect(draftResumeStep(true, true, true)).toBe("file");
    expect(draftResumeStep(true, false, true)).toBe("provider");
  });

  test("the hook resumes it as scouting, on the file step, with both typed players", async () => {
    const draft = draftOf();
    const h = uploadWizardHarness({
      team: true,
      props: { draft, initialSubject: { kind: "scouting" } },
    });
    await h.flush();
    expect(h.current.whoPlayed.subject).toEqual({ kind: "scouting" });
    expect(h.current.step).toBe("file");
    expect(h.current.formData.playerName).toBe("Avery Stone");
    expect(h.current.formData.opponentName).toBe("Blake Rivers");
    expect(h.current.formData.playerTeamProgram?.id).toBe("prog-x");
    expect(h.current.formData.opponentTeamSchool).toBe("Riverside Academy");
    expect(h.current.eligibility).toMatchObject({ ok: true, scouting: true });
  });

  test("a scouting draft with an empty seat one stays empty: no uploader name or style", async () => {
    // The profile prefill resolves after the seed, and a resumed draft never
    // goes through `chooseMatchSubject`. Seat one is somebody else's player:
    // the uploader's name ("Riley Player" in this harness) and their saved
    // hand and backhand must not land in it.
    const h = uploadWizardHarness({
      team: true,
      props: {
        draft: draftOf({ formData: form({ playerName: "" }) }),
        initialSubject: { kind: "scouting" },
      },
    });
    await h.flush();
    expect(h.current.whoPlayed.subject).toEqual({ kind: "scouting" });
    expect(h.current.formData.playerName).toBe("");
    expect(h.current.formData.playerHand).toBeUndefined();
    expect(h.current.formData.playerBackhand).toBeUndefined();
    expect(h.current.formData.playerStyleSource).toBeUndefined();
    // The guard is on the whole prefill, not on the style half alone.
    const hook = source(`${WIZARD}/useUploadMatchWizard.ts`);
    expect(hook).toContain(
      'if (matchSubjectRef.current?.kind === "scouting") return;',
    );
  });

  test("Scouting chosen while the profile read is in flight keeps seat one empty", async () => {
    // The path that does reach the prefill: no draft, and the uploader's
    // profile resolves AFTER the subject is chosen.
    const h = uploadWizardHarness({ team: true });
    h.current.whoPlayed.choose({ kind: "scouting" });
    h.render();
    await h.flush();
    expect(h.current.whoPlayed.subject).toEqual({ kind: "scouting" });
    expect(h.current.formData.playerName).toBe("");
    expect(h.current.formData.playerStyleSource).toBeUndefined();
  });

  test("a scouting draft whose answer did not survive resumes on the step that asks", async () => {
    // The page found the viewer may no longer scout and seeded nothing.
    const h = uploadWizardHarness({
      team: true,
      props: { draft: draftOf(), initialSubject: null },
    });
    await h.flush();
    expect(h.current.whoPlayed.subject).toBeNull();
    expect(h.current.step).toBe("provider");
  });

  test("a scouting draft whose answer did not survive starts its form over", async () => {
    // The film's two typed players, their schools and their score were
    // answers about film. Kept, the next subject picked would be saved with
    // that score as their own match.
    const draft = draftOf({
      formData: form({
        playerTeamProgram: program("prog-x", "Xavier"),
        opponentTeamSchool: "Riverside Academy",
        playerScores: [6, 6, null],
        opponentScores: [3, 4, null],
        numberOfSets: 2,
      }),
    });
    const h = uploadWizardHarness({
      team: true,
      props: { draft, initialSubject: null },
    });
    await h.flush();
    const cleared = h.current.formData;
    expect(cleared.playerName).not.toBe("Avery Stone");
    expect(cleared.opponentName).toBe("");
    expect(cleared.playerTeamProgram).toBeUndefined();
    expect(cleared.opponentTeamSchool).toBeUndefined();
    expect(cleared.playerScores).toEqual(DEFAULT_FORM_DATA.playerScores);
    expect(cleared.opponentScores).toEqual(DEFAULT_FORM_DATA.opponentScores);

    // And the next subject picked gets none of it.
    h.current.whoPlayed.choose({
      kind: "roster",
      playerId: "athlete",
      name: "Player athlete",
    });
    h.render();
    expect(h.current.whoPlayed.subject?.kind).toBe("roster");
    expect(h.current.formData.playerName).toBe("Player athlete");
    expect(h.current.formData.opponentName).toBe("");
    expect(h.current.formData.playerScores).toEqual(
      DEFAULT_FORM_DATA.playerScores,
    );

    // The same draft, its scouting answer still good: every answer stands.
    const kept = uploadWizardHarness({
      team: true,
      props: { draft, initialSubject: { kind: "scouting" } },
    });
    await kept.flush();
    expect(kept.current.formData.playerName).toBe("Avery Stone");
    expect(kept.current.formData.opponentName).toBe("Blake Rivers");
    expect(kept.current.formData.playerScores).toEqual([6, 6, null]);
    expect(kept.current.formData.opponentScores).toEqual([3, 4, null]);
    expect(kept.current.formData.playerTeamProgram?.id).toBe("prog-x");
  });

  test("a ?player= link over a scouting draft is another player: the typed seats go", async () => {
    const h = uploadWizardHarness({
      team: true,
      props: {
        draft: draftOf(),
        initialSubject: {
          kind: "roster",
          playerId: "athlete",
          name: "Player athlete",
        },
      },
    });
    await h.flush();
    expect(h.current.whoPlayed.subject?.kind).toBe("roster");
    expect(h.current.step).toBe("provider");
    expect(h.current.formData.playerName).toBe("Player athlete");
    expect(h.current.formData.opponentName).toBe("");
    expect(h.current.formData.playerTeamProgram).toBeUndefined();
  });

  test("both upload pages hand the workspace to the draft's subject lookup", () => {
    const server = source("src/lib/data/roster-subject-server.ts");
    expect(server).toContain("draftScoutingSubject(draft, workspace)");
    const personal = source("src/app/dashboard/matches/new/page.tsx");
    expect(personal).toMatch(
      /rosterSubjectFor\(\s*workspace\.active\.id,[\s\S]*?workspace\.active,\s*\)/,
    );
    const team = source("src/app/dashboard/team/upload/page.tsx");
    expect(team).toMatch(
      /rosterSubjectFor\(\s*active\.id,\s*\{ draft: loadedDraft \},\s*active,\s*\)/,
    );
  });
});

// ─── Switching into or out of Scouting ─────────────────────────────────────

/** Seat two and the score, as a person types them. */
function typeMatchup(h: ReturnType<typeof uploadWizardHarness>) {
  const answers: Partial<FormData> = {
    opponentName: "Blake Rivers",
    opponentSource: "teammate",
    opponentPlayerId: "row-1",
    opponentHand: "left",
    opponentBackhand: "one-handed",
    opponentStyleSource: "history",
    opponentTeamProgram: program("prog-y", "Yale"),
    opponentTeamSchool: "Riverside Academy",
    opponentTeamSource: "picked",
    result: "Retired",
    retiredSide: "opponent",
    stopReason: "retired",
    matchTiebreakConfirmed: true,
    eventName: "Fall Regionals",
    courtType: "Clay Court",
  };
  for (const [field, value] of Object.entries(answers))
    h.current.handleInputChange(field as keyof FormData, value as string);
  h.current.handleScoreChange("player", 0, "7");
  h.current.handleScoreChange("opponent", 0, "6");
  h.current.handleTiebreakChange("opponent", 0, "5");
  h.render();
}

const MATCHUP = [
  "opponentName",
  "opponentSource",
  "opponentPlayerId",
  "opponentHand",
  "opponentBackhand",
  "opponentStyleSource",
  "opponentTeamProgram",
  "opponentTeamSchool",
  "opponentTeamSource",
  "playerScores",
  "opponentScores",
  "playerTiebreaks",
  "opponentTiebreaks",
  "numberOfSets",
  "result",
  "retiredSide",
  "stopReason",
  "matchTiebreakConfirmed",
] as const satisfies readonly (keyof FormData)[];

const roster = (playerId: string) =>
  ({ kind: "roster", playerId, name: `Player ${playerId}` }) as const;

test.describe("switching into or out of Scouting drops the other match", () => {
  test("typed: seat two and the score go both ways, the match's own facts stay", async () => {
    const h = uploadWizardHarness({
      team: true,
      props: { initialProvider: "splitstep" },
    });
    await h.flush();
    h.current.whoPlayed.choose(roster("athlete"));
    h.render();
    for (const next of [{ kind: "scouting" } as const, roster("athlete")]) {
      typeMatchup(h);
      expect(h.current.formData.opponentName).toBe("Blake Rivers");
      h.current.whoPlayed.choose(next);
      h.render();
      for (const field of MATCHUP)
        expect(h.current.formData[field], `${next.kind} ${field}`).toEqual(
          DEFAULT_FORM_DATA[field],
        );
      expect(h.current.formData.eventName).toBe("Fall Regionals");
      expect(h.current.formData.courtType).toBe("Clay Court");
    }
  });

  test("between two roster players, and Scouting again, nothing moves", async () => {
    const h = uploadWizardHarness({
      team: true,
      props: { initialProvider: "splitstep" },
    });
    await h.flush();
    for (const [from, to] of [
      [roster("first"), roster("second")],
      [{ kind: "scouting" } as const, { kind: "scouting" } as const],
    ]) {
      h.current.whoPlayed.choose(from);
      h.render();
      typeMatchup(h);
      const before = h.current.formData;
      h.current.whoPlayed.choose(to);
      h.render();
      for (const field of MATCHUP)
        expect(h.current.formData[field], field).toEqual(before[field]);
    }
  });

  test("an export's players and score are the file's, and stay", async () => {
    const h = uploadWizardHarness({ team: true });
    await h.flush();
    h.current.whoPlayed.choose(roster("athlete"));
    h.render();
    h.current.handleProviderContinue();
    h.render();
    const file = await h.pick("match.csv");
    file.resolve(parsedNames("Avery Stone", "Blake Rivers"));
    await h.flush();
    h.current.whoPlayed.choose({ kind: "scouting" });
    h.render();
    expect(h.current.formData).toMatchObject({
      playerName: "Avery Stone",
      opponentName: "Blake Rivers",
      playerScores: [6],
      opponentScores: [4],
    });
  });

  test("a line's Detach does not bring the other match's opponent back", async () => {
    const h = uploadWizardHarness({
      team: true,
      props: { initialProvider: "splitstep" },
    });
    await h.flush();
    h.current.whoPlayed.choose(roster("athlete"));
    h.render();
    typeMatchup(h);
    h.current.attachLine({
      entryId: "entry-1",
      matchId: null,
      eventId: "event-1",
      eventName: "Stanford",
      eventKind: "dual",
      slot: "S1",
      playerName: "Player athlete",
      opponentName: "Line Opponent",
      opponentProgramKey: "stanford-m",
      opponentSchool: "Stanford",
      date: "2026-11-20",
      site: "home",
      surface: "hard",
      bestOf: 3,
      adScoring: false,
    });
    h.render();
    h.current.whoPlayed.choose({ kind: "scouting" });
    h.render();
    expect(h.current.formData.opponentName).toBe("");
    h.current.detachLine();
    h.render();
    expect(h.current.formData.opponentName).toBe("");
    expect(h.current.formData.opponentSchool).toBeUndefined();
  });

  test("a ?subject=scouting link over a stored form opens with neither seat nor score", async () => {
    const storedFormData: Partial<FormData> = {
      playerName: "Player athlete",
      opponentName: "Blake Rivers",
      opponentPlayerId: "row-1",
      opponentTeamSchool: "Riverside Academy",
      opponentHand: "left",
      playerScores: [6, 6, null],
      opponentScores: [3, 4, null],
      result: "Unfinished",
      eventName: "Fall Regionals",
    };
    const seeded = uploadWizardHarness({
      team: true,
      storedFormData,
      props: { initialSubject: { kind: "scouting" } },
    });
    await seeded.flush();
    expect(seeded.current.formData.playerName).toBe("");
    for (const field of MATCHUP)
      expect(seeded.current.formData[field], field).toEqual(
        DEFAULT_FORM_DATA[field],
      );
    expect(seeded.current.formData.eventName).toBe("Fall Regionals");

    // Any other visit resumes the stored form as before.
    const plain = uploadWizardHarness({ team: true, storedFormData });
    await plain.flush();
    expect(plain.current.formData.opponentName).toBe("Blake Rivers");
    expect(plain.current.formData.playerScores).toEqual([6, 6, null]);
  });
});

// ─── The stored form, and whose it was ─────────────────────────────────────

const WIZARD_PROPS = { initialProvider: "splitstep" } as const;

/** A scouting form typed in full: both seats, both schools, styles, score. */
function typeScouting(h: ReturnType<typeof uploadWizardHarness>) {
  h.current.whoPlayed.choose({ kind: "scouting" });
  h.render();
  const answers: Partial<FormData> = {
    playerName: "Avery Stone",
    playerTeamSchool: "Riverside Academy",
    playerTeamSource: "typed",
    playerHand: "left",
    playerBackhand: "one-handed",
    playerStyleSource: "history",
  };
  for (const [field, value] of Object.entries(answers))
    h.current.handleInputChange(field as keyof FormData, value as string);
  typeMatchup(h);
}

/** Nothing of {@link typeScouting}'s two players or their score is left. */
function expectNoScouting(
  form: FormData,
  seatOne = { playerName: "", playerHand: undefined as unknown },
) {
  for (const field of MATCHUP)
    expect(form[field], field).toEqual(DEFAULT_FORM_DATA[field]);
  expect(form.playerName).toBe(seatOne.playerName);
  expect(form.playerHand).toBe(seatOne.playerHand);
  expect(form.playerBackhand).toBeUndefined();
  expect(form.playerTeamSchool).toBeUndefined();
  expect(form.playerTeamProgram).toBeUndefined();
  expect(form.playerTeamSource).toBeUndefined();
  // The match's own facts are nobody's.
  expect(form.eventName).toBe("Fall Regionals");
}

test.describe("a stored scouting form never restores as a played match", () => {
  async function storedScouting() {
    const storage = new Map<string, string>();
    const h = uploadWizardHarness({
      team: true,
      storage,
      props: WIZARD_PROPS,
    });
    await h.flush();
    typeScouting(h);
    h.runTimers();
    return { h, storage };
  }

  test("a reload with nobody chosen drops it, and a roster pick stays clean", async () => {
    const { storage } = await storedScouting();
    const next = uploadWizardHarness({
      team: true,
      storage,
      props: WIZARD_PROPS,
    });
    // Before the uploader's own prefill lands.
    expectNoScouting(next.current.formData);
    await next.flush();
    next.current.whoPlayed.choose(roster("athlete"));
    next.render();
    expectNoScouting(next.current.formData, {
      playerName: "Player athlete",
      playerHand: undefined,
    });
    // And the next autosave says so.
    next.runTimers();
    expect(storage.has("uploadFormDataSubject")).toBe(false);
  });

  test("a ?player= link drops it and keeps the link's player", async () => {
    const { storage } = await storedScouting();
    const next = uploadWizardHarness({
      team: true,
      storage,
      props: { ...WIZARD_PROPS, initialSubject: roster("athlete") },
    });
    await next.flush();
    expectNoScouting(next.current.formData, {
      playerName: "Player athlete",
      playerHand: undefined,
    });
  });

  test("Save draft, then a fresh upload: team, another team, personal", async () => {
    for (const fresh of [
      { team: true },
      { team: true, workspace: { id: "team-b", name: "Team B" } },
      { team: false },
    ]) {
      const { h, storage } = await storedScouting();
      storage.clear();
      // The footer's real handler, over the real storage helpers.
      const saveDraft = draftSaver(h, storage);
      await saveDraft();
      expect(storage.get("uploadFormDataSubject")).toBe("scouting");
      expect(storage.get("uploadDraftKept")).toBe("1");
      const next = uploadWizardHarness({
        ...fresh,
        storage,
        props: WIZARD_PROPS,
      });
      await next.flush();
      // Seat one is empty for the uploader's own prefill to fill.
      expectNoScouting(next.current.formData, {
        playerName: "Riley Player",
        playerHand: undefined,
      });
    }
  });

  test("a reload on ?subject=scouting restores both seats and the score", async () => {
    const { storage } = await storedScouting();
    const props = {
      ...WIZARD_PROPS,
      initialSubject: { kind: "scouting" as const },
    };
    const next = uploadWizardHarness({ team: true, storage, props });
    await next.flush();
    expect(next.current.formData).toMatchObject({
      playerName: "Avery Stone",
      playerTeamSchool: "Riverside Academy",
      playerHand: "left",
      opponentName: "Blake Rivers",
      result: "Retired",
    });
    expect(next.current.formData.playerScores[0]).toBe(7);

    // Another team's Scouting link is not the team that typed them.
    const other = uploadWizardHarness({
      team: true,
      workspace: { id: "team-b", name: "Team B" },
      storage,
      props,
    });
    await other.flush();
    expectNoScouting(other.current.formData);
  });

  test("a scouting draft still resumes over its own stored copy", async () => {
    const { storage } = await storedScouting();
    const next = uploadWizardHarness({
      team: true,
      storage,
      props: {
        initialSubject: { kind: "scouting" },
        draft: {
          id: "draft-1",
          provider: "splitstep",
          formData: form(),
          subject: { kind: "scouting" },
        } as unknown as MatchDraft,
      },
    });
    await next.flush();
    expect(next.current.formData.playerName).toBe("Avery Stone");
    expect(next.current.formData.opponentName).toBe("Blake Rivers");
    expect(next.current.formData.playerScores).toEqual([6, 6]);
  });

  test("a played form is untouched by the rule", async () => {
    const storage = new Map<string, string>();
    const h = uploadWizardHarness({ team: true, storage, props: WIZARD_PROPS });
    await h.flush();
    h.current.whoPlayed.choose(roster("athlete"));
    h.render();
    typeMatchup(h);
    h.runTimers();
    expect(storage.has("uploadFormDataSubject")).toBe(false);
    const next = uploadWizardHarness({
      team: true,
      storage,
      props: WIZARD_PROPS,
    });
    await next.flush();
    expect(next.current.formData.opponentName).toBe("Blake Rivers");
    expect(next.current.formData.playerScores[0]).toBe(7);
  });

  test("the shell's clear drops the tag with the form", () => {
    const utils = source(`${WIZARD}/utils.ts`);
    const body = utils.slice(
      utils.indexOf("export function clearStorageData"),
      utils.indexOf("Seconds as hours"),
    );
    expect(body).toContain("removeItem(STORAGE_KEYS.FORM_DATA_SUBJECT)");
  });
});

/** The real `useDraftSaving` handler over one harness and its storage. */
function draftSaver(
  h: ReturnType<typeof uploadWizardHarness>,
  storage: Map<string, string>,
): () => Promise<void> {
  const localStorage = {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => void storage.set(k, v),
    removeItem: (k: string) => void storage.delete(k),
  };
  // Stubbed React, so this is a plain call and not a hook.
  const { useDraftSaving: draftSaving } = createLoader({
    globals: { localStorage, window: {} },
    stubs: {
      react: {
        useCallback: (run: unknown) => run,
        useEffect() {},
        useState: (init: unknown) => [
          typeof init === "function" ? init() : init,
          () => {},
        ],
      },
      "next/navigation": { useRouter: () => ({ push() {} }) },
      "@/components/dashboard/header-status": { usePublishHeaderStatus() {} },
    },
  }).load(`${WIZARD}/useDraftSaving.ts`) as {
    useDraftSaving: (wizard: unknown, exitHref: string) => () => Promise<void>;
  };
  return draftSaving(h.current, "/dashboard/matches");
}

test.describe("switching workspace in place drops scouting", () => {
  for (const to of [
    { id: "team-b", kind: "team", name: "Team B" },
    { id: "user", kind: "personal", name: "Personal", role: "owner" },
  ] as const)
    for (const autosaved of [true, false])
      test(`team to ${to.kind}, ${autosaved ? "autosaved" : "before the autosave"}`, async () => {
        const storage = new Map<string, string>();
        const h = uploadWizardHarness({
          team: true,
          storage,
          props: WIZARD_PROPS,
        });
        await h.flush();
        typeScouting(h);
        h.current.handleTrimChange(30, 4000);
        h.current.handleInputChange("initialTopPlayerIsPlayer1", true);
        h.current.handleInputChange("fixedCamera", true);
        h.render();
        if (autosaved) h.runTimers();
        h.workspace.active = { ...h.workspace.active, ...to } as Workspace;
        h.render();
        expect(h.current.whoPlayed.subject).toBeNull();
        expectNoScouting(h.current.formData);
        // The court end was about a scouted player; the rest of the video
        // check is about the recording.
        expect(h.current.formData.initialTopPlayerIsPlayer1).toBeUndefined();
        expect(h.current.formData.fixedCamera).toBe(true);
        expect(h.current.formData.videoStartSeconds).toBe(30);
        await h.flush();
        // Seat one is nobody's until the uploader's own prefill.
        expect(h.current.formData.playerName).toBe("Riley Player");
        if (to.kind === "team") {
          h.current.whoPlayed.choose(roster("athlete"));
          h.render();
          expectNoScouting(h.current.formData, {
            playerName: "Player athlete",
            playerHand: undefined,
          });
        }
      });

  test("a roster player's typed opponent is left as it was", async () => {
    const h = uploadWizardHarness({
      team: true,
      storage: new Map(),
      props: WIZARD_PROPS,
    });
    await h.flush();
    h.current.whoPlayed.choose(roster("athlete"));
    h.render();
    typeMatchup(h);
    h.workspace.active = { ...h.workspace.active, id: "team-b" };
    h.render();
    expect(h.current.formData.opponentName).toBe("Blake Rivers");
  });
});

// ─── An export over a court-end answer ─────────────────────────────────────

test.describe("an export that moves a scouted player takes the court-end answer", () => {
  /** Both seats typed, then the court end answered about those two names. */
  async function answered() {
    const h = uploadWizardHarness({
      team: true,
      props: { initialSubject: { kind: "scouting" } },
    });
    await h.flush();
    h.current.handleInputChange("playerName", "Avery Stone");
    h.current.handleInputChange("opponentName", "Blake Rivers");
    h.render();
    h.current.handleInputChange("initialTopPlayerIsPlayer1", true);
    h.render();
    return h;
  }

  for (const [label, one, two, kept] of [
    ["swaps the seats", "Blake Rivers", "Avery Stone", false],
    ["renames seat one", "Casey Vale", "Blake Rivers", false],
    ["renames seat two", "Avery Stone", "Casey Vale", false],
    ["names the same two", "avery  stone", "Blake Rivers", true],
  ] as const) {
    test(`a file that ${label}`, async () => {
      const h = await answered();
      (await h.pick("match.csv")).resolve(parsedNames(one, two));
      await h.flush();
      expect(h.current.formData.playerName).toBe(one);
      expect(h.current.formData.initialTopPlayerIsPlayer1).toBe(
        kept ? true : undefined,
      );
      // Answered again, it belongs to the names in front of it.
      h.current.handleInputChange("initialTopPlayerIsPlayer1", false);
      h.render();
      expect(h.current.formData.initialTopPlayerIsPlayer1).toBe(false);
      h.current.handleInputChange("playerName", "Somebody Else");
      h.render();
      expect(h.current.formData.initialTopPlayerIsPlayer1).toBeUndefined();
    });
  }

  test("Scouting chosen again over an export whose seats were swapped by hand", async () => {
    const h = await answered();
    (await h.pick("match.csv")).resolve(
      parsedNames("Avery Stone", "Blake Rivers"),
    );
    await h.flush();
    h.current.whoPlayed.choose({ kind: "scouting" });
    h.render();
    expect(h.current.formData.initialTopPlayerIsPlayer1).toBe(true);

    h.current.handleInputChange("playerName", "Blake Rivers");
    h.current.handleInputChange("opponentName", "Avery Stone");
    h.render();
    h.current.handleInputChange("initialTopPlayerIsPlayer1", true);
    h.render();
    h.current.whoPlayed.choose({ kind: "scouting" });
    h.render();
    expect(h.current.formData.playerName).toBe("Avery Stone");
    expect(h.current.formData.initialTopPlayerIsPlayer1).toBeUndefined();
  });
});
