"use client";

import {
  useRef,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
} from "react";
import { MoreHorizontal } from "lucide-react";
import type { SavedViewRow } from "@/lib/data/saved-views-server";
import type { ProgramRole, WorkspaceKind } from "@/lib/workspace/types";
import { cn } from "@/lib/utils";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { ManageTileMenu } from "./manage-tile-menu";
import { RenameViewDialog } from "./rename-view-dialog";
import { SharedGlyph } from "./saved-views-band";
import { WallCard } from "./wall-card";
import type { DistanceUnit } from "@/lib/format/distance";
import type { Chart, Cut, VizBandZones, VizDot, VizResult } from "./viz-model";
import type { VizState } from "./viz-url";
import type { CourtSection } from "./court-sections";
import type { WallSummary } from "./wall-summary";

/** What a saved view's wall card is drawn from (`saved-views-band.tsx`). */
export interface SavedViewCardData {
  subjectName: string;
  /** The player switch's word for the subject. */
  playerLabel: string;
  cut: Cut;
  dots: VizDot[];
  /** How the court draws them, with the Zones court's figures (`WallCard`). */
  chart?: Chart;
  zones?: VizResult["zoneStats"];
  bandZones?: VizBandZones | null;
  /** Named even when `undefined` (counted off the dots, `CourtArt`): dots that
   *  travel bare cannot name the zones, and a card that forgot looked right. */
  sections: CourtSection[] | null | undefined;
  unit?: DistanceUnit;
  summary: WallSummary;
  href: string;
  state: VizState;
}

/**
 * A saved view the viewer may manage, on the Saved wall: the Default wall's
 * own card (`WallCard`) with a ⋯ over its court.
 *
 * At rest the card is the same link every wall card is, and the ⋯ is its
 * SIBLING, laid over the court's corner — never inside the anchor. A button
 * nested in a link cannot be told apart from the link on a click (Radix's
 * trigger ignores a prevented click, an unprevented one navigates), so the
 * two are separate elements stacked in one `relative` box. The ⋯ shows on
 * hover and on keyboard focus within the card, stays while its menu or the
 * rename dialog is open, and is always shown on touch (`touch:opacity-100`).
 *
 * In reorder mode (the menu's "Reorder…" row) the card is `WallCard
 * as="static"` — not a link — inside a wrapper that carries the drag and
 * ⌥-arrow handlers, and the ⋯ is gone: the mode is for moving cards only.
 *
 * The band owns every piece of state and every mutation; this component
 * draws and wires.
 */
