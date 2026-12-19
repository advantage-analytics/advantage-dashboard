"use client";

import {
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Grid2x2,
  Minimize,
  MoreVertical,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  RotateCw,
  SkipBack,
  SkipForward,
  StickyNote,
  Timer,
  TimerOff,
  Volume2,
  VolumeOff,
} from "lucide-react";

import { useState } from "react";

import { formatClock } from "@/components/dashboard/matches/match-detail/format-clock";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { cn } from "@/lib/utils";

import { FilmDarkMenu, FilmDarkMenuItem } from "./film-dark-menu";
import { RepeatOff } from "./film-glyphs";
import { FilmTrack } from "./film-track";
import type { TrackSegment } from "./film-timeline";
import { useFilmReadOnly } from "./film-read-only";

/** Playback rates the speed control cycles through. */
export const PLAYBACK_RATES = [0.5, 1, 1.5, 2] as const;

/**
 * On touch every control here takes `touch:hit-area` — a 44px tap area round
 * a glyph that keeps its size — and the rows spread out so neighbouring areas
 * do not overlap (chrome.md, "Touch"). A mouse sees none of it.
 */
const GLYPH =
  "block h-[15px] w-[15px] cursor-pointer rounded-[2px] text-[var(--on-dark-strong)] transition-opacity duration-[var(--duration-hover)] hover:opacity-100 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none touch:hit-area";

/** The two 14px point chevrons in the title row. */
const CHEVRON =
  "block h-3.5 w-3.5 shrink-0 cursor-pointer rounded-[2px] text-[var(--on-dark)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none touch:hit-area";

/**
 * An icon-only control: `aria-label` plus the design system's dark tooltip
 * (`ChromeTooltip`, the one every icon-only control in the shell answers
 * hover with), always — with the key that does the same thing where there
 * is one.
 *
 * Nothing here takes `disabled`. In the room every control stays operable and
 * a control with nothing to do simply does nothing — a greyed-out chevron over
 * a film that is still playing reads as breakage, and the only inert control
 * on the bar is "More", which is `aria-disabled` because it is drawn but not
 * yet defined.
 */
function Glyph({
  label,
  shortcut,
  pressed,
  className,
  onClick,
  children,
}: {
  label: string;
  shortcut?: string;
  pressed?: boolean;
  /** Colour overrides — the court glyph dims itself rather than resting. */
  className?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <ChromeTooltip label={label} shortcut={shortcut} side="top">
      <button
        type="button"
        aria-label={label}
        aria-pressed={pressed}
        onClick={onClick}
        className={cn(GLYPH, pressed && "text-white", className)}
      >
        {children}
      </button>
    </ChromeTooltip>
  );
}

/** The controls a host can leave off the bar (see `hide`). */
export type FilmTransportControl =
  "saved" | "court" | "exit" | "more" | "title";

export interface FilmTransportProps {
  /** Extra classes on the block — the room passes its pointer-events state. */
  className?: string;
  title: string;
  subtitle: string | null;
  /** 1-based position of the playing point in the walked sequence, and its size. */
  position: { index: number; total: number } | null;
  segments: TrackSegment[];
  duration: number;
  currentTime: number;
  playing: boolean;
  muted: boolean;
  rate: number;
  looping: boolean;
  skippingDeadTime: boolean;
  /** Whether the playing point is bookmarked; null when no point is playing. */
  saved: boolean | null;
  canStep: boolean;
  /** Whether the mini court is drawn over the film. */
  courtOn: boolean;
  /**
   * The room's own credential for the lane's frame preview (handoff T4): the
   * same `url` and `generation` the room's video plays, so a credential swap
   * moves the preview with it. The lane draws the 256×144 room size.
   */
  previewSource: { url: string | null; generation: number };
  onSeek: (seconds: number) => void;
  /**
   * Move the playhead by `delta` seconds — the room's Shift+← / Shift+→. With
   * it, a touch screen (no keyboard) gets back/forward 5s glyphs; a mouse
   * never sees them, since it has the keys.
   */
  onSeekBy?: (delta: number) => void;
  onTogglePlay: () => void;
  onStep: (direction: -1 | 1) => void;
  /** Absent on a read-only report: the Save glyph is then not drawn. */
  onToggleSaved?: () => void;
  onToggleSkipDeadTime: () => void;
  onCycleRate: () => void;
  onToggleLoop: () => void;
  /**
   * The key Loop's tooltip names. Default L, the room's; the labelling
   * console's player loops on ⇧L, since its L marks a let.
   */
  loopShortcut?: string;
  /**
   * The key Skip dead time's tooltip names. Default D, the room's; the
   * labelling console's player takes ⇧D, since its D marks a drop shot.
   */
  skipDeadShortcut?: string;
  onToggleMute: () => void;
  onToggleCourt: () => void;
  /** Whether a point's staff note is drawn over the film. */
  notesOn?: boolean;
  /**
   * Absent where the room loads no notes (a read-only report, outside the
   * match's workspace, the labelling console): the switch is then not drawn.
   */
  onToggleNotes?: () => void;
  onExit: () => void;
  /** Clean match (prototype): the More menu's item, where cleaning can start. */
  onCleanMatch?: () => void;
  /** Take back the last saved cleaning; absent with none to take back. */
  onUndoSave?: () => void;
  /**
   * Controls to leave off the bar. Default none — the room draws all of them.
   * The admin labelling console's player has no bookmarks, a court panel of
   * its own, its own way out of full screen and no use for an inert "More".
   */
  hide?: readonly FilmTransportControl[];
  /**
   * The film cannot play yet: the whole block is `inert` and dimmed. Default
   * false — the room never does this (see `Glyph`). The labelling console's
   * player sets it while its frame is still loading.
   */
  disabled?: boolean;
}

