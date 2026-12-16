import { createRoot } from "react-dom/client";
import { TeamPoliciesCard } from "@/components/dashboard/settings/teams/team-policies-card";
import { HarnessBoundary } from "./admin-team-harness-boundary";

/**
 * Settings › Teams' Policies card in a real browser, with the team actions
 * swapped for `admin-team-actions-browser-mock.ts`.
 * `tests/team-policies-insights.spec.ts` bundles this and drives it.
 */
// `?insights=off`: the team has turned "Players see Statistics and
// Visualizations" off.
const query = new URLSearchParams(location.search);
const insightsOff = query.get("insights") === "off";
// `?scope=own`: players open only their own matches.
const scopeOwn = query.get("scope") === "own";

createRoot(document.getElementById("root")!).render(
  <HarnessBoundary>
    <div style={{ width: 640 }}>
      <TeamPoliciesCard
        programId="11111111-1111-4111-8111-111111111111"
        playersCanShareVideo={false}
        playersSeeInsights={!insightsOff}
        playersMatchScope={scopeOwn ? "own" : "all"}
        uploadPolicy="everyone"
        onUploadPolicyChange={() => {}}
        eventsPolicy="staff"
        onEventsPolicyChange={() => {}}
        canEditPolicies={false}
      />
    </div>
  </HarnessBoundary>,
);
document.documentElement.dataset.hydrated = "true";