export function ManageableSavedViewTile({
  view,
  data,
  reorderMode = false,
  hintId,
  workspaceKind,
  workspaceRole,
  isDragging = false,
  menuOpen,
  onMenuOpenChange,
  renameOpen,
  onRenameOpenChange,
  renamePool,
  onRename,
  onRegisterTileEl,
  onRegisterMenuTriggerEl,
  onStartRename,
  onDuplicate,
  onShare,
  onUnshare,
  onReorder,
  onDelete,
  onPointerDownTile,
  onPointerMoveTile,
  onPointerEndTile,
  onKeyDownTile,
}: {
  view: SavedViewRow;
  data: SavedViewCardData;
  /** Omitted (the season page, which has no reorder mode): always at rest. */
  reorderMode?: boolean;
  /** The reorder hint's id — a static card is `aria-describedby` it. */
  hintId?: string;
  workspaceKind: WorkspaceKind;
  workspaceRole: ProgramRole;
  isDragging?: boolean;
  menuOpen: boolean;
  onMenuOpenChange: (open: boolean) => void;
  renameOpen: boolean;
  onRenameOpenChange: (open: boolean) => void;
  /** Names the new one must not collide with (`savedViewNamePool`). */
  renamePool: readonly string[];
  onRename: (name: string) => void;
  onRegisterTileEl?: (el: HTMLDivElement | null) => void;
  onRegisterMenuTriggerEl?: (el: HTMLButtonElement | null) => void;
  onStartRename: () => void;
  onDuplicate: () => void;
  onShare: () => void;
  onUnshare: () => void;
  /** Enters reorder mode. Omitted, the menu has no "Reorder…" row. */
  onReorder?: () => void;
  onDelete: () => void;
  onPointerDownTile?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerMoveTile?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onPointerEndTile?: (e: ReactPointerEvent<HTMLDivElement>) => void;
  onKeyDownTile?: (e: ReactKeyboardEvent<HTMLDivElement>) => void;
}) {
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const adornment = view.shared ? <SharedGlyph /> : undefined;

  if (reorderMode) {
    return (
      <div
        ref={onRegisterTileEl}
        onPointerDown={onPointerDownTile}
        onPointerMove={onPointerMoveTile}
        onPointerUp={onPointerEndTile}
        onPointerCancel={onPointerEndTile}
        onKeyDown={onKeyDownTile}
        className={cn(
          "rounded-[var(--radius-card)]",
          isDragging && "relative z-10",
        )}
        style={
          isDragging
            ? {
                boxShadow: "var(--shadow-card-emphasis)",
                outline: "2px solid var(--blue)",
                outlineOffset: "-1px",
                cursor: "grabbing",
              }
            : { cursor: "grab" }
        }
      >
        <WallCard
          name={view.name}
          nameAdornment={adornment}
          playerName={data.subjectName}
          playerLabel={data.playerLabel}
          cut={data.cut}
          dots={data.dots}
          chart={data.chart}
          zones={data.zones}
          bandZones={data.bandZones}
          sections={data.sections}
          unit={data.unit}
          summary={data.summary}
          href={data.href}
          navigateState={data.state}
          as="static"
          ariaDescribedBy={hintId}
        />
      </div>
    );
  }

  const pinned = menuOpen || renameOpen;

  return (
    <div ref={onRegisterTileEl} className="group relative">
      <WallCard
        name={view.name}
        nameAdornment={adornment}
        playerName={data.subjectName}
        playerLabel={data.playerLabel}
        cut={data.cut}
        dots={data.dots}
        chart={data.chart}
        zones={data.zones}
        bandZones={data.bandZones}
        sections={data.sections}
        unit={data.unit}
        summary={data.summary}
        href={data.href}
        navigateState={data.state}
      />
      <div
        className={cn(
          "absolute top-[10px] right-[10px] transition-opacity duration-[var(--duration-hover)] motion-reduce:transition-none",
          pinned
            ? "opacity-100"
            : "opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 touch:opacity-100",
        )}
      >
        <ChromeTooltip label="View options" align="end" hidden={pinned}>
          <span className="inline-flex">
            <ManageTileMenu
              viewName={view.name}
              view={view}
              workspaceKind={workspaceKind}
              role={workspaceRole}
              open={menuOpen}
              onOpenChange={onMenuOpenChange}
              onRename={onStartRename}
              onDuplicate={onDuplicate}
              onShare={onShare}
              onUnshare={onUnshare}
              onReorder={onReorder}
              onDelete={onDelete}
              trigger={
                <button
                  type="button"
                  ref={(el) => {
                    triggerRef.current = el;
                    onRegisterMenuTriggerEl?.(el);
                  }}
                  aria-label={`Manage "${view.name}"`}
                  aria-haspopup="menu"
                  aria-expanded={menuOpen}
                  className="flex size-7 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-white transition-colors duration-[var(--duration-hover)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none touch:hit-area"
                  style={{ backgroundColor: "rgba(13,13,13,.72)" }}
                >
                  <MoreHorizontal
                    className="size-3.5"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </button>
              }
            />
          </span>
        </ChromeTooltip>
      </div>
      <RenameViewDialog
        open={renameOpen}
        onOpenChange={onRenameOpenChange}
        anchorRef={triggerRef}
        currentName={view.name}
        poolNames={renamePool}
        shared={view.shared}
        onRename={onRename}
        align="end"
      />
    </div>
  );
}
