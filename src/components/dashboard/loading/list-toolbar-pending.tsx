"use client";

import { LifecycleChips } from "@/components/dashboard/matches/lifecycle-chips";
import { ALL_PLAYERS } from "@/components/dashboard/matches/player-picker";
import {
  CutPickerHairline,
  CutPickerPill,
} from "@/components/dashboard/shared/cut-picker";
import { Chip } from "@/components/dashboard/schedule/static/chip";
import {
  FilterTrigger,
  SortTrigger,
} from "@/components/dashboard/shared/list-toolbar-trigger";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { isProgramStaff } from "@/lib/workspace/types";

const noop = () => {};

export function MatchesToolbarPending({
  scope,
}: {
  scope: "personal" | "team";
}) {
  // The same pills the loaded list draws: Scouting is program staff's alone.
  const { active } = useWorkspace();
  return (
    <div
      inert
      aria-hidden="true"
      className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2"
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <LifecycleChips
          active="all"
          onSelect={noop}
          showScouting={isProgramStaff(active)}
        />
        {scope === "team" && (
          <>
            <CutPickerHairline />
            <CutPickerPill label={ALL_PLAYERS} picked={false} />
          </>
        )}
      </div>
      <div className="flex items-center gap-2">
        <FilterTrigger />
        <SortTrigger>Newest first</SortTrigger>
      </div>
    </div>
  );
}

export function ScheduleToolbarPending() {
  return (
    <div inert aria-hidden="true" className="flex items-center gap-2">
      {["All", "Upcoming", "Completed"].map((label) => (
        <Chip
          key={label}
          label={label}
          active={label === "All"}
          onClick={noop}
        />
      ))}
      <div className="flex-1" />
      <FilterTrigger />
      <SortTrigger>Newest first</SortTrigger>
    </div>
  );
}