/**
 * The bottom block of the fullscreen frame (handoff F1): title row, the
 * set-by-set track, then the control row. Every glyph is 15px at 85%
 * white 18px apart (26px on touch); Save point fills once the point is saved, and nothing
 * else is filled. Text shadows are
 * off — the scrim under this block carries the contrast.
 *
 * Every toggle reads its state the same way here and in the tab's player
 * (`film-player.tsx`): the plain glyph when on, Lucide's slashed variant when
 * off — `TimerOff`, `VolumeOff`, and `RepeatOff` from `film-glyphs.tsx` for
 * the one the library lacks. Labels follow: "Loop this point — on/off",
 * "Skip dead time — on/off", "Sound — on/off", "Show the court — on/off",
 * "Show notes — on/off".
 *
 * Each control's tooltip carries the key that does the same thing, which is
 * why the room needs no shortcut overlay: space · ← · → · S · D · L · M · C ·
 * N · < · > · Esc.
 */
export function FilmTransport(p: FilmTransportProps) {
  // Nothing on the bar is disabled, so the controls that need something to
  // act on carry the check themselves: with no walkable sequence a chevron
  // is a no-op, and before the playhead has reached its first point the
  // bookmark has nothing to save (`saved` is null only there — after that it
  // tracks the last point REACHED, so the control still works in the dead
  // time after a rally, which is when it is reached for).
  const stepBack = () => {
    if (p.canStep) p.onStep(-1);
  };
  const stepOn = () => {
    if (p.canStep) p.onStep(1);
  };
  const toggleSaved = () => {
    if (p.saved !== null) p.onToggleSaved?.();
  };

  // A shared link's reader has no bookmarks to keep (`film-read-only.ts`).
  const readOnly = useFilmReadOnly();
  const shown = (control: FilmTransportControl) =>
    !p.hide?.includes(control) && !(control === "saved" && readOnly);

  return (
    <div
      inert={p.disabled || undefined}
      className={cn(
        // `@container`: the room's drawer narrows this block, and the touch
        // spacing below only spreads out where the row has the width for it.
        // On touch the rows sit 14px apart: the lane's 44px strip reaches 14px
        // past its 16px row and must not land on the glyphs either side.
        "@container absolute inset-x-0 bottom-0 flex flex-col gap-[9px] px-6 pb-3.5 touch:gap-3.5",
        p.disabled && "opacity-45",
        p.className,
      )}
    >
      <div className="flex items-end gap-3 pb-px">
        <div
          className={cn(
            "flex min-w-0 flex-col gap-0.5",
            // The phone room drops the title while a panel or the court is
            // up, so the point position keeps one line (`PHONE_ROOM`).
            !shown("title") && "hidden",
          )}
        >
          <span className="truncate text-[12px] font-medium text-white">
            {p.title}
          </span>
          {p.subtitle && (
            <span className="truncate text-[10px] text-[var(--on-dark-muted)]">
              {p.subtitle}
            </span>
          )}
        </div>
        <div className="flex-1" />
        <div
          className="flex items-center gap-3.5"
          style={{ textShadow: "0 1px 4px rgba(0,0,0,0.8)" }}
        >
          {p.position && (
            <span className="mono text-[9px] tracking-[1.4px] text-[var(--on-dark-muted)] uppercase">
              Point {p.position.index} / {p.position.total}
            </span>
          )}
          <ChromeTooltip label="Previous point" shortcut="←" side="top">
            <button
              type="button"
              aria-label="Previous point"
              onClick={stepBack}
              className={CHEVRON}
            >
              <ChevronLeft
                className="h-3.5 w-3.5"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </button>
          </ChromeTooltip>
          <ChromeTooltip label="Next point" shortcut="→" side="top">
            <button
              type="button"
              aria-label="Next point"
              onClick={stepOn}
              className={CHEVRON}
            >
              <ChevronRight
                className="h-3.5 w-3.5"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </button>
          </ChromeTooltip>
        </div>
      </div>

      <FilmTrack
        segments={p.segments}
        duration={p.duration}
        currentTime={p.currentTime}
        onSeek={p.onSeek}
        preview={{ ...p.previewSource, size: "room" }}
      />

      {/* Touch: a 44px row the glyphs' tap areas fill exactly, and 26px
          between glyphs (from 18px) wherever the row is wide enough that
          nothing crowds off it — /design/ipad, section 5. */}
      <div className="flex h-10 items-center gap-[18px] touch:h-11 touch:@min-[640px]:gap-[26px]">
        <Glyph
          label={p.playing ? "Pause" : "Play"}
          shortcut="space"
          onClick={p.onTogglePlay}
        >
          {p.playing ? (
            <Pause
              className="h-full w-full"
              strokeWidth={1.6}
              fill="currentColor"
              aria-hidden="true"
            />
          ) : (
            <Play
              className="h-full w-full"
              strokeWidth={1.6}
              fill="currentColor"
              aria-hidden="true"
            />
          )}
        </Glyph>
        <Glyph label="Previous point" shortcut="←" onClick={stepBack}>
          <SkipBack
            className="h-full w-full"
            strokeWidth={1.6}
            fill="currentColor"
            aria-hidden="true"
          />
        </Glyph>
        <Glyph label="Next point" shortcut="→" onClick={stepOn}>
          <SkipForward
            className="h-full w-full"
            strokeWidth={1.6}
            fill="currentColor"
            aria-hidden="true"
          />
        </Glyph>
        {/* Touch only: without a keyboard, Shift+← / Shift+→ have no other
            way in. */}
        {p.onSeekBy && (
          <>
            <Glyph
              label="Back 5 seconds"
              shortcut="⇧←"
              className="hidden touch:block"
              onClick={() => p.onSeekBy?.(-5)}
            >
              <RotateCcw
                className="h-full w-full"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </Glyph>
            <Glyph
              label="Forward 5 seconds"
              shortcut="⇧→"
              className="hidden touch:block"
              onClick={() => p.onSeekBy?.(5)}
            >
              <RotateCw
                className="h-full w-full"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </Glyph>
          </>
        )}
        {/* Opening (R11): nothing is measured yet, so the slot reads one dash
            rather than the false precision of "0:00 / 0:00". */}
        <span className="mono tabular text-[11px] text-[var(--on-dark)]">
          {p.duration > 0
            ? `${formatClock(p.currentTime)} / ${formatClock(p.duration)}`
            : "—"}
        </span>

        <div className="flex-1" />

        {shown("saved") && p.onToggleSaved && (
          <Glyph
            label={p.saved ? "Saved — remove bookmark" : "Save point"}
            shortcut="S"
            pressed={p.saved === true}
            onClick={toggleSaved}
          >
            <Bookmark
              className="h-full w-full"
              strokeWidth={1.6}
              fill={p.saved ? "currentColor" : "none"}
              aria-hidden="true"
            />
          </Glyph>
        )}

        <Glyph
          label={
            p.skippingDeadTime ? "Skip dead time — on" : "Skip dead time — off"
          }
          shortcut={p.skipDeadShortcut ?? "D"}
          pressed={p.skippingDeadTime}
          onClick={p.onToggleSkipDeadTime}
        >
          {p.skippingDeadTime ? (
            <Timer
              className="h-full w-full"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          ) : (
            <TimerOff
              className="h-full w-full"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          )}
        </Glyph>

        <ChromeTooltip
          label={`Playback speed, ${p.rate}×`}
          shortcut="< >"
          side="top"
        >
          <button
            type="button"
            aria-label={`Playback speed, ${p.rate}×`}
            // Called with no argument on purpose: the room's handler takes an
            // optional direction, and a bare `onClick={p.onCycleRate}` would
            // hand it the click event.
            onClick={() => p.onCycleRate()}
            className="mono cursor-pointer rounded-[2px] text-[11px] font-medium text-[var(--on-dark-strong)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none touch:hit-area"
          >
            {p.rate}×
          </button>
        </ChromeTooltip>

        <Glyph
          label={p.looping ? "Loop this point — on" : "Loop this point — off"}
          shortcut={p.loopShortcut ?? "L"}
          pressed={p.looping}
          onClick={p.onToggleLoop}
        >
          {p.looping ? (
            <Repeat
              className="h-full w-full"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          ) : (
            <RepeatOff
              className="h-full w-full"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          )}
        </Glyph>

        <Glyph
          label={p.muted ? "Sound — off" : "Sound — on"}
          shortcut="M"
          pressed={!p.muted}
          onClick={p.onToggleMute}
        >
          {p.muted ? (
            <VolumeOff
              className="h-full w-full"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          ) : (
            <Volume2
              className="h-full w-full"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          )}
        </Glyph>

        {/* A readout, not a surface: the court's own toggle. Off dims the
            glyph to 45% — the state is in the label, and this is the one
            control the frame colours rather than filling. */}
        {shown("court") && (
          <Glyph
            label={p.courtOn ? "Show the court — on" : "Show the court — off"}
            shortcut="C"
            pressed={p.courtOn}
            className={p.courtOn ? "text-white" : "text-[var(--on-dark-muted)]"}
            onClick={p.onToggleCourt}
          >
            <Grid2x2
              className="h-full w-full"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          </Glyph>
        )}

        {/* The note's own switch, beside the court's and coloured the same
            way: on is white, off dims to --on-dark-muted. Remembered as the
            court is (`film-room-prefs.ts`). */}
        {p.onToggleNotes && (
          <Glyph
            label={p.notesOn ? "Show notes — on" : "Show notes — off"}
            shortcut="N"
            pressed={Boolean(p.notesOn)}
            className={p.notesOn ? "text-white" : "text-[var(--on-dark-muted)]"}
            onClick={p.onToggleNotes}
          >
            <StickyNote
              className="h-full w-full"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          </Glyph>
        )}

        {shown("exit") && (
          <Glyph label="Exit fullscreen" shortcut="Esc" onClick={p.onExit}>
            <Minimize
              className="h-full w-full"
              strokeWidth={1.6}
              aria-hidden="true"
            />
          </Glyph>
        )}

        {/* Clean match (prototype) is its one item, for whoever may clean.
            Otherwise it is still drawn on the handoff and defined nowhere:
            inert, and says so. */}
        {shown("more") && p.onCleanMatch ? (
          <MoreMenu onCleanMatch={p.onCleanMatch} onUndoSave={p.onUndoSave} />
        ) : shown("more") ? (
          <ChromeTooltip label="More" detail="Not wired up yet" side="top">
            <button
              type="button"
              aria-disabled="true"
              aria-label="More — not available yet"
              className="block h-[15px] w-[15px] cursor-default rounded-[2px] text-[var(--on-dark-strong)] opacity-45 focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none touch:hit-area"
            >
              <MoreVertical
                className="h-full w-full"
                strokeWidth={1.6}
                aria-hidden="true"
              />
            </button>
          </ChromeTooltip>
        ) : null}
      </div>
    </div>
  );
}

