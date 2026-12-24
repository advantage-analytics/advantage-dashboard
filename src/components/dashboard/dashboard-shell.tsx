"use client";

import { Suspense, useEffect } from "react";
import { usePathname } from "next/navigation";
import posthog from "posthog-js";
import { isPostHogConfigured } from "@/lib/posthog-client";
import { noteDashboardPath } from "@/lib/analytics";
import { Header } from "@/app/dashboard/header";
import { AppSidebar } from "@/components/dashboard/app-sidebar";
import { MobileGate } from "@/components/dashboard/mobile-gate";
import { PageTransition } from "@/components/dashboard/page-transition";
import { SidebarStateProvider } from "@/components/dashboard/sidebar/sidebar-state";
import { UnsavedChangesProvider } from "@/components/dashboard/settings/unsaved-changes-context";
import { LogoutProvider } from "@/components/dashboard/logout-dialog";
import { LeaveGuardProvider } from "@/components/dashboard/leave-guard-context";
import { HeaderStatusProvider } from "@/components/dashboard/header-status";
import { HeaderSlotProvider } from "@/components/dashboard/header-slot";
import { WorkspaceSync } from "@/components/dashboard/workspace-sync";
import { ProgramStatusSync } from "@/components/dashboard/program-status-sync";
import { BetaWelcome } from "@/components/dashboard/beta-welcome-dialog";
import { FreeMatchWelcome } from "@/components/dashboard/free-match-welcome-dialog";
import { FirstMatchFeedback } from "@/components/dashboard/feedback/first-match-feedback";
import { SupportDialogMount } from "@/components/dashboard/support/support-dialog-mount";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import {
  STORAGE_KEYS,
  clearStorageData,
} from "@/components/dashboard/matches/new-match-wizard/utils";

/**
 * The client half of the dashboard layout.
 *
 * Split out when workspaces arrived: the layout resolves the viewer's
 * workspaces on the server, and a `"use client"` layout cannot.
 *
 * A plain flex row rather than the shadcn `SidebarProvider`. Its cookie, its
 * mobile sheet and its own trigger are all things this sidebar owns itself —
 * the collapse spec puts the toggle in the rail's bottom group and remembers
 * the width per device — so the provider was scaffolding around a state this
 * layout already keeps.
 */
