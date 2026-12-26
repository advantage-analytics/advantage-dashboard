import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import { getPreferences } from "@/lib/data/preferences-server";
import { PreferencesForm } from "@/components/dashboard/settings/preferences-form";

export const metadata = { title: "Preferences" };

/**
 * Plan comes off the workspace context, so the page needs no `users` query of
 * its own.
 */
export default async function PreferencesPage() {
  const [preferences, workspace] = await Promise.all([
    getPreferences(),
    getWorkspaceContext(),
  ]);

  return (
    <PreferencesForm
      initial={preferences}
      plan={workspace?.viewer.plan ?? "free"}
      showTeamNotifications={
        workspace?.active.kind === "team" &&
        (workspace.active.role === "owner" || workspace.active.role === "coach")
      }
      showSharedPlaylists={
        workspace?.active.kind === "team" && workspace.active.role === "player"
      }
      showGettingStarted={
        !workspace?.available.some((space) => space.kind === "team")
      }
    />
  );
}
