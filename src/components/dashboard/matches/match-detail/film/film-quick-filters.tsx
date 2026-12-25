"use client";

import { useFilmReadOnly } from "./film-read-only";
import { memo, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  ChevronUp,
  SlidersHorizontal,
} from "lucide-react";

import type { MatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import type { PlayerSide } from "@/components/dashboard/matches/match-detail/match-filters/model";
import {
  FloatMenu,
  FloatMenuCaption,
  FloatMenuDivider,
  FloatMenuItem,
  FloatMenuNote,
} from "@/components/ui/float-menu";
import { Kbd, KeyLegend } from "@/components/ui/kbd";
import { cn } from "@/lib/utils";

import {
  FilmDarkMenu,
  FilmDarkMenuDivider,
  FilmDarkMenuItem,
  FilmDarkMenuLabel,
  FilmDarkMenuNote,
} from "./film-dark-menu";
import {
  filmDrawerName,
  filmListActive,
  filmListName,
  hasPlaylist,
  lastNameOf,
  QUICK_SHOW_LABEL,
  quickShow,
  withQuickShow,
  type FilmListFilters,
  type QuickShow,
} from "./film-list-filters";

/**
 * The three filters you reach for mid-rally (handoff F4), anchored to the
 * panel's Filters trigger. Quick choices apply on click — they are one tap —
 * and the last row opens the advanced filters (the report's 340px drawer, or
 * the room drawer's own column). Filters drive the arrow keys as well as the
 * list.
 *
 * Since T7 the rows write the layers they belong to (`film-list-filters.ts`):
 * "Break points" is the shared Score › Breakpoint, "{You}/{Opp} serving" the
 * shared Serve › Player — so a pick here is a pick the Statistics tab shows
 * too — and "Saved only" is the Film-only saved toggle, never a match filter.
 */
export const FilmQuickFilters = memo(function FilmQuickFilters({
  filmFilters,
  sides,
  onOpenAdvanced,
  triggerRef,
  tone,
}: {
  filmFilters: FilmListFilters;
  sides: MatchSides;
  /** Absent = no "Advanced filters…" row. */
  onOpenAdvanced?: () => void;
  /**
   * The light trigger's element, for the filters drawer to hand focus back
   * to when it closes (`useFilterRail().registerTrigger`).
   */
  triggerRef?: (element: HTMLButtonElement | null) => void;
  /** "dark" is the fullscreen film's menu; "light" is the in-shell list's. */
  tone: "light" | "dark";
}) {
  const [open, setOpen] = useState(false);
  const readOnly = useFilmReadOnly();

  const { shared, setShared, setSavedOnly } = filmFilters;
  const show = quickShow(filmFilters);
  const active = filmListActive(filmFilters);
  // An open playlist is named by the trigger (board 3), filtered or not, so
  // its glyph is lit as a cut's is.
  const lit = active || hasPlaylist(filmFilters);
  const youName = lastNameOf(sides.you.name);
  const oppName = lastNameOf(sides.opp.name);

  const pickShow = (next: QuickShow) => {
    setShared(withQuickShow(shared, next));
    setSavedOnly(next === "saved");
    setOpen(false);
  };

  const pickServer = (server: PlayerSide | null) => {
    setShared({ ...shared, server });
    setOpen(false);
  };

  const clearAll = () => {
    filmFilters.clearAll();
    setOpen(false);
  };

  // Row content shared between the light (FloatMenuItem) and dark
  // (FilmDarkMenuItem) renderings below — same label/chosen/onSelect, a
  // different item component per tone.
  // Score moments run common to rare. Each says which points it counts,
  // since "pressure" and "set & match" are this app's words, not the scorer's.
  const showChoices: { show: QuickShow; description?: string }[] = [
    { show: "all" },
    { show: "pressure", description: "At 30–30, 30–40, 40–30, deuce or ad" },
    { show: "break", description: "Could break serve" },
    { show: "setMatch", description: "Could decide a set or the match" },
    ...(readOnly ? [] : [{ show: "saved" as const }]),
  ];
  const showPointsRows = showChoices.map(({ show: choice, description }) => ({
    label: QUICK_SHOW_LABEL[choice],
    description,
    chosen: show === choice,
    onSelect: () => pickShow(choice),
  }));
  const serveRows = [
    {
      label: "Either",
      chosen: shared.server === null,
      onSelect: () => pickServer(null),
    },
    {
      label: `${youName} serving`,
      chosen: shared.server === "you",
      onSelect: () => pickServer("you"),
    },
    {
      label: `${oppName} serving`,
      chosen: shared.server === "opponent",
      onSelect: () => pickServer("opponent"),
    },
  ];

  if (tone === "light") {
    return (
      <FloatMenu
        open={open}
        onOpenChange={setOpen}
        label="Point filters"
        width={284}
        align="start"
        sideOffset={6}
        className="rounded-[var(--radius-dropdown)] [box-shadow:var(--shadow-dropdown)]!"
        trigger={
          <button
            ref={triggerRef}
            type="button"
            data-tour="point-filters"
            aria-expanded={open}
            className={cn(
              "inline-flex h-7 min-w-0 cursor-pointer items-center gap-2 rounded-[var(--radius-element)] px-2 text-[12px] font-medium text-[var(--ink-900)] transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
              open && "bg-[var(--surface-subtle)]",
            )}
          >
            <SlidersHorizontal
              className="h-[13px] w-[13px] shrink-0"
              style={{
                color: lit ? "var(--blue)" : "var(--ink-600)",
              }}
              strokeWidth={1.5}
              aria-hidden="true"
            />
            {/* A playlist's name can run to 60 characters: it ends in an
                ellipsis rather than pushing the count out of the header. */}
            <span className="min-w-0 truncate">
              {filmListName(filmFilters, { you: youName, opponent: oppName })}
            </span>
            {open ? (
              <ChevronUp
                className="h-3 w-3 shrink-0 text-[var(--ink-400)]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            ) : (
              <ChevronDown
                className="h-3 w-3 shrink-0 text-[var(--ink-400)]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            )}
          </button>
        }
      >
        <FloatMenuCaption>Show points</FloatMenuCaption>
        {showPointsRows.map((row, i) => (
          <FloatMenuItem key={i} {...row} />
        ))}
        <FloatMenuDivider />
        <FloatMenuCaption>Serve</FloatMenuCaption>
        {serveRows.map((row, i) => (
          <FloatMenuItem key={i} {...row} />
        ))}
        {active ? (
          <>
            <FloatMenuDivider />
            <FloatMenuItem label="Clear all filters" onSelect={clearAll} />
          </>
        ) : null}
        {onOpenAdvanced ? (
          <>
            <FloatMenuDivider />
            <FloatMenuItem
              label="Advanced filters…"
              trailing={
                <ChevronRight
                  className="h-3 w-3 text-[var(--ink-400)]"
                  strokeWidth={1.8}
                />
              }
              onSelect={() => {
                setOpen(false);
                onOpenAdvanced();
              }}
            />
          </>
        ) : null}
        <FloatMenuNote>
          <StepKeys /> step through these points only.
        </FloatMenuNote>
      </FloatMenu>
    );
  }

  return (
    <FilmDarkMenu
      open={open}
      onOpenChange={setOpen}
      label="Point filters"
      trigger={
        <button
          type="button"
          aria-expanded={open}
          className={cn(
            "mb-[7px] inline-flex h-[26px] min-w-0 cursor-pointer items-center gap-1.5 rounded-[var(--radius-element)] px-2 text-[12px] transition-colors duration-[var(--duration-hover)] hover:bg-white/[0.08] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
            open ? "bg-white/10 text-white" : "text-[var(--on-dark)]",
          )}
        >
          <span className="min-w-0 truncate">
            {filmDrawerName(filmFilters)}
          </span>
          <ChevronDown
            className="h-[11px] w-[11px] shrink-0 text-[var(--on-dark-muted)]"
            strokeWidth={1.6}
            aria-hidden="true"
          />
        </button>
      }
    >
      <FilmDarkMenuLabel>Show points</FilmDarkMenuLabel>
      {showPointsRows.map((row, i) => (
        <FilmDarkMenuItem key={i} {...row} />
      ))}
      <FilmDarkMenuDivider />
      <FilmDarkMenuLabel>Serve</FilmDarkMenuLabel>
      {serveRows.map((row, i) => (
        <FilmDarkMenuItem key={i} {...row} />
      ))}
      {active ? (
        <>
          <FilmDarkMenuDivider />
          <FilmDarkMenuItem label="Clear all filters" onSelect={clearAll} />
        </>
      ) : null}
      {onOpenAdvanced ? (
        <>
          <FilmDarkMenuDivider />
          <FilmDarkMenuItem
            label="Advanced filters…"
            trailing={
              <ChevronRight
                className="h-3 w-3 text-[var(--on-dark-muted)]"
                strokeWidth={1.8}
                aria-hidden="true"
              />
            }
            onSelect={() => {
              setOpen(false);
              onOpenAdvanced();
            }}
          />
        </>
      ) : null}
      <FilmDarkMenuNote>
        <StepKeys dark /> step through these points only.
      </FilmDarkMenuNote>
    </FilmDarkMenu>
  );
});

/** The two arrow keys as our keycaps, sized to sit in the menu's note. */
function StepKeys({ dark = false }: { dark?: boolean }) {
  return (
    <span className="mr-0.5 inline-flex gap-1 align-[-2px]">
      {["←", "→"].map((key) => (
        <Kbd
          key={key}
          size="sm"
          className={cn(
            "px-0",
            dark &&
              "border-white/[0.12] bg-white/[0.08] text-white/80 shadow-none",
          )}
        >
          <KeyLegend className="size-2.5">{key}</KeyLegend>
        </Kbd>
      ))}
    </span>
  );
}
