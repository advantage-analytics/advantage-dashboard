import { createRoot } from "react-dom/client";

import { Header } from "@/app/dashboard/header";
import { HoursLeftProvider } from "@/components/dashboard/hours-left-provider";
import { WorkspaceProvider } from "@/components/dashboard/workspace-provider";
import type { HoursLeft } from "@/lib/services/splitstep/quota";
import type { WorkspaceContextValue } from "@/lib/workspace/types";

/**
 * The dashboard header on a match page, for `header-trail-width.spec.ts`. The
 * match, with its long event name, is `header-trail-supabase-mock.ts`'s.
 */
const WORKSPACE = {
  active: {
    id: "viewer-1",
    kind: "personal",
    name: "Personal",
    team: null,
    timeZone: "UTC",
    role: "owner",
    mark: "VW",
    iconUrl: null,
    programStatus: null,
    myPlayerId: null,
  },
  available: [],
  viewer: {
    id: "viewer-1",
    email: "viewer@example.com",
    name: "Viewer",
    initials: "VW",
    plan: "free",
  },
} as unknown as WorkspaceContextValue;

const HOURS = Promise.resolve({
  remainingSeconds: 7200,
  capSeconds: 7200,
} as HoursLeft);

window.history.replaceState(
  null,
  "",
  "/dashboard/matches/00000000-0000-4000-8000-000000000001",
);

createRoot(document.getElementById("root")!).render(
  <WorkspaceProvider value={WORKSPACE}>
    <HoursLeftProvider value={HOURS}>
      <Header activitySlot={<span className="size-7" />} />
    </HoursLeftProvider>
  </WorkspaceProvider>,
);
