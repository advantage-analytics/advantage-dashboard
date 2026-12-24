import { redirect } from "next/navigation";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import {
  getConferenceOptions,
  getTeamSettings,
} from "@/lib/data/team-settings-server";
import { getProgramUsage } from "@/lib/data/usage-server";
import {
  crestUrl,
  getProgramSeatUsage,
  getProgramUsagePending,
} from "@/lib/data/teams-server";
import { currentBillingMonth } from "@/lib/services/splitstep/config";
import { TeamDetail } from "@/components/dashboard/settings/teams/team-detail";
import {
  pilotHoursNotice,
  planHoursView,
  planStandingFor,
} from "@/lib/billing/plan-copy";
import { plansHaveBegun } from "@/lib/billing/plans";
import { loginRedirectPath } from "@/lib/auth/request-path";

/** The program's name, from the memberships the page itself checks. */
export async function generateMetadata({
  params,
}: {
  params: Promise<{ programId: string }>;
}) {
  const { programId } = await params;
  const workspace = await getWorkspaceContext();
  const program = workspace?.available.find(
    (candidate) => candidate.kind === "team" && candidate.id === programId,
  );
  return { title: program?.name ?? "Team" };
}

/**
 * Settings › Teams › one program.
 *
 * The id in the URL is checked against the viewer's memberships before any
 * read — an id that is not in `available` is not one this person may look at,
 * and lands them back on the list. Every read below is also membership-gated
 * in SQL; this is the redirect that keeps a hand-typed id from rendering an
 * empty page with a stranger's name in the header.
 *
 * Not the active workspace, necessarily. The page says so to its children,
 * which is what decides whether "Manage on Roster" is a link or a switch.
 */
export default async function TeamPage({
  params,
}: {
  params: Promise<{ programId: string }>;
}) {
  const { programId } = await params;
  const workspace = await getWorkspaceContext();
  if (!workspace) redirect(await loginRedirectPath("/dashboard"));

  const program = workspace.available.find(
    (candidate) => candidate.kind === "team" && candidate.id === programId,
  );
  if (!program) redirect("/dashboard/settings/teams");

  const billingMonth = currentBillingMonth();
  const [data, usage, pendingSeconds, seats] = await Promise.all([
    getTeamSettings(programId),
    getProgramUsage(programId, billingMonth, program),
    getProgramUsagePending(programId, billingMonth, program),
    getProgramSeatUsage(programId),
  ]);
  if (!data) redirect("/dashboard/settings/teams");

  // Only the owner edits Conference, and the list depends on the division the
  // read above just returned — so it follows that read rather than joining it.
  const conferenceOptions =
    program.role === "owner"
      ? await getConferenceOptions(program.orgType, data.program.division)
      : [];

  const hours = {
    standing: planStandingFor(program),
    usedSeconds: usage.usedSeconds,
    capSeconds: usage.capSeconds,
  };

  return (
    <TeamDetail
      programId={programId}
      data={data}
      crestUrl={await crestUrl(data.program.crestPath)}
      conferenceOptions={conferenceOptions}
      usage={usage}
      // From January 1 the first card is the team's plan and its hours.
      planHours={plansHaveBegun() ? planHoursView(hours) : null}
      hoursNotice={pilotHoursNotice(hours)}
      pendingSeconds={pendingSeconds}
      seats={seats}
      viewerId={workspace.viewer.id}
      viewerName={workspace.viewer.name}
      viewerRole={program.role}
      isActiveWorkspace={workspace.active.id === programId}
    />
  );
}
