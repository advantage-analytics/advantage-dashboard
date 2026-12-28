"use client";

import { useEffect } from "react";
import {
  isCount,
  rememberShape,
  useRecalledShape,
  useRememberShape,
} from "@/components/dashboard/loading/shape-memory";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { askGroupSizes } from "./ask-earlier";

/**
 * What Ask last drew in this workspace, for its skeleton: how many earlier
 * questions sat under each heading of the rail, whether its foot was a meter,
 * and how wide each suggested question was. Widths, not words: a suggestion
 * names an opponent, and the row only has to wrap where the real one does.
 */
interface AskRailShape {
  /** Questions per heading: pinned, then by month. Empty: none asked. */
  groups: number[];
  /** `lines`: two lines and no meter, where no limit is counted down. */
  foot: "meter" | "lines" | "none";
}

export type AskScopeKind = "personal" | "team";

/** More than any screen holds; the rail scrolls past it. */
const MAX_ROWS = 24;

const isWidths = (value: unknown): value is number[] =>
  Array.isArray(value) && value.length <= 8 && value.every(isCount);

function isRailShape(value: unknown): value is AskRailShape {
  const shape = value as AskRailShape | null;
  return (
    !!shape &&
    Array.isArray(shape.groups) &&
    shape.groups.length <= MOST_GROUPS &&
    shape.groups.every(isCount) &&
    (shape.foot === "meter" || shape.foot === "lines" || shape.foot === "none")
  );
}

const railSurface = (kind: AskScopeKind) => `ask:rail:${kind}`;
const starterSurface = (kind: AskScopeKind) => `ask:starters:${kind}`;

/** A first visit's suggestions: four, two to a line. */
const DEFAULT_STARTERS: readonly number[] = [260, 260, 250, 250];

export function useRecalledAskShape(kind: AskScopeKind, workspaceId: string) {
  return {
    rail: useRecalledShape(railSurface(kind), workspaceId, isRailShape),
    starters:
      useRecalledShape(starterSurface(kind), workspaceId, isWidths) ??
      DEFAULT_STARTERS,
  };
}

/** More headings than the rail's rows could fall under. */
const MOST_GROUPS = 40;

const RAIL_CLOSED = "ask:rail-closed";
const DEVICE = "device";

const isClosed = (value: unknown): value is boolean =>
  typeof value === "boolean";

/** Whether this device keeps the rail closed (`AskRail`). */
export function useRecalledRailClosed(): boolean {
  return useRecalledShape(RAIL_CLOSED, DEVICE, isClosed) ?? false;
}

export function useRememberRailClosed(closed: boolean): void {
  useRememberShape(RAIL_CLOSED, DEVICE, closed);
}

/** The first `MAX_ROWS` rows, under the headings they fall under. */
function shownRows(groups: readonly number[]): number[] {
  const shown: number[] = [];
  let left = MAX_ROWS;
  for (const count of groups) {
    const rows = Math.min(count, left);
    if (rows > 0) shown.push(rows);
    left -= rows;
  }
  return shown;
}

/** Teaches the skeleton. Rendered beside the loaded page; draws nothing. */
export function RememberAskShape({
  kind,
  conversations,
  quota,
}: {
  kind: AskScopeKind;
  conversations: Parameters<typeof askGroupSizes>[0];
  quota: { cap: number | null } | null;
}) {
  const { active } = useWorkspace();
  const workspaceId = active.id;
  useRememberShape(railSurface(kind), workspaceId, {
    groups: shownRows(askGroupSizes(conversations, active.timeZone)),
    foot: !quota ? "none" : quota.cap === null ? "lines" : "meter",
  } satisfies AskRailShape);
  useEffect(() => {
    // An open conversation shows no suggestions: what was known stays known.
    const intro = document.querySelector("[data-ask-intro]");
    if (!intro) return;
    const widths = [...intro.querySelectorAll(":scope > ul > li")].map((item) =>
      Math.ceil(item.getBoundingClientRect().width),
    );
    rememberShape(starterSurface(kind), workspaceId, widths);
  }, [kind, workspaceId]);
  return null;
}
