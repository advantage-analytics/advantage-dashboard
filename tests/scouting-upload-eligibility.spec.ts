import { readFileSync } from "node:fs";
import path from "node:path";

import { expect, test } from "@playwright/test";

import { athleteOnRow } from "@/lib/services/splitstep/match-athlete";
import {
  SCOUTING_PENDING_APPROVAL_REFUSAL,
  SCOUTING_STAFF_ONLY_REFUSAL,
  SCOUTING_TEAM_ONLY_REFUSAL,
  uploadEligibility,
  type ProgramApprovalReading,
  type UploadSubjectEligibility,
} from "@/lib/workspace/upload-eligibility";
import {
  NO_BILLING_WORKSPACE_REFUSAL,
  uploadPolicyLabel,
  type ProgramRole,
  type UploadPolicy,
  type Workspace,
} from "@/lib/workspace/types";

/**
 * The scouting arm of `uploadEligibility()`, offline, against its authority.
 *
 * `scouting_upload_refusal()` in the migration below decides who may create a
 * scouting match; the TypeScript is its mirror, asked before the bytes move
 * and before the allowance is spent. Two things are pinned here: the same
 * cases the database test covers get the same answer, and every sentence the
 * TypeScript can refuse with is in the migration word for word. A sentence
 * that differs is a rule explained two ways, which reads as two rules.
 */

const MIGRATION = "supabase/migrations/20261125200000_scouting_trigger.sql";

const VIEWER = "u-viewer";
const SCHOOL = "Westfield University";
const SCOUTING = { kind: "scouting" } as const;

function team(overrides: Partial<Workspace> = {}): Workspace {
  return {
    id: "p-westfield",
    kind: "team",
    name: SCHOOL,
    team: "mens",
    orgType: "college",
    timeZone: "UTC",
    role: "coach",
    mark: "W",
    canSubmitVideo: true,
    programStatus: "active",
    playersCanUpload: true,
    uploadPolicy: "everyone",
    eventsPolicy: "staff",
    memberUploadEnabled: true,
    myPlayerId: null,
    ...overrides,
  };
}

function personal(): Workspace {
  return {
    id: VIEWER,
    kind: "personal",
    name: "Personal",
    team: null,
    orgType: null,
    timeZone: "UTC",
    role: "owner",
    mark: "V",
    canSubmitVideo: true,
    programStatus: null,
    playersCanUpload: false,
    uploadPolicy: "everyone",
    eventsPolicy: "staff",
    memberUploadEnabled: true,
    myPlayerId: null,
  };
}

/** Scouting never reads the roster, so every ask here passes none. */
function scout(
  workspace: Workspace | undefined,
  extra: { approval?: ProgramApprovalReading; recordsVideo?: boolean } = {},
): UploadSubjectEligibility {
  return uploadEligibility({
    workspace,
    viewerId: VIEWER,
    athlete: SCOUTING,
    roster: null,
    ...extra,
  });
}

function refused(result: UploadSubjectEligibility) {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error("unreachable");
  return result;
}

const ROLES: readonly ProgramRole[] = ["owner", "coach", "staff", "player"];
const POLICIES: readonly UploadPolicy[] = [
  "owner",
  "owner_coaches",
  "staff",
  "everyone",
];

// ── The cases the database test covers ─────────────────────────────────────

test("a player is refused, whatever the upload policy and their own switch say", () => {
  for (const uploadPolicy of POLICIES) {
    for (const memberUploadEnabled of [true, false]) {
      const r = refused(
        scout(team({ role: "player", uploadPolicy, memberUploadEnabled })),
      );
      expect(r.reason).toBe("role-restricted");
      expect(r.message).toBe(SCOUTING_STAFF_ONLY_REFUSAL);
      expect(r.retryable).toBe(false);
    }
  }
});

test("a coach is refused in an owner-only program, with the ladder's staff sentence", () => {
  const r = refused(scout(team({ role: "coach", uploadPolicy: "owner" })));
  expect(r.reason).toBe("role-restricted");
  expect(r.message).toBe(
    `${SCHOOL} limits uploads to owner only, so a match can't be recorded from your account. The owner can widen it in Team settings.`,
  );
});

test("staff are refused where the policy stops at coaches", () => {
  const r = refused(
    scout(team({ role: "staff", uploadPolicy: "owner_coaches" })),
  );
  expect(r.message).toBe(
    `${SCHOOL} limits uploads to owner and coaches, so a match can't be recorded from your account. The owner can widen it in Team settings.`,
  );
});

