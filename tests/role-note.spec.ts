import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

import { roleNote } from "@/lib/workspace/role-note";
import {
  canManageTeamSchedule,
  canUploadForProgram,
  EVENTS_POLICIES,
  UPLOAD_POLICIES,
} from "@/lib/workspace/types";

/**
 * What a role menu says a role can do must be what the program's policies let
 * it do. The menu used to carry one fixed sentence per role, which went false
 * the moment an owner narrowed a policy.
 */
test("every line agrees with the gates it describes", () => {
  for (const uploadPolicy of UPLOAD_POLICIES) {
    for (const eventsPolicy of EVENTS_POLICIES) {
      for (const role of ["coach", "staff", "player"] as const) {
        const note = roleNote(role, { uploadPolicy, eventsPolicy });
        const uploads = canUploadForProgram({
          kind: "team",
          role,
          uploadPolicy,
          memberUploadEnabled: true,
        });
        const at = `${role} · ${uploadPolicy} · ${eventsPolicy}`;
        expect(note.includes("can’t upload"), at).toBe(!uploads);
        expect(note.includes("for any player"), at).toBe(uploads);
        expect(note.includes("schedule"), at).toBe(
          canManageTeamSchedule({ kind: "team", role, eventsPolicy }),
        );
        expect(note, at).not.toMatch(/\.$/);
      }
    }
  }
});

test("the words, at the default policies and the narrowest", () => {
  const open = { uploadPolicy: "everyone", eventsPolicy: "staff" } as const;
  expect(roleNote("coach", open)).toBe(
    "Manages the roster, roles and schedule, and uploads for any player",
  );
  expect(roleNote("staff", open)).toBe(
    "Manages the roster and schedule, and uploads for any player",
  );
  expect(roleNote("player", open)).toBe(
    "Sees their own matches and what the team shares, and can upload for any player",
  );

  const owner = { uploadPolicy: "owner", eventsPolicy: "owner" } as const;
  expect(roleNote("coach", owner)).toBe(
    "Manages the roster and roles, but can’t upload",
  );
  expect(roleNote("staff", owner)).toBe("Manages the roster, but can’t upload");
});

test("a player whose own switch is off can’t upload", () => {
  const open = { uploadPolicy: "everyone", eventsPolicy: "staff" } as const;
  expect(roleNote("player", open, false)).toContain("can’t upload");
  // The switch narrows a player and nobody else.
  expect(roleNote("staff", open, false)).toContain("uploads for any player");
});

test("the role menus read the saved policies, not the unsaved draft", () => {
  const detail = readFileSync(
    join(
      process.cwd(),
      "src/components/dashboard/settings/teams/team-detail.tsx",
    ),
    "utf8",
  );
  expect(detail).toContain("policies={saved}");
});
