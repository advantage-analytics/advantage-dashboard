"use client";

import { useSyncExternalStore } from "react";
import { DashboardShell } from "@/components/dashboard/dashboard-shell";
import { HoursLeftProvider } from "@/components/dashboard/hours-left-provider";
import { MatchesPageContent } from "@/components/dashboard/matches/matches-page-content";
import { MatchesSkeleton } from "@/components/dashboard/matches/matches-skeleton";
import { MatchesTitleRow } from "@/components/dashboard/matches/matches-title-row";
import { PresenceProvider } from "@/components/dashboard/presence-provider";
import { ToastProvider } from "@/components/dashboard/toast/toast-provider";
import { WorkspaceProvider } from "@/components/dashboard/workspace-provider";
import { buildMatches, WORKSPACE } from "./fixture";

const PRESENCE = Promise.resolve(null) as unknown as React.ComponentProps<
  typeof PresenceProvider
>["value"];
const HOURS = Promise.resolve(null);
const MATCHES = buildMatches(Date.now());
const OPENED = MATCHES.filter((_, i) => i % 9 !== 2).map((m) => m.id);
/** `?imports=undated`: SwingVision imports as they are stored today. */
const UNDATED = MATCHES.map((m) => ({ ...m, addedAt: undefined }));
const noop = () => () => {};

export function MatchesListPreview() {
  const ready = useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
  if (!ready) return null;
  const q = new URLSearchParams(window.location.search);
  const loading = q.has("loading");
  const player = q.get("as") === "player";
  const value = player
    ? { ...WORKSPACE, active: { ...WORKSPACE.active, role: "player" as const } }
    : WORKSPACE;
  const all = q.get("imports") === "undated" ? UNDATED : MATCHES;
  const matches = player ? all.filter((m) => !m.scouting) : all;
  return (
    <WorkspaceProvider value={value}>
      <PresenceProvider value={PRESENCE}>
        <HoursLeftProvider value={HOURS}>
          <ToastProvider>
            <DashboardShell activitySlot={null}>
              <div className="flex w-full flex-1 bg-[var(--surface-card)]">
                <div className="flex min-w-0 flex-1 flex-col gap-[18px] px-8 pt-5 pb-6 xl:px-14">
                  <MatchesTitleRow
                    scope="team"
                    readyMatches={
                      loading
                        ? undefined
                        : matches.map((m) => ({
                            id: m.id,
                            status: m.analysis?.status,
                            scouting: !!m.scouting,
                          }))
                    }
                    openedIds={OPENED}
                  />
                  {loading ? (
                    <MatchesSkeleton
                      scope="team"
                      shape={{ rows: 10, needsYear: false }}
                    />
                  ) : (
                    <MatchesPageContent
                      matches={matches}
                      openedIds={OPENED}
                      scope="team"
                    />
                  )}
                </div>
              </div>
            </DashboardShell>
          </ToastProvider>
        </HoursLeftProvider>
      </PresenceProvider>
    </WorkspaceProvider>
  );
}