/** The transport's More menu, where it has something to offer. */
function MoreMenu({
  onCleanMatch,
  onUndoSave,
}: {
  onCleanMatch: () => void;
  onUndoSave?: () => void;
}) {
  const [open, setOpen] = useState(false);
  // Asked once more in the menu: the room is fullscreen, where a browser
  // dialog does not show.
  const [sure, setSure] = useState(false);
  return (
    <FilmDarkMenu
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) setSure(false);
      }}
      label="More"
      width={220}
      trigger={
        <button
          type="button"
          aria-label="More"
          data-film-more=""
          className="block h-[15px] w-[15px] cursor-pointer rounded-[2px] text-[var(--on-dark-strong)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none touch:hit-area"
        >
          <MoreVertical
            className="h-full w-full"
            strokeWidth={1.6}
            aria-hidden="true"
          />
        </button>
      }
    >
      <FilmDarkMenuItem
        label="Clean match"
        onSelect={() => {
          setOpen(false);
          onCleanMatch();
        }}
      />
      {onUndoSave ? (
        <FilmDarkMenuItem
          label={sure ? "Yes, undo last save" : "Undo last save"}
          description={
            sure ? "This can't be taken back" : "The match as it was before it"
          }
          onSelect={
            sure
              ? () => {
                  setOpen(false);
                  setSure(false);
                  onUndoSave();
                }
              : () => setSure(true)
          }
        />
      ) : null}
    </FilmDarkMenu>
  );
}
