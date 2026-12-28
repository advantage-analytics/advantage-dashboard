import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { expect, test } from "@playwright/test";

import {
  draftBelongsToWorkspace,
  draftWorkspaceRefusal,
} from "@/components/dashboard/matches/new-match-wizard/subject-eligibility";
import type {
  EventPreset,
  LineOffer,
  MatchDraft,
} from "@/components/dashboard/matches/new-match-wizard/types";
import { presetFor } from "@/lib/schedule/line-choices";
import type { EventEntry, ProgramEvent } from "@/lib/schedule/types";
import { draftTargetMatchId, foldDrafts } from "@/lib/wizard/draft-target";
import { createLoader } from "./fixtures/vm-modules";
import {
  parsedNames,
  uploadWizardHarness,
} from "./fixtures/upload-wizard-hook";

/**
 * The two draft defects T19 documented and deliberately left standing:
 *
 *   1. A refused `saveMatchDraft` navigated away anyway, so a person who
 *      clicked Save draft and landed on the Matches table had been told their
 *      work was safe when no row existed.
 *   2. `loadMatchDraft` never read `program_id`, so a draft saved under one
 *      workspace resumed into whichever one happened to be active, carrying
 *      its attached line and answers into a program they never belonged to.
 *
 * Keyless: the rule half runs the real pure functions, the hook half runs the
 * real hook through `uploadWizardHarness` (a VM, no DOM, no network), and the
 * wiring half reads source. Nothing here touches a database or a browser
 * session.
 */

const WIZARD = "src/components/dashboard/matches/new-match-wizard";

function source(path: string): string {
  return readFileSync(resolve(path), "utf8");
}

// ─── Bug 1: a failed save must not read as a successful one ────────────────

test("a Doubles answer writes no draft row, so Resume cannot skip its refusal", async () => {
  const h = uploadWizardHarness({ draftSave: "saved" });
  await h.flush();
  h.current.handleDisciplineSelect("doubles");
  h.render();
  expect(h.current.discipline).toBe("doubles");
  expect(await h.current.saveDraft()).toBe(false);
  expect(h.draftSaves).toHaveLength(0);
  // Back to Singles, and the draft saves as before.
  h.current.handleDisciplineSelect("singles");
  h.render();
  expect(await h.current.saveDraft()).toBe(true);
  expect(h.draftSaves).toHaveLength(1);
});

test("the footer's Save draft sleeps while Format says Doubles", () => {
  const footer = source(`${WIZARD}/UploadWizardFooter.tsx`);
  expect(footer).toContain("disabled={draftSaving || doubles}");
});

test.describe("save draft failure", () => {
  test("a refused write answers false and says why", async () => {
    const h = uploadWizardHarness({ draftSave: "refused" });
    await h.flush();

    expect(h.current.draftSaveError).toBeNull();
    const before = { step: h.current.step, formData: h.current.formData };
    const saved = await h.current.saveDraft();
    h.render();

    expect(saved).toBe(false);
    expect(h.draftSaves).toHaveLength(1);
    expect(h.current.draftSaveError).toContain("couldn't save your draft");
    // The answers are the point: a failure that also dropped them would be
    // the worse bug. The step and the form are untouched, and the button is
    // clickable again.
    expect(h.current.step).toBe(before.step);
    expect(h.current.formData).toEqual(before.formData);
    expect(h.current.draftSaving).toBe(false);
  });

  test("a dropped connection says to try again, not to reload", async () => {
    const h = uploadWizardHarness({ draftSave: "dropped" });
    await h.flush();
    expect(await h.current.saveDraft()).toBe(false);
    h.render();

    // A reload would lose the picked file, so the sentence is the refusal's.
    expect(h.current.draftSaveError).toContain("couldn't save your draft");
    expect(h.current.draftSaving).toBe(false);
  });

  test("a retired action keeps the stale-page sentence", async () => {
    const h = uploadWizardHarness({ draftSave: "stale" });
    await h.flush();
    expect(await h.current.saveDraft()).toBe(false);
    h.render();

    expect(h.current.draftSaveError).toBe("Stale page.");
    expect(h.current.draftSaving).toBe(false);
  });

  test("a successful write answers true and clears the failure", async () => {
    const h = uploadWizardHarness({ draftSave: "refused" });
    await h.flush();
    expect(await h.current.saveDraft()).toBe(false);
    h.render();
    expect(h.current.draftSaveError).not.toBeNull();

    // Same wizard, the next attempt succeeds: the notice must not outlive it.
    const ok = uploadWizardHarness({ draftSave: "saved" });
    await ok.flush();
    expect(await ok.current.saveDraft()).toBe(true);
    ok.render();
    expect(ok.current.draftSaveError).toBeNull();
    expect(ok.draftSaves).toHaveLength(1);
  });

  test("the footer leaves only on a save that worked", () => {
    // `handleSaveDraft` lives in `useDraftSaving`, the page's draft hook; the
    // footer button (`UploadWizardFooter.tsx`) only calls what it returns.
    const flow = source(`${WIZARD}/useDraftSaving.ts`);
    const body = flow.slice(
      flow.indexOf("const handleSaveDraft"),
      flow.indexOf("return handleSaveDraft;"),
    );
    expect(body).toContain("const saved = await saveDraft();");
    // The guard, and the guard BEFORE the navigation — the whole defect was
    // one `await` whose answer nothing read.
    expect(body.indexOf("if (!saved) return;")).toBeGreaterThan(-1);
    expect(body.indexOf("if (!saved) return;")).toBeLessThan(
      body.indexOf("router.push(exitHref)"),
    );
    expect(body).not.toContain("await saveDraft();\n    router.push");
  });

  test("the header never claims a draft that was refused", () => {
    const flow = source(`${WIZARD}/useDraftSaving.ts`);
    const status = flow.slice(
      flow.indexOf("usePublishHeaderStatus("),
      flow.indexOf("const handleSaveDraft"),
    );
    expect(status).toContain("draftSaveError");
    expect(status).toContain("Draft not saved");
  });
});