test("a personal workspace is refused", () => {
  const r = refused(scout(personal()));
  expect(r.reason).toBe("workspace-unavailable");
  expect(r.message).toBe(SCOUTING_TEAM_ONLY_REFUSAL);
  expect(r.retryable).toBe(false);
});

test("staff are allowed where the policy allows, and no athlete is attributed", () => {
  // The ladder's staff rungs, as `scouting_upload_refusal()` spells them.
  const allowed: Record<UploadPolicy, readonly ProgramRole[]> = {
    owner: ["owner"],
    owner_coaches: ["owner", "coach"],
    staff: ["owner", "coach", "staff"],
    everyone: ["owner", "coach", "staff"],
  };
  for (const uploadPolicy of POLICIES) {
    for (const role of ROLES) {
      const result = scout(team({ role, uploadPolicy }));
      expect(result.ok, `${role} under ${uploadPolicy}`).toBe(
        allowed[uploadPolicy].includes(role),
      );
      if (result.ok) expect(result.athlete).toEqual(SCOUTING);
    }
  }
});

test("a staff member's own 'Can send video' switch narrows nothing", () => {
  expect(scout(team({ role: "staff", memberUploadEnabled: false })).ok).toBe(
    true,
  );
});

// ── Workspace and approval still apply ─────────────────────────────────────

test("a program the viewer is not in is refused before anything else", () => {
  const r = refused(scout(undefined));
  expect(r.reason).toBe("workspace-unavailable");
  expect(r.message).toBe(NO_BILLING_WORKSPACE_REFUSAL);
});

test("a program awaiting approval is refused, for an import too", () => {
  for (const recordsVideo of [undefined, true, false]) {
    const r = refused(
      scout(team({ programStatus: "claim_pending" }), { recordsVideo }),
    );
    expect(r.reason).toBe("pending-approval");
    expect(r.message).toBe(SCOUTING_PENDING_APPROVAL_REFUSAL);
  }
});

test("a suspended or unclaimed program is refused, and a fresher reading wins", () => {
  expect(refused(scout(team({ programStatus: "suspended" }))).message).toBe(
    `${SCHOOL} is suspended, so matches can't be recorded for it until that's resolved.`,
  );
  expect(refused(scout(team({ programStatus: "unclaimed" }))).message).toBe(
    `${SCHOOL} isn't an active program, so matches can't be recorded for it.`,
  );
  expect(refused(scout(team(), { approval: "suspended" })).reason).toBe(
    "workspace-unavailable",
  );
  expect(
    scout(team({ programStatus: "claim_pending" }), { approval: "active" }).ok,
  ).toBe(true);
});

test("a status that could not be read does not pass, and is not a refusal", () => {
  for (const r of [
    refused(scout(team(), { approval: "unknown" })),
    refused(scout(team({ programStatus: undefined }))),
  ]) {
    expect(r.reason).toBe("approval-unknown");
    expect(r.retryable).toBe(true);
  }
});

test("the order is the SQL's: approval, then the player rule, then the ladder", () => {
  // A player in a suspended owner-only program hears about the suspension.
  expect(
    refused(
      scout(
        team({
          role: "player",
          uploadPolicy: "owner",
          programStatus: "suspended",
        }),
      ),
    ).message,
  ).toMatch(/is suspended/);
  // A player in an owner-only program hears the scouting rule, not "the
  // program can open uploads to players" — that would not let them scout.
  expect(
    refused(scout(team({ role: "player", uploadPolicy: "owner" }))).message,
  ).toBe(SCOUTING_STAFF_ONLY_REFUSAL);
});

test("the athlete step is skipped: no roster, no 'choose who played'", () => {
  for (const roster of [null, undefined, []]) {
    const result = uploadEligibility({
      workspace: team(),
      viewerId: VIEWER,
      athlete: SCOUTING,
      roster,
    });
    expect(result.ok).toBe(true);
  }
  // The same workspace with nothing chosen is still asked who played.
  const played = uploadEligibility({
    workspace: team(),
    viewerId: VIEWER,
    athlete: null,
    roster: null,
  });
  expect(played.ok).toBe(false);
  if (!played.ok) expect(played.reason).toBe("athlete-required");
});

// ── athleteOnRow ──────────────────────────────────────────────────────────

test("athleteOnRow reads `scouting` before it reads who played", () => {
  expect(
    athleteOnRow(
      { program_id: "p-westfield", player1_id: null, scouting: true },
      VIEWER,
    ),
  ).toEqual(SCOUTING);
  // A personal scouting row is scouting too — never `self`, which would pass
  // a match the trigger refuses.
  expect(
    athleteOnRow(
      { program_id: null, player1_id: null, scouting: true },
      VIEWER,
    ),
  ).toEqual(SCOUTING);
});

