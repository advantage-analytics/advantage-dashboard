"use client";

import { useParams } from "next/navigation";
import { useRecalledBlockHeights } from "@/components/admin/admin-block-heights";
import {
  SettingsCard,
  SettingsCardTitle,
} from "@/components/dashboard/settings/settings-card";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";

/** A clamped log: its eight newest entries over "Show all" (`AdminActivityCard`). */
const ROWS = 9;

/** `AdminActivityCard` while the team page loads, as tall as it last was. */
export function AdminActivityCardSkeleton() {
  const { programId } = useParams<{ programId?: string }>();
  const { activity } = useRecalledBlockHeights(programId ?? "");
  return (
    <PendingRegion label="the activity log">
      <div style={activity ? { height: activity } : undefined} className="grid">
        <SettingsCard className="overflow-hidden bg-[var(--surface-card)]">
          <SettingsCardTitle trailing={<PendingBar className="h-2.5 w-14" />}>
            Activity log
          </SettingsCardTitle>
          {Array.from({ length: ROWS }, (_, row) => (
            <div
              key={row}
              className="flex shrink-0 items-center gap-2.5 border-t border-[var(--border-hairline)] py-[9px] text-[12px]"
            >
              <span className="flex h-[1lh] min-w-0 flex-1 items-center">
                <PendingBar className="h-2.5 w-44" />
              </span>
              <PendingBar className="h-2.5 w-24" />
              <PendingBar className="h-2.5 w-10" />
            </div>
          ))}
        </SettingsCard>
      </div>
    </PendingRegion>
  );
}