// ─── Bug 2: a draft resumes into its own workspace, or not at all ──────────

const personal = { kind: "personal" as const, id: "user-1" };
const teamA = { kind: "team" as const, id: "program-a" };
const teamB = { kind: "team" as const, id: "program-b" };

test.describe("draft workspace binding", () => {
  test("a draft belongs to the workspace it was saved in, and only that one", () => {
    expect(draftBelongsToWorkspace("program-a", teamA)).toBe(true);
    expect(draftBelongsToWorkspace("program-a", teamB)).toBe(false);
    // A personal draft is `program_id IS NULL` — and the personal workspace's
    // own id is the USER's, never a program's, so the null is the comparison.
    expect(draftBelongsToWorkspace(null, personal)).toBe(true);
    expect(draftBelongsToWorkspace(null, teamA)).toBe(false);
    expect(draftBelongsToWorkspace("program-a", personal)).toBe(false);
  });

  test("the refusal names the workspace when it can, and invents none when it cannot", () => {
    const named = draftWorkspaceRefusal("Westfield Men's");
    expect(named).toContain("Westfield Men's");
    expect(named.toLowerCase()).toContain("switch to");

    // The author may have left the program since saving — `match_drafts` is
    // RLS-scoped to `user_id` alone, so the row still reads back. The sentence
    // must not name a workspace nobody can offer.
    const anonymous = draftWorkspaceRefusal(null);
    expect(anonymous).toContain("another workspace");
    expect(anonymous).not.toContain("null");
    expect(anonymous).not.toContain("undefined");
  });

  test("loadMatchDraft reads program_id off the row, not the payload", () => {
    const actions = source("src/lib/wizard/actions.ts");
    const loader = actions.slice(
      actions.indexOf("export async function loadMatchDraft"),
      actions.indexOf("export interface DraftRow"),
    );
    expect(loader).toContain('"payload, updated_at, program_id"');
    // Spread first, `programId` last: a payload that ever carried the field
    // must not be able to answer this question in the row's place.
    expect(loader.indexOf("...row.payload")).toBeLessThan(
      loader.indexOf("programId: row.program_id"),
    );
  });

  test("the route refuses a foreign draft instead of handing it to the wizard", () => {
    const page = source("src/app/dashboard/matches/new/page.tsx");
    expect(page).toContain("draftBelongsToWorkspace(");
    expect(page).toContain("draftWorkspaceRefusal(");
    // The wizard is handed the CHECKED value, never the loaded one.
    expect(page).toContain("const draft = resumable ? loadedDraft : null;");
    expect(page).toContain("draft={draft}");
    expect(page).not.toContain("draft={loadedDraft}");
    // The workspace has to be resolved for a `?draft=` visit, or the check
    // has nothing to compare against. It is resolved unconditionally now (the
    // onboarding source preference reads the viewer from it), which covers a
    // draft visit; what must not return is a condition that skips one.
    expect(page).toMatch(
      /Promise\.all\(\[\s*draftId \? loadMatchDraft\(draftId\) : null,\s*getWorkspaceContext\(\),/,
    );
  });

  test("the team upload route refuses one too — both resume entries, one rule", () => {
    const page = source("src/app/dashboard/team/upload/page.tsx");
    // Two routes load a draft by id. A check on only one of them is the same
    // bug with a longer URL.
    expect(page).toContain(
      "draftBelongsToWorkspace(loadedDraft.programId, active)",
    );
    expect(page).toContain("draftWorkspaceRefusal(");
    // The refusing branch hands the wizard a sentence and no draft: exactly
    // one of the two `<UploadMatchFlow>` returns carries the loaded draft.
    expect(page.match(/draft=\{loadedDraft\}/g) ?? []).toHaveLength(1);
  });

  test("a refused draft reaches the wizard as nothing at all", () => {
    const flow = source(`${WIZARD}/UploadMatchFlow.tsx`);
    const provider = source(`${WIZARD}/UploadWizardProvider.tsx`);
    const steps = source(`${WIZARD}/UploadWizardSteps.tsx`);
    // The preset is seeded from `draft?.preset` before the hook ever runs, so
    // a half-refused draft would still pin a line bar from the wrong program.
    // `draftRefusal` is a sentence only — it can carry no draft state, at the
    // page's prop, through the provider, to the notice that renders it.
    expect(flow).toContain("draftRefusal?: string | null;");
    expect(provider).toContain("draftRefusal: string | null;");
    expect(steps).toContain("<FlowNotice>{draftRefusal}</FlowNotice>");
  });
});

// ─── T20: a draft knows the match it fills, and folds onto it ──────────────
//
// "Add video" on a scored line opens `/dashboard/team/upload?entry=E&match=M`.
// A draft saved from there is more work on match M — submitting it updates
// that row — but the Matches table listed it beside M as a second row, so one
// court showed twice. These pin the rule, the list's `matchId`, the fold, and
// that no second match is ever minted along the way.

const EVENT: ProgramEvent = {
  id: "event-e",
  programId: "program-1",
  kind: "dual",
  name: "Rival State",
  startsOn: "2026-03-21",
  endsOn: "2026-03-21",
  site: "home",
  surface: "hard",
  host: null,
  format: { bestOf: 3, adScoring: true },
};

const ENTRY: EventEntry = {
  id: "E",
  eventId: EVENT.id,
  position: 0,
  discipline: "singles",
  slot: "S1",
  draw: null,
  seed: null,
  playerUserIds: ["athlete"],
  playerLabels: ["Player athlete"],
  opponentLabels: ["Rival Player"],
  opponentSchool: null,
  opponentProgramId: null,
  forfeit: null,
  matches: [
    {
      id: "M",
      round: null,
      status: "imported",
      score: { player1: [6, 6], player2: [3, 4] },
      opponentLabels: ["Rival Player"],
      hasVideo: false,
    },
  ],
};

/** The preset `team/upload/page.tsx` builds for `?entry=E&match=M`. */
function linePreset(): EventPreset {
  const match = ENTRY.matches.find((m) => m.id === "M") ?? null;
  return presetFor(EVENT, ENTRY, match, new Map());
}

function lineOffer(matchId: string | null): LineOffer {
  return {
    entryId: "E2",
    matchId,
    eventId: EVENT.id,
    eventName: EVENT.name,
    eventKind: "dual",
    slot: "S2",
    playerName: "Player athlete",
    opponentName: "Rival Player",
    opponentProgramKey: null,
    opponentSchool: null,
    date: "2026-03-21",
    site: "home",
    surface: "hard",
    bestOf: 3,
    adScoring: true,
  };
}

function draftOf(overrides: Partial<MatchDraft> = {}): MatchDraft {
  return {
    id: "draft-1",
    step: "file",
    stepCount: 3,
    stepIndex: 1,
    provider: "swing-vision",
    formData: {} as MatchDraft["formData"],
    fileName: "match.csv",
    preset: null,
    attachedLine: null,
    // Saved past step 1, so Format was answered Singles there.
    discipline: "singles",
    updatedAt: "2026-09-20T00:00:00.000Z",
    ...overrides,
  };
}

test.describe("draftTargetMatchId (T20)", () => {
  test("the preset names the match", () => {
    expect(
      draftTargetMatchId({ preset: linePreset(), attachedLine: null }),
    ).toBe("M");
  });

  test("an accepted line offer names it when the preset does not", () => {
    expect(
      draftTargetMatchId({ preset: null, attachedLine: lineOffer("M2") }),
    ).toBe("M2");
    // A preset on an UNSCORED line names no match, so it does not mask one.
    expect(
      draftTargetMatchId({
        preset: { ...linePreset(), matchId: null },
        attachedLine: lineOffer("M2"),
      }),
    ).toBe("M2");
  });

  test("neither names one: the draft will create a match", () => {
    expect(draftTargetMatchId({ preset: null, attachedLine: null })).toBeNull();
    expect(draftTargetMatchId({})).toBeNull();
    expect(
      draftTargetMatchId({
        preset: { ...linePreset(), matchId: null },
        attachedLine: lineOffer(null),
      }),
    ).toBeNull();
  });

  test("the wizard asks it in both places, not its own copy of the rule", () => {
    const hook = source(`${WIZARD}/useUploadMatchWizard.ts`);
    expect(hook).toContain(
      "const existingMatchId = draftTargetMatchId({\n    preset,\n    attachedLine,",
    );
    const create = hook.slice(hook.indexOf("const handleCreateMatch"));
    expect(create).toContain(
      "const existingTarget = draftTargetMatchId({\n          preset,\n          attachedLine,",
    );
    expect(create).toContain(
      "const matchId = existingTarget ?? crypto.randomUUID();",
    );
    expect(hook).not.toContain("(preset ?? attachedLine)?.matchId");
  });
});

/**
 * An in-memory `match_drafts` behind a mocked server client: `upsert` stores
 * the row, `select` projects it — including PostgREST's `alias:col->a->>b`
 * JSON paths, so the list's select string is what is actually exercised.
 * Rows are kept per table, so `processing_jobs` (read by `listMatchDrafts`)
 * is empty unless a test seeds it through `table()`.
 */
function draftsDatabase() {
  const store = new Map<string, Map<string, Record<string, unknown>>>();
  function table(name: string) {
    let held = store.get(name);
    if (!held) store.set(name, (held = new Map()));
    return held;
  }
  const rows = table("match_drafts");
  const tables: string[] = [];
  const selects: string[] = [];

  function project(row: Record<string, unknown>, columns: string) {
    const out: Record<string, unknown> = {};
    for (const raw of columns.split(",").map((c) => c.trim())) {
      const [alias, expr] = raw.includes(":") ? raw.split(":") : [raw, raw];
      const parts = expr.split(/->>?/);
      let value: unknown = row[parts[0]];
      for (const key of parts.slice(1))
        value =
          value && typeof value === "object"
            ? (value as Record<string, unknown>)[key]
            : undefined;
      // `->>` answers text or SQL null, never undefined.
      out[alias] = expr.includes("->>")
        ? value == null
          ? null
          : String(value)
        : (value ?? null);
    }
    return out;
  }

  function builder(name: string) {
    const rows = table(name);
    let columns = "*";
    let upserted: Record<string, unknown> | null = null;
    let deleting = false;
    const filters: ((row: Record<string, unknown>) => boolean)[] = [];
    const result = () => {
      const matched = [...rows.entries()].filter(([, row]) =>
        filters.every((keep) => keep(row)),
      );
      if (deleting) {
        for (const [key] of matched) rows.delete(key);
        return null;
      }
      return matched.map(([, row]) => project(row, columns));
    };
    const chain: Record<string, unknown> = {
      upsert(row: Record<string, unknown>) {
        upserted = { ...row };
        rows.set(String(row.id), upserted);
        return chain;
      },
      select(cols: string) {
        columns = cols;
        selects.push(cols);
        return chain;
      },
      delete() {
        deleting = true;
        return chain;
      },
      eq(col: string, v: unknown) {
        filters.push((row) => row[col] === v);
        return chain;
      },
      is(col: string, v: unknown) {
        filters.push((row) => row[col] === v);
        return chain;
      },
      in(col: string, values: unknown[]) {
        filters.push((row) => values.includes(row[col]));
        return chain;
      },
      order: () => chain,
      maybeSingle: async () => ({
        data: upserted ? project(upserted, columns) : (result()?.[0] ?? null),
        error: null,
      }),
      then: (resolve: (value: unknown) => void) =>
        resolve({ data: result(), error: null }),
    };
    return chain;
  }

  const client = {
    auth: { getUser: async () => ({ data: { user: { id: "user" } } }) },
    from(table: string) {
      tables.push(table);
      return builder(table);
    },
  };
  return { client, rows, table, tables, selects };
}

function loadActions(db: ReturnType<typeof draftsDatabase>) {
  return createLoader({
    stubs: {
      "@/lib/supabase/server": { createClient: async () => db.client },
      "@/lib/workspace/active-workspace-server": {
        getWorkspaceContext: async () => ({
          active: { kind: "team", id: "program-1" },
        }),
      },
      // Only other actions in the module read these.
      "@/lib/workspace/types": {},
      "@/lib/data/schedule-server": {},
      "@/lib/data/opponents-server": {},
      "@/lib/data/person-name": {},
      "@/lib/schedule/entry-state": {},
      "@/lib/schedule/attach-line-state": {},
      "@/lib/data/roster-ids": {},
    },
  }).load("src/lib/wizard/actions.ts") as {
    saveMatchDraft: (
      draft: Omit<MatchDraft, "updatedAt">,
    ) => Promise<{ id: string } | null>;
    listMatchDrafts: (scope: {
      programId: string | null;
    }) => Promise<{ id: string; matchId: string | null }[]>;
  };
}

test.describe("listMatchDrafts carries the draft's match (T20)", () => {
  test("a draft saved from ?entry=E&match=M lists with matchId M", async () => {
    const db = draftsDatabase();
    const actions = loadActions(db);
    const { updatedAt: _omit, ...draft } = draftOf({
      id: "draft-m",
      preset: linePreset(),
    });
    void _omit;
    expect(await actions.saveMatchDraft(draft)).toMatchObject({
      id: "draft-m",
    });
    const { updatedAt: _o2, ...plain } = draftOf({ id: "draft-new" });
    void _o2;
    await actions.saveMatchDraft(plain);

    const listed = await actions.listMatchDrafts({ programId: "program-1" });
    expect(listed.find((d) => d.id === "draft-m")?.matchId).toBe("M");
    expect(listed.find((d) => d.id === "draft-new")?.matchId).toBeNull();
  });

  test("the list reads JSON paths, never the whole payload", async () => {
    const db = draftsDatabase();
    await loadActions(db).listMatchDrafts({ programId: "program-1" });
    const [select] = db.selects;
    expect(select).toContain("payload->preset->>matchId");
    expect(select).toContain("payload->attachedLine->>matchId");
    // The answers the row and rail read back — and nothing else of the form.
    expect(select).toContain("opponent_name:payload->formData->>opponentName");
    expect(select).toContain("match_date:payload->formData->>date");
    expect(select).toContain("court_type:payload->formData->>courtType");
    expect(select).toContain("player_scores:payload->formData->playerScores");
    expect(select).toContain(
      "opponent_scores:payload->formData->opponentScores",
    );
    expect(select.split(",").map((c) => c.trim())).not.toContain("payload");
  });

  test("the row reads back the opponent, day, court and score typed so far", async () => {
    const db = draftsDatabase();
    const actions = loadActions(db);
    const { updatedAt: _omit, ...draft } = draftOf({ id: "draft-fields" });
    void _omit;
    draft.step = "trim";
    draft.formData = {
      ...draft.formData,
      opponentName: " Sam Ortiz ",
      date: "2026-09-18",
      courtType: "hard",
      playerScores: [6, 3, null],
      opponentScores: [4, 6, null],
    };
    await actions.saveMatchDraft(draft);
    const [row] = (await actions.listMatchDrafts({
      programId: "program-1",
    })) as unknown as import("@/lib/wizard/draft-row-fields").DraftFields[];
    expect(row.step).toBe("trim");
    expect(row.opponentName).toBe("Sam Ortiz");
    expect(row.matchDate).toBe("2026-09-18");
    expect(row.courtType).toBe("hard");
    expect(row.score).toEqual([
      { player1: 6, player2: 4 },
      { player1: 3, player2: 6 },
    ]);
  });

  test("an attached line's match lists too", async () => {
    const db = draftsDatabase();
    const actions = loadActions(db);
    const { updatedAt: _omit, ...draft } = draftOf({
      id: "draft-line",
      attachedLine: lineOffer("M2"),
    });
    void _omit;
    await actions.saveMatchDraft(draft);
    const [row] = await actions.listMatchDrafts({ programId: "program-1" });
    expect(row.matchId).toBe("M2");
  });
});

test.describe("foldDrafts (T20)", () => {
  const row = (id: string, matchId: string | null, updatedAt: string) => ({
    id,
    matchId,
    updatedAt,
  });

  test("a listed match's draft folds onto it", () => {
    const d = row("d1", "M", "2026-09-20T00:00:00Z");
    const { standalone, byMatchId } = foldDrafts([d], ["M"]);
    expect(standalone).toEqual([]);
    expect(byMatchId.get("M")).toBe(d);
  });

  test("a draft whose match is not listed stays standalone", () => {
    const d = row("d1", "M-elsewhere", "2026-09-20T00:00:00Z");
    const { standalone, byMatchId } = foldDrafts([d], ["M"]);
    expect(standalone).toEqual([d]);
    expect(byMatchId.size).toBe(0);
  });

  test("a draft with no match stays standalone", () => {
    const d = row("d1", null, "2026-09-20T00:00:00Z");
    const { standalone, byMatchId } = foldDrafts([d], ["M"]);
    expect(standalone).toEqual([d]);
    expect(byMatchId.size).toBe(0);
  });

  test("only the newest folds; an older one for the same match stays standalone", () => {
    const older = row("old", "M", "2026-09-19T00:00:00+00:00");
    const newer = row("new", "M", "2026-09-20T00:00:00Z");
    // Either input order: the fold picks by time, not by position.
    for (const input of [
      [older, newer],
      [newer, older],
    ]) {
      const { standalone, byMatchId } = foldDrafts(input, new Set(["M"]));
      expect(byMatchId.get("M")).toBe(newer);
      expect(standalone).toEqual([older]);
    }
  });
});

test.describe("no duplicate match (T20)", () => {
  test("saveMatchDraft writes to match_drafts and nothing else", async () => {
    const db = draftsDatabase();
    const { updatedAt: _omit, ...draft } = draftOf({ preset: linePreset() });
    void _omit;
    await loadActions(db).saveMatchDraft(draft);
    expect(db.tables).toEqual(["match_drafts"]);
    expect(db.rows.size).toBe(1);
  });

  test("a resumed preset draft updates the draft's match, and inserts none", async () => {
    const preset = linePreset();
    const draft = draftOf({ id: "draft-m", preset });
    // `UploadMatchFlow` seeds its preset from `draft.preset` on resume.
    const h = uploadWizardHarness({ team: true, props: { draft, preset } });
    await h.flush();
    // A preset opens on the file step: the line already answers step 1.
    expect(h.current.step).toBe("file");
    const file = await h.pick("match.csv");
    file.resolve(parsedNames("Player athlete"));
    await h.flush();
    h.current.handleInputChange("playerHand", "right");
    h.current.handleInputChange("playerBackhand", "two-handed");
    h.current.handleInputChange("opponentHand", "left");
    h.current.handleInputChange("opponentBackhand", "one-handed");
    // A line's upload is video; the camera answers the trim step asks for.
    h.current.handleInputChange("fixedCamera", true);
    h.current.handleInputChange("initialTopPlayerIsPlayer1", true);
    h.render();
    h.current.handleFileContinue();
    h.render();
    await h.current.handleCreateMatch();
    h.render();
    // The harness stubs no video submission, so the processing-job step after
    // the match write logs and stops — the match write is what is pinned.

    const methods = h.queryCalls.map((c) => c.method);
    expect(methods).not.toContain("insert");
    const update = methods.indexOf("update");
    expect(update).toBeGreaterThan(-1);
    expect(h.queryCalls[update - 1]).toEqual({
      method: "from",
      args: ["matches"],
    });
    expect(h.queryCalls[update + 1]).toEqual({
      method: "eq",
      args: ["id", "M"],
    });
    // The draft is spent once its match carries the work.
    expect(h.draftDeletes).toContain("draft-m");
    // The field is empty and the line names no program, so this update has
    // no team to write — and writes neither key, leaving whatever the row
    // already holds.
    expect(h.queryCalls[update].args[0]).not.toHaveProperty(
      "opponent_program_id",
    );
    expect(h.queryCalls[update].args[0]).not.toHaveProperty("opponent_school");
  });

  /** The row a line's refill writes, with the "their team" field as given. */
  async function refilled(
    preset: EventPreset,
    team: (h: ReturnType<typeof uploadWizardHarness>) => void,
    opponentProgramId?: string,
  ) {
    const h = uploadWizardHarness({
      team: true,
      props: { draft: draftOf({ id: "draft-m", preset }), preset },
      opponentProgramId,
    });
    await h.flush();
    const file = await h.pick("match.csv");
    file.resolve(parsedNames("Player athlete"));
    await h.flush();
    h.current.handleInputChange("playerHand", "right");
    h.current.handleInputChange("playerBackhand", "two-handed");
    h.current.handleInputChange("opponentHand", "left");
    h.current.handleInputChange("opponentBackhand", "one-handed");
    h.current.handleInputChange("fixedCamera", true);
    h.current.handleInputChange("initialTopPlayerIsPlayer1", true);
    team(h);
    h.render();
    h.current.handleFileContinue();
    h.render();
    await h.current.handleCreateMatch();
    h.render();
    const update = h.queryCalls.find((c) => c.method === "update");
    return {
      row: update?.args[0] as Record<string, unknown>,
      formData: h.current.formData,
    };
  }

  const TEAM = {
    id: "11111111-1111-4111-8111-111111111111",
    schoolName: "Meridian State",
    shortCode: "MSU",
    crestUrl: null,
    conference: "Big Sky",
    division: "D1",
  };
  const LINE_PROGRAM_ID = "22222222-2222-4222-8222-222222222222";
  const dualLine = (): EventPreset => ({
    ...linePreset(),
    eventKind: "dual",
    opponentProgramKey: "rival-state-mens",
    opponentSchool: "Rival State",
  });

  test("an empty field with no line program leaves both keys out of the update", async () => {
    const { row } = await refilled(linePreset(), () => {});
    expect(row).toBeTruthy();
    expect(row).not.toHaveProperty("opponent_program_id");
    expect(row).not.toHaveProperty("opponent_school");
    // A dual line whose key resolves to no program is the same case.
    const unresolved = await refilled(dualLine(), () => {});
    expect(unresolved.row).not.toHaveProperty("opponent_program_id");
    expect(unresolved.row).not.toHaveProperty("opponent_school");
  });

  test("the update branch writes a picked team, and a typed one, as an insert would", async () => {
    const picked = await refilled(linePreset(), (h) => {
      h.current.handleInputChange("opponentTeamProgram", TEAM);
      h.current.handleInputChange("opponentTeamSource", "picked");
    });
    expect(picked.row).toMatchObject({
      opponent_program_id: TEAM.id,
      opponent_school: null,
    });

    const typed = await refilled(linePreset(), (h) => {
      h.current.handleInputChange("opponentTeamSchool", "Valley Club");
      h.current.handleInputChange("opponentTeamSource", "typed");
    });
    expect(typed.row).toMatchObject({
      opponent_program_id: null,
      opponent_school: "Valley Club",
    });
  });

  test("an empty field on a dual line saves the line's program, resolved from its key", async () => {
    const { row, formData } = await refilled(
      dualLine(),
      () => {},
      LINE_PROGRAM_ID,
    );
    expect(row).toMatchObject({
      opponent_program_id: LINE_PROGRAM_ID,
      opponent_school: null,
    });
    // The fallback is the save's: the field's keys stay empty and the line's
    // own pair is as the preset seeded it.
    expect(formData.opponentTeamProgram).toBeUndefined();
    expect(formData.opponentTeamSchool).toBeUndefined();
    expect(formData.opponentTeamSource).toBeUndefined();
    expect(formData.opponentProgramKey).toBe("rival-state-mens");
    expect(formData.opponentSchool).toBe("Rival State");
  });

  test("an answered field outranks the dual line's program", async () => {
    const { row } = await refilled(
      dualLine(),
      (h) => {
        h.current.handleInputChange("opponentTeamSchool", "Valley Club");
        h.current.handleInputChange("opponentTeamSource", "typed");
      },
      LINE_PROGRAM_ID,
    );
    expect(row).toMatchObject({
      opponent_program_id: null,
      opponent_school: "Valley Club",
    });
  });

  test("a tournament line's key is never resolved into a team", async () => {
    const { row } = await refilled(
      { ...dualLine(), eventKind: "tournament" },
      () => {},
      LINE_PROGRAM_ID,
    );
    expect(row).not.toHaveProperty("opponent_program_id");
    expect(row).not.toHaveProperty("opponent_school");
  });
});

// ─── A re-rendered page must not put the draft back over live answers ──────

/**
 * `draft` reaches the hook straight from the Server Component, so any server
 * re-render of `/dashboard/matches/new` (a `router.refresh()`, a revalidation)
 * hands over a NEW object describing the SAME draft. The seed effect used to
 * depend on that object's identity: it re-ran, replaced the live form with the
 * draft's saved answers and sent the step back to the file.
 *
 * The answer that matters most is `initialTopPlayerIsPlayer1`
 * (`docs/ui-revamp-guardrails.md` §4): reverted to the draft's value it
 * attributes every statistic to the wrong player with nothing looking broken.
 * The drafts below carry the video check the way a row saved before
 * `VIDEO_CHECK_FIELDS` does.
 */
function courtVideo() {
  return new File(["video-bytes"], "court-one.mp4", {
    type: "video/mp4",
    lastModified: 1_700_000_000_000,
  });
}

test.describe("a structurally equal draft does not re-seed", () => {
  test("a draft with no Format answer (older row, or a connector draft not told) resumes on step 1", async () => {
    const draft = draftOf({ provider: "splitstep", discipline: undefined });
    const h = uploadWizardHarness({
      props: { draft, initialProvider: "splitstep" },
    });
    await h.flush();
    expect(h.current.step).toBe("provider");
    expect(h.current.discipline).toBe("singles");
  });

  test("Save draft records Format only once step 1 was continued past", async () => {
    const h = uploadWizardHarness({ draftSave: "saved" });
    await h.flush();
    expect(h.current.step).toBe("provider");
    await h.current.saveDraft();
    const onStepOne = h.draftSaves.at(-1) as { discipline?: string };
    expect(onStepOne.discipline).toBeUndefined();
  });

  test("a personal draft keeps the live answers and the step", async () => {
    const draft = draftOf({
      provider: "splitstep",
      formData: {
        opponentName: "Saved Opponent",
        fixedCamera: true,
        initialTopPlayerIsPlayer1: false,
        videoStartSeconds: 0,
        videoEndSeconds: 1800,
      } as MatchDraft["formData"],
    });
    const h = uploadWizardHarness({
      props: { draft, initialProvider: "splitstep" },
    });
    await h.flush();
    expect(h.current.step).toBe("file");
    // The first seed does carry the draft's answers in.
    expect(h.current.formData.opponentName).toBe("Saved Opponent");

    await h.current.onVideoPick(courtVideo());
    await h.flush();
    h.current.handleTrimChange(120, 3600);
    h.render();
    h.current.handleInputChange("fixedCamera", true);
    h.current.handleInputChange("initialTopPlayerIsPlayer1", true);
    h.current.handleInputChange("opponentName", "Typed Opponent");
    h.current.handleFileContinue();
    h.render();
    const before = { step: h.current.step, formData: h.current.formData };
    expect(before.step).toBe("trim");
    expect(before.formData.initialTopPlayerIsPlayer1).toBe(true);

    // The server re-rendered the page: same draft, new object.
    h.props.draft = structuredClone(draft);
    h.render();
    await h.flush();

    expect(h.current.formData.initialTopPlayerIsPlayer1).toBe(true);
    expect(h.current.formData.videoStartSeconds).toBe(120);
    expect(h.current.formData.videoEndSeconds).toBe(3600);
    expect(h.current.formData.opponentName).toBe("Typed Opponent");
    expect(h.current.formData).toEqual(before.formData);
    expect(h.current.step).toBe(before.step);
  });

  test("a preset draft keeps the live answers and the step", async () => {
    const preset = linePreset();
    const draft = draftOf({
      id: "draft-m",
      provider: "splitstep",
      preset,
      formData: {
        fixedCamera: true,
        initialTopPlayerIsPlayer1: false,
        playerHand: "left",
      } as MatchDraft["formData"],
    });
    const h = uploadWizardHarness({
      team: true,
      props: { draft, preset, initialProvider: "splitstep" },
    });
    await h.flush();
    // The first seed does carry the draft's answers in.
    expect(h.current.formData.playerHand).toBe("left");

    await h.current.onVideoPick(courtVideo());
    await h.flush();
    h.current.handleTrimChange(120, 3600);
    h.render();
    h.current.handleInputChange("fixedCamera", true);
    h.current.handleInputChange("initialTopPlayerIsPlayer1", true);
    h.current.handleInputChange("playerHand", "right");
    h.current.handleFileContinue();
    h.render();
    const before = { step: h.current.step, formData: h.current.formData };
    expect(before.step).toBe("trim");
    expect(before.formData.initialTopPlayerIsPlayer1).toBe(true);

    h.props.draft = structuredClone(draft);
    h.render();
    await h.flush();

    expect(h.current.formData.initialTopPlayerIsPlayer1).toBe(true);
    expect(h.current.formData.playerHand).toBe("right");
    expect(h.current.formData).toEqual(before.formData);
    expect(h.current.step).toBe(before.step);
  });
});

// ─── The video check is never persisted ────────────────────────────────────

/**
 * The trim window and both camera answers describe one picked file, which
 * survives neither localStorage nor a draft row — the next pick resets the
 * window and clears the answers. Storing them only made the overwrite above
 * possible, so they are stripped on write, and on read for older copies.
 */
test.describe("the video check is never persisted", () => {
  const VIDEO_CHECK = {
    videoStartSeconds: 120,
    videoEndSeconds: 3600,
    fixedCamera: true,
    initialTopPlayerIsPlayer1: false,
  };

  test("a resumed draft that still carries it opens unanswered", async () => {
    for (const team of [false, true]) {
      const preset = team ? linePreset() : null;
      const h = uploadWizardHarness({
        team,
        props: {
          initialProvider: "splitstep",
          ...(preset ? { preset } : {}),
          draft: draftOf({
            provider: "splitstep",
            preset,
            formData: {
              ...VIDEO_CHECK,
              playerHand: "left",
            } as MatchDraft["formData"],
          }),
        },
      });
      await h.flush();
      expect(h.current.formData.playerHand).toBe("left");
      // Unanswered, never a boolean (guardrails §3.1).
      expect(h.current.formData.initialTopPlayerIsPlayer1).toBeUndefined();
      expect(h.current.formData.fixedCamera).toBeUndefined();
      expect(h.current.formData.videoStartSeconds).toBeUndefined();
      expect(h.current.formData.videoEndSeconds).toBeUndefined();
    }
  });

  test("Save draft writes the row without it", async () => {
    const h = uploadWizardHarness({ props: { initialProvider: "splitstep" } });
    await h.flush();
    await h.current.onVideoPick(courtVideo());
    await h.flush();
    h.current.handleTrimChange(120, 3600);
    h.render();
    h.current.handleInputChange("fixedCamera", true);
    h.current.handleInputChange("initialTopPlayerIsPlayer1", true);
    h.current.handleInputChange("opponentName", "Typed Opponent");
    h.render();

    expect(await h.current.saveDraft()).toBe(true);
    const [saved] = h.draftSaves as unknown as { formData: object }[];
    expect(saved.formData).toMatchObject({ opponentName: "Typed Opponent" });
    for (const field of Object.keys(VIDEO_CHECK))
      expect(saved.formData).not.toHaveProperty(field);
    // The live form is untouched: only the copy is stripped.
    expect(h.current.formData.initialTopPlayerIsPlayer1).toBe(true);
    expect(h.current.formData.videoStartSeconds).toBe(120);
  });

  test("the autosave neither writes it nor reads an older copy's", () => {
    const store = new Map<string, string>();
    const { loadFormDataFromStorage, saveFormDataToStorage, STORAGE_KEYS } =
      createLoader({
        globals: {
          localStorage: {
            getItem: (k: string) => store.get(k) ?? null,
            setItem: (k: string, v: string) => void store.set(k, v),
            removeItem: (k: string) => void store.delete(k),
          },
        },
      }).load(`${WIZARD}/utils.ts`) as {
        loadFormDataFromStorage: (key: string) => object | null;
        saveFormDataToStorage: (form: unknown, key: string) => void;
        STORAGE_KEYS: { FORM_DATA: string };
      };
    const form = { ...VIDEO_CHECK, opponentName: "Typed Opponent" };

    saveFormDataToStorage(form, "personal:user");
    const written = JSON.parse(store.get(STORAGE_KEYS.FORM_DATA)!);
    expect(written).toEqual({ opponentName: "Typed Opponent" });

    // A copy written before the rule, in its own workspace and in another.
    store.set(STORAGE_KEYS.FORM_DATA, JSON.stringify(form));
    for (const key of ["personal:user", "team:elsewhere"]) {
      const loaded = loadFormDataFromStorage(key);
      expect(loaded).toMatchObject({ opponentName: "Typed Opponent" });
      for (const field of Object.keys(VIDEO_CHECK))
        expect(loaded).not.toHaveProperty(field);
    }
  });

  test("the hook keeps the live video check when it re-seeds from storage", () => {
    const hook = source(`${WIZARD}/useUploadMatchWizard.ts`);
    expect(hook).toMatch(/\.\.\.storedFormData,\s*\.\.\.videoCheckOf\(prev\),/);
  });
});

test("an untrimmed window says to cut the warm-up before answering", () => {
  const trim = source(`${WIZARD}/TrimStepContent.tsx`);
  expect(trim).toContain(
    "Your window still starts at 0:00. Cut the warm-up first — then answer for the first frame you keep.",
  );
  expect(trim).toMatch(
    /topPlayerAnswerStale\s*\?[^:]+:\s*committedStart === 0/,
  );
});
