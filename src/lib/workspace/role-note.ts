import {
  canManageTeamSchedule,
  canUploadForProgram,
  type EventsPolicy,
  type ProgramRole,
  type UploadPolicy,
} from "@/lib/workspace/types";

/** The program's two policies, as saved — what a role's reach turns on. */
export interface RolePolicies {
  uploadPolicy: UploadPolicy;
  eventsPolicy: EventsPolicy;
}

/**
 * What a role lets someone do on this program, in one line: the role menu's
 * second line and the invite dialogs' role cards.
 *
 * The policies decide it, so it asks the same two predicates the app enforces
 * them with rather than keeping a second copy of either ladder. Roster changes
 * are any staff member's and roles are the owner's and coaches', whatever the
 * policies say. Every line is a whole phrase, starts with a verb and carries
 * no full stop.
 *
 * Being shut out of uploads is said; being shut out of the schedule only drops
 * the word, because everyone on the team can still read the schedule.
 */
export function roleNote(
  role: Exclude<ProgramRole, "owner">,
  policies: RolePolicies,
  /** This player's own "Can send video" switch; on where there is no row yet. */
  memberUploadEnabled = true,
): string {
  const standing = { kind: "team", role, ...policies } as const;
  const uploads = canUploadForProgram({ ...standing, memberUploadEnabled });

  if (role === "player") {
    return uploads
      ? "Sees their own matches and what the team shares, and can upload for any player"
      : "Sees their own matches and what the team shares, but can’t upload";
  }

  const manages = listed([
    "roster",
    ...(role === "coach" ? ["roles"] : []),
    ...(canManageTeamSchedule(standing) ? ["schedule"] : []),
  ]);
  if (!uploads) return `Manages the ${manages}, but can’t upload`;
  return manages === "roster"
    ? "Manages the roster and uploads for any player"
    : `Manages the ${manages}, and uploads for any player`;
}

function listed(words: readonly string[]): string {
  return words.length < 2
    ? words.join("")
    : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}