test("athleteOnRow: false, null and a select that left the column out are not scouting", () => {
  for (const scouting of [false, null, undefined]) {
    expect(
      athleteOnRow(
        { program_id: "p-westfield", player1_id: null, scouting },
        VIEWER,
      ),
    ).toBeNull();
    expect(
      athleteOnRow(
        { program_id: "p-westfield", player1_id: "pp-ava", scouting },
        VIEWER,
      ),
    ).toEqual({ kind: "roster", playerId: "pp-ava" });
    expect(
      athleteOnRow({ program_id: null, player1_id: null, scouting }, VIEWER),
    ).toEqual({ kind: "self" });
  }
});

// ── Every sentence is the migration's ──────────────────────────────────────

/**
 * The migration with SQL's doubled apostrophes read back as one, so a string
 * literal there compares with the sentence it produces.
 */
function migrationText(): string {
  return readFileSync(path.join(process.cwd(), MIGRATION), "utf8").replaceAll(
    "''",
    "'",
  );
}

/**
 * The fixed text of a sentence: what is left once the two values the SQL
 * concatenates in — the school's name and the policy's label — are cut out.
 * Each piece must be one of the migration's string literals; so must each
 * label that was cut.
 */
function expectInMigration(sql: string, message: string, policy?: string) {
  const cuts = [SCHOOL, ...(policy ? [policy] : [])];
  let pieces = [message];
  for (const cut of cuts) pieces = pieces.flatMap((p) => p.split(cut));
  for (const piece of pieces.filter((p) => p.length > 0)) {
    expect(sql, `"${message}" — missing: "${piece}"`).toContain(`'${piece}'`);
  }
  if (policy) expect(sql).toContain(`'${policy}'`);
}

test("every scouting refusal sentence appears in the migration verbatim", () => {
  const sql = migrationText();
  const statuses: readonly Workspace["programStatus"][] = [
    "active",
    "claim_pending",
    "suspended",
    "unclaimed",
    // A constructor that skipped the select: unknown, not active.
    null,
  ];

  const seen = new Set<string>();
  const check = (result: UploadSubjectEligibility, workspace?: Workspace) => {
    if (result.ok) return;
    // `retryable` is a reading that could not be obtained — "try again", not
    // a decision. The database always has the status in hand, so it has no
    // such sentence to match; every DECIDED refusal must match.
    if (result.retryable) {
      expect(result.reason).toBe("approval-unknown");
      return;
    }
    seen.add(result.message);
    const policy =
      workspace && result.message.includes(" limits uploads to ")
        ? uploadPolicyLabel(workspace.uploadPolicy).toLowerCase()
        : undefined;
    expectInMigration(sql, result.message, policy);
  };

  check(scout(undefined));
  check(scout(personal()));
  for (const programStatus of statuses) {
    for (const role of ROLES) {
      for (const uploadPolicy of POLICIES) {
        for (const memberUploadEnabled of [true, false]) {
          const workspace = team({
            programStatus,
            role,
            uploadPolicy,
            memberUploadEnabled,
          });
          check(scout(workspace), workspace);
          check(scout(workspace, { recordsVideo: false }), workspace);
        }
      }
    }
  }

  // The whole table: the SQL function's eight sentences, less "Sign in",
  // which a route answers as a 401 before the contract is asked.
  expect([...seen].sort()).toEqual(
    [
      NO_BILLING_WORKSPACE_REFUSAL,
      SCOUTING_TEAM_ONLY_REFUSAL,
      SCOUTING_PENDING_APPROVAL_REFUSAL,
      SCOUTING_STAFF_ONLY_REFUSAL,
      `${SCHOOL} is suspended, so matches can't be recorded for it until that's resolved.`,
      `${SCHOOL} isn't an active program, so matches can't be recorded for it.`,
      `${SCHOOL} limits uploads to owner only, so a match can't be recorded from your account. The owner can widen it in Team settings.`,
      `${SCHOOL} limits uploads to owner and coaches, so a match can't be recorded from your account. The owner can widen it in Team settings.`,
    ].sort(),
  );
});

test("the three fixed scouting sentences are whole string literals in the migration", () => {
  const sql = migrationText();
  for (const sentence of [
    SCOUTING_TEAM_ONLY_REFUSAL,
    SCOUTING_PENDING_APPROVAL_REFUSAL,
    SCOUTING_STAFF_ONLY_REFUSAL,
    NO_BILLING_WORKSPACE_REFUSAL,
  ]) {
    expect(sql).toContain(`return '${sentence}';`);
  }
});