export function DashboardShell({
  activitySlot,
  sidebarExpanded = false,
  children,
}: {
  /** The sidebar width this browser last showed (`SIDEBAR_COOKIE`). */
  sidebarExpanded?: boolean;
  /**
   * The activity tray, already wrapped in its Suspense boundary by the layout.
   * Passed as a node rather than as data so the server component inside it can
   * stream — a client component cannot await, but it can render what it is
   * handed.
   */
  activitySlot: React.ReactNode;
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const { viewer, active, available } = useWorkspace();

  // The layout only renders with an authenticated workspace context. Identifying
  // here persists the Supabase UUID across dashboard page loads and attributes
  // automatic exception capture and future events to the signed-in person.
  // The id only: an email would be a second copy of personal data in PostHog,
  // and the id resolves to it in Supabase whenever it is needed. The person
  // properties are ids and enums for the same reason; `is_internal` is decided
  // on the server (`isInternalAccount`) so no address list ships to the client.
  //
  // `program` is the active team workspace, else the viewer's first program,
  // so a player browsing their personal workspace still counts toward it.
  const program =
    active.kind === "team"
      ? active
      : (available.find((workspace) => workspace.kind === "team") ?? null);
  const analyticsRole = viewer.isInternal
    ? "admin"
    : available.some(
          (workspace) =>
            workspace.kind === "team" && workspace.role !== "player",
        )
      ? "coach"
      : "player";
  const programId = program?.id ?? null;
  const programName = program?.name ?? null;
  const programDivision = program?.division ?? null;
  const programTeam = program?.team ?? null;
  useEffect(() => {
    if (!isPostHogConfigured) return;
    const personProperties = {
      role: analyticsRole,
      program_id: programId,
      program_name: programName,
      plan: viewer.plan,
      is_internal: viewer.isInternal === true,
    };
    if (posthog.get_distinct_id() !== viewer.id) {
      posthog.identify(viewer.id, personProperties);
    } else {
      posthog.setPersonProperties(personProperties);
    }
  }, [
    viewer.id,
    viewer.plan,
    viewer.isInternal,
    analyticsRole,
    programId,
    programName,
  ]);

  // Group analytics: every event that follows is tied to the viewer's program.
  // Needs PostHog's group-analytics add-on to be queryable; without it the
  // calls are harmless and the workspace super properties below still carry
  // the same breakdown. A viewer with no program has their groups cleared.
  useEffect(() => {
    if (!isPostHogConfigured) return;
    if (!programId) {
      posthog.resetGroups();
      return;
    }
    posthog.group("program", programId, {
      name: programName,
      division: programDivision,
      gender: programTeam,
    });
  }, [programId, programName, programDivision, programTeam]);

  // Stamp the active workspace on every event that follows, so any insight can
  // be broken down by team — "which programs uploaded video this month" — and
  // personal use told apart from team use. Kept beside the `program` group
  // above because it works on the free plan and distinguishes the personal
  // workspace, which the group does not. Re-registered on every switch;
  // logout's posthog.reset() clears them.
  useEffect(() => {
    if (!isPostHogConfigured) return;
    posthog.register({
      workspace_id: active.id,
      workspace_kind: active.kind,
      workspace_name: active.name,
      workspace_role: active.role,
      workspace_org_type: active.orgType,
      workspace_team: active.team,
    });
  }, [
    active.id,
    active.kind,
    active.name,
    active.role,
    active.orgType,
    active.team,
  ]);

  // For `match_viewed`'s source — see `matchViewSource()`.
  useEffect(() => {
    noteDashboardPath(pathname);
  }, [pathname]);

  /**
   * Clear upload data when leaving the upload flow, so returning to the wizard
   * starts clean. The path is the wizard's own route — this used to name
   * `/dashboard/upload`, which no route has ever matched, so the guard never
   * held and storage was cleared everywhere.
   */
  useEffect(() => {
    if (!pathname.startsWith("/dashboard/matches/new")) {
      // "Save draft" in the wizard's footer sets this flag, and it is the one
      // departure that must NOT wipe the draft — that is the whole point of
      // the button. The wizard removes the flag when it next mounts.
      if (localStorage.getItem(STORAGE_KEYS.DRAFT_KEPT)) return;
      clearStorageData();
    }
  }, [pathname]);

  return (
    <UnsavedChangesProvider>
      {/* Asks before the chrome's links leave an upload in progress. A
          sibling of the unsaved-changes guard, not a use of it: the chrome
          consults only this one. */}
      <LeaveGuardProvider>
        {/* Inside UnsavedChangesProvider — the confirmation warns about unsaved
          work, so it has to be able to read it. */}
        <LogoutProvider>
          <SidebarStateProvider initialExpanded={sidebarExpanded}>
            {/* Wraps both, because the page sets the status and the header reads it. */}
            <HeaderStatusProvider>
              {/* Same reason, other end of the bar: the page publishes a leading
              slot and the header reads it. */}
              <HeaderSlotProvider>
                {/* Keeps this chrome on the workspace the cookie names — see
                  WorkspaceSync for why a navigation can leave it behind. */}
                <WorkspaceSync />
                <ProgramStatusSync />
                <div className="flex h-dvh w-full overflow-hidden bg-white">
                  <AppSidebar />
                  {/* The gutter is reserved even when nothing overflows: with
                    always-visible scrollbars, a page whose height changes (a
                    skeleton swapping for its rows) would otherwise gain and
                    lose 15px of width and slide every fluid table column.
                    `relative` makes this column the containing block for
                    anything absolutely positioned inside a page that has no
                    positioned parent of its own (an `sr-only` label, most
                    often). Without it such an element is laid out against the
                    document, escapes this scroller, and lets the whole shell
                    scroll up into blank page background. */}
                  <div className="relative flex min-w-0 flex-1 [scrollbar-gutter:stable] flex-col overflow-y-auto scroll-smooth motion-reduce:scroll-auto">
                    <Header activitySlot={activitySlot} />
                    {/* Grows to fill whatever the header leaves, so a page shorter
                    than the viewport can still push its own footer to the
                    bottom edge instead of leaving it hanging under the cards.
                    Content taller than the viewport is unaffected — `flex-1`
                    cannot shrink a flex item below its min-content height, so
                    tall pages keep scrolling in normal flow. */}
                    <main className="flex flex-1 flex-col">
                      {/* The welcome from January 1. Outside the check below
                        because it has to know a visit went through the
                        wizard; it keeps itself off the same pages. */}
                      <FreeMatchWelcome />
                      {/* Once per account, and never over the upload wizard
                        or the sample match: a task you're inside is not
                        interrupted by news about the account — nor by a
                        question about it. The feedback prompt waits for
                        the welcome to close before it opens. */}
                      {!pathname.startsWith("/dashboard/matches/new") &&
                        !pathname.startsWith("/dashboard/matches/sample") && (
                          <>
                            <BetaWelcome />
                            <FirstMatchFeedback />
                          </>
                        )}
                      {/* "Message Advantage": everywhere, the wizard
                        included — the player asked for it, so nothing here
                        is an interruption. Open while `?messages=open` is
                        in the URL. Suspense because it reads
                        `useSearchParams()`. */}
                      <Suspense fallback={null}>
                        <SupportDialogMount />
                      </Suspense>
                      <PageTransition>{children}</PageTransition>
                    </main>
                  </div>
                </div>
              </HeaderSlotProvider>
            </HeaderStatusProvider>
            <MobileGate />
          </SidebarStateProvider>
        </LogoutProvider>
      </LeaveGuardProvider>
    </UnsavedChangesProvider>
  );
}
