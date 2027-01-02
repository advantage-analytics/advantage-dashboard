import { createRoot } from "react-dom/client";
import { WorkspaceProvider } from "@/components/dashboard/workspace-provider";
import { WorkspaceRow } from "@/components/dashboard/sidebar/workspace-row";
import { WorkspaceOptionList } from "@/components/dashboard/workspace-switcher";
import type { Workspace, WorkspaceContextValue } from "@/lib/workspace/types";

/**
 * The two workspace switchers — the sidebar row and the profile menu's list —
 * over a coach's personal and team workspaces, personal active. The address'
 * path is the page the switch is made on. `workspace-switched-analytics.spec.ts`
 * bundles this with the switch action mocked.
 */
const PERSONAL = {
  id: "11111111-1111-4111-8111-111111111111",
  kind: "personal",
  name: "Personal",
  team: null,
  orgType: null,
  role: "owner",
} as unknown as Workspace;

const TEAM = {
  id: "22222222-2222-4222-8222-222222222222",
  kind: "team",
  name: "State University",
  team: "mens",
  orgType: "college",
  role: "coach",
} as unknown as Workspace;

const VALUE = {
  active: PERSONAL,
  available: [PERSONAL, TEAM],
  viewer: { id: PERSONAL.id, name: "Coach", initials: "CO", avatarUrl: null },
} as unknown as WorkspaceContextValue;

createRoot(document.getElementById("root")!).render(
  <WorkspaceProvider value={VALUE}>
    <div style={{ width: 232 }}>
      <WorkspaceRow expanded />
    </div>
    <section aria-label="Profile menu">
      <WorkspaceOptionList />
    </section>
  </WorkspaceProvider>,
);
document.documentElement.dataset.hydrated = "true";
