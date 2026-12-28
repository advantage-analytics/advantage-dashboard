"use client";

import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import {
  homeCardView,
  planStandingFor,
  plansApplyTo,
} from "@/lib/billing/plan-copy";
import { utcToday } from "@/lib/data/match-day";
import { isProgramStaff } from "@/lib/workspace/types";
import { PilotCardWords, PlanCardWords } from "./pilot-card";
import { StartCards } from "./start-cards";
import { startCardsFor } from "./start-cards-for";

/**
 * The pilot or plan card while its hours load, exactly as tall as the card.
 *
 * How tall that is depends on its words: a figure or a sentence at display
 * size, a line under it or none, wrapped at the rail's width. The workspace
 * already decides nearly all of them, so they are laid out here unseen under
 * the bar. What only the reads know is taken as the common case: nothing used,
 * no extra hours, a Free account's one free match still unused.
 */
export function PilotPending() {
  const { active } = useWorkspace();
  const standing = planStandingFor(active);
  const common = {
    usedSeconds: 0,
    capSeconds: standing.capSeconds,
    analyzed: 0,
  };
  return (
    <PendingRegion
      label="pilot"
      className="h-full"
      innerClassName="grid h-full min-h-[214px]"
    >
      <PendingBar className="col-start-1 row-start-1 h-auto w-full rounded-[var(--radius-card)]" />
      <div className="@container invisible col-start-1 row-start-1 flex min-w-0 overflow-hidden">
        {plansApplyTo(active) ? (
          <PlanCardWords
            view={homeCardView({
              ...common,
              standing,
              owner: active.name,
              programId: active.id,
              today: utcToday(),
              freeMatchOpen: true,
              canManage: isProgramStaff(active),
            })}
          />
        ) : (
          <PilotCardWords {...common} eyebrow={active.name} />
        )}
      </div>
    </PendingRegion>
  );
}

/** The action cards on a route's loading screen: nothing in them is read. */
export function HomeStartCards() {
  const { active } = useWorkspace();
  return <StartCards cards={startCardsFor(active)} />;
}
