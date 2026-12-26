/**
 * The upload wizard's server actions, for the upload journey harness.
 *
 * One file stands in for all six modules the wizard imports actions from
 * (`@/lib/wizard/actions`, `@/lib/wizard/duplicate-match`,
 * `@/lib/workspace/actions`, `@/lib/schedule/actions`, the roster actions and
 * the admin target search). Each answers the way the server does for a player
 * with no history: no earlier opponents, no events, no saved style, no
 * duplicate. Every call lands in `window.__uploadActionCalls`, so a spec can
 * see what the wizard asked for. Nothing here reaches a network.
 */
export type UploadActionCall = { action: string; input: unknown };

declare global {
  interface Window {
    __uploadActionCalls?: UploadActionCall[];
  }
}

function record(action: string, input: unknown) {
  (window.__uploadActionCalls ??= []).push({ action, input });
}

// @/lib/wizard/actions
export async function findLineOffers(input: unknown) {
  record("findLineOffers", input);
  return [];
}
export async function findUploadLines(input: { date: string }) {
  record("findUploadLines", input);
  return {
    ok: true as const,
    matchDate: input.date,
    suggested: [],
    sameDay: [],
    search: [],
  };
}
export async function opponentsPlayed(input?: unknown) {
  record("opponentsPlayed", input);
  return [];
}
export async function yourEvents(input?: unknown) {
  record("yourEvents", input);
  return [];
}
export async function opponentRosterForLine(input: unknown) {
  record("opponentRosterForLine", input);
  return [];
}
export async function playerStyleFromMatches(input: unknown) {
  record("playerStyleFromMatches", input);
  return null;
}
export async function saveMyStyle(input: unknown) {
  record("saveMyStyle", input);
  return { saved: true };
}
export async function saveMatchDraft(input: unknown) {
  record("saveMatchDraft", input);
  return {
    id: "00000000-0000-4000-8000-0000000d4af7",
    updatedAt: "2026-09-10T00:00:00.000Z",
  };
}
export async function deleteMatchDraft(input: unknown) {
  record("deleteMatchDraft", input);
  return { error: null };
}
export async function deleteMatchDraftsForMatch(input: unknown) {
  record("deleteMatchDraftsForMatch", input);
}
export async function loadMatchDraft(input: unknown) {
  record("loadMatchDraft", input);
  return null;
}
export async function listMatchDrafts(input: unknown) {
  record("listMatchDrafts", input);
  return [];
}

// @/lib/wizard/duplicate-match
export async function findDuplicateMatch(input: unknown) {
  record("findDuplicateMatch", input);
  return null;
}

// @/lib/workspace/actions
export async function setActiveWorkspaceInPlace(input: unknown) {
  record("setActiveWorkspaceInPlace", input);
  return true;
}

// @/lib/schedule/actions
export async function saveOpponentPlayer(input: unknown) {
  record("saveOpponentPlayer", input);
  return { saved: false };
}

// @/components/dashboard/team/roster-actions
export async function saveRosterPlayerStyle(input: unknown) {
  record("saveRosterPlayerStyle", input);
  return { ok: true as const };
}
/** The add-yourself dialog's action. A personal workspace never opens it. */
export async function addSelfAsPlayer(input: unknown) {
  record("addSelfAsPlayer", input);
  return { ok: false as const, error: "Not used in this fixture." };
}

// @/app/admin/uploads/new/target-actions
export async function searchAdminUploadTargetsAction(input: unknown) {
  record("searchAdminUploadTargetsAction", input);
  return [];
}
