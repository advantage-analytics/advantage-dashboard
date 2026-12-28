"use client";

import { Layers, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";

import {
  DARK_READOUT_CLASS,
  DARK_READOUT_STYLE,
} from "@/components/dashboard/matches/match-detail/chart-tooltip";
import { handOf } from "@/components/dashboard/matches/match-detail/match-filters/model";
import { useMatchFilters } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import type { Hand } from "@/components/dashboard/matches/match-detail/match-filters/shot-geometry";
import { cn } from "@/lib/utils";

import { Scaled } from "./scaled";
import {
  FILM_CARD,
  COURT_LENGTH_M,
  MARK_FADE_TRANSITION,
  MARK_IN_ANIMATION,
  OPP,
  OUT,
  ROOM_COURT,
  YOU,
  courtPercent,
  readoutPlacement,
  type CourtFrame,
  type CourtMark,
} from "./film-court";
import { useCourtMorph } from "./film-court-morph";
import { UNMEASURED, shotLabel, shotRowCells } from "./film-shots";
import type { CornerDrag } from "./use-corner-drag";

/**
 * The mini court over the film (handoff H2 §C2, frame `C2-FilmCourt.html`).
 *
 * ── Why this file is not `film-court.tsx` ───────────────────────────────────
 *
 * The spec pairs `FilmCourt` with the pure `film-court.ts` and names this file
 * `film-court.tsx`. That pair cannot ship: `film-court` would be the repo's
 * only `.ts`/`.tsx` basename collision, and the two toolchains break the tie in
 * OPPOSITE directions. TypeScript tries `.ts` first, so
 * `import { FilmCourt } from "./film-court"` fails to typecheck — the
 * component would be unimportable. Next resolves `.tsx` first
 * (`resolveExtensions`, and webpack-config.js's own list), so the import below
 * would resolve this file to ITSELF and `YOU` / `OPP` / `OUT` would not exist
 * at link time. Renaming the new file is the only fix that leaves T1's landed
 * module, the tsconfig and `next.config.ts` alone. The exported component is
 * still `FilmCourt`, which is what every call site names.
 *
 * Presentational and nothing else: it fetches no data, reads no context and
 * never asks who "you" is — `FilmRoom` owns the store, maps the shots through
 * the pure `film-court.ts` geometry and passes the marks and the two names
 * down (guardrails §4). This file only draws them.
 *
 * It is a READOUT, not a control. It is a sibling of the `<video>`, never a
 * child, so a click on a mark cannot reach the film underneath and no
 * `stopPropagation` is needed; the points drawer never displaces this card.
 *
 * It moves, though — "I should be able to move the court visual like the
 * scorecard" (author, 2026-09-22), reversing R6's "the board is the only
 * movable object". The mechanic is the board's own (`use-corner-drag.ts`) and
 * the room owns the wrapper it moves; this file contributes only the handle.
 * The WHOLE card is grabbable, the way the whole board is — "moving the court
 * should be as easy as moving the scorecard" (author, 2026-09-22, after a
 * first cut that grabbed by the 20px header row alone). Every mark and both
 * header glyphs are buttons, and a press that starts on one of them is that
 * button's, never a grab: pointer capture on the card would re-target the
 * click away from the button, so the mark would stop seeking. Every mark is
 * a seek target and is keyboard-reachable in shot order, which the DOM order
 * of the buttons gives.
 *
 * Point mode is the rally as it happens — a donut where the ball was struck,
 * a filled dot where it landed, both fading out two shots later. Match mode
 * plots bounces only, smaller and flat. `none` is the between-points state:
 * the lines stay, the marks go, and the card says so in words rather than
 * vanishing (R7 — it is not an empty state and does not animate out).
 */

/** The three things the card can be showing. */
export type FilmCourtMode = "point" | "match" | "none";

/**
 * Point-mode marks belong to the point already playing; match-mode marks carry
 * the point they came from, which is what `onSelectMark` seeks into.
 */
export type FilmCourtMark = CourtMark & { pointId?: string };

export interface FilmCourtProps {
  mode: FilmCourtMode;
  /** Ignored under `mode="none"`, which names itself. */
  title: string;
  caption: string;
  /** Drawn in the order given — the order the shots were hit. */
  marks: readonly FilmCourtMark[];
  youName: string;
  opponentName: string;
  /** False while the chrome is collapsed: the header glyphs go, the card stays. */
  controls: boolean;
  /**
   * Point mode and match mode, swapped. Absent where there is one mode only
   * (cleaning reads a shot at a time), and the header draws no switch.
   */
  onSwapMode?: () => void;
  /**
   * The point-mode legend's two words. Cleaning says "Hit" and "Lands", the
   * words under its pointer; absent, "Contact" and "Bounce".
   */
  legend?: { contact: string; bounce: string };
  onHide: () => void;
  onSelectMark: (mark: FilmCourtMark) => void;
  /**
   * Anything that draws inside the court box on top of the lines and the
   * marks, under the readout. Nothing fills it today — the moving ball that
   * did was removed (author decision, 2026-09-22) — and the slot is kept
   * because the card knows nothing about what goes in it: it takes an element
   * already built, so this file gains no clock, no paths and no second
   * geometry. Absent, the box's markup is exactly what it was.
   */
  overlay?: React.ReactNode;
  /**
   * Anything that changes whenever the film seeks. An open readout describes a
   * moment, so it closes the instant the film moves to another one.
   */
  seekKey: number | string;
  /**
   * Which side of the room this card is docked on, straight through to
   * {@link readoutPlacement}. Absent in point mode, where the card sits
   * centred and the mark's own half decides the readout's side.
   */
  dock?: "left" | "right";
  /**
   * The pointer half of `useCornerDrag`, for the whole card. Absent wherever
   * the card is not movable, and then it is an ordinary readout.
   */
  handleProps?: CornerDrag["handleProps"];
  /** The card is under the pointer right now: it shows `cursor-grabbing`. */
  grabbing?: boolean;
  /**
   * The card's size against its pinned box (`Scaled`: a transform in a box
   * the scaled size, so what the room measures and places shrinks with it).
   * The phone room draws it at 0.55 under its 64% board (`PHONE_ROOM`).
   */
  scale?: number;
  /**
   * The drawing of the court. Absent, the room's own; Check match passes its
   * taller one (`CLEAN_COURT`), and its marks must be on the same frame.
   */
  frame?: CourtFrame;
}

/** The live bounce's ring. */
const RING = "0 0 0 1px rgba(255,255,255,0.85)";

/**
 * The court's lines are solid, and their layer is see-through as one: each
 * see-through by itself, they showed brighter wherever two crossed. On the
 * card's ground these come to white at 24%, 34% and 60%.
 */
const LINES_OPACITY = 0.6;
const LINE = "rgb(110,110,110)";
const OUTER_LINE = "rgb(150,150,150)";
const NET_LINE = "#FFFFFF";
const SURFACE = "rgba(214,228,249,0.07)";

const MUTED = "rgba(255,255,255,0.6)";
const READOUT_LINE = "rgba(255,255,255,0.64)";

/** Solid ink, faded whole, for the same reason as the lines. */
const HEADER_ICON = { width: 11, height: 11, color: "#FFFFFF", opacity: 0.64 };

/** A guide behind the baseline, and its distance. */
const GUIDE_LINE = "rgba(255,255,255,0.2)";
const GUIDE_TEXT = "rgba(255,255,255,0.6)";

/**
 * The card's drawn box. `courtSlot` (`board-position.ts`) places the card in
 * the board's column, and for a bottom corner it needs the card's height
 * BEFORE the card exists — so the height is pinned on the section below rather
 * than left to the content, and the room positions from this constant instead
 * of measuring. 168 is the frame's width; the height is 8 padding + the 20px
 * header + 7 + the 227px court + 7 + the legend row + 8 padding.
 */
export const filmCourtSize = (frame: CourtFrame) => ({
  width: frame.width + FILM_CARD.around.width,
  height: frame.height + FILM_CARD.around.height,
});
export const FILM_COURT_SIZE = filmCourtSize(ROOM_COURT);
/** The readout clears the court box by 18px on whichever side it hangs. */
const READOUT_GAP = 18;

const colourOf = (mark: FilmCourtMark) =>
  mark.role === "out" ? OUT : mark.role === "you" ? YOU : OPP;

/** One mark is at most one contact and one bounce, so this is unique. */
const keyOf = (mark: FilmCourtMark) => `${mark.shotId}:${mark.kind}`;

/**
 * The readout's three lines, built from the shot's own fields through the
 * same helpers the "Current point" widget uses — so an unmeasured
 * placement or result prints {@link UNMEASURED} and never a `0`, which would
 * be a different claim about the match.
 */
function readoutLines(
  mark: FilmCourtMark,
  playerName: string,
  hand: Hand | null,
) {
  const cells = shotRowCells(mark.shot, mark.order, playerName, null, hand);
  return {
    // No speed: a single camera cannot measure it accurately, so it is never
    // shown (the data stays in `shots.speed_mph`).
    title: shotLabel(mark.shot),
    who: `${cells.player} · Shot ${mark.order} of ${mark.rallyShots}`,
    where: `${cells.placement} · ${cells.result.toLowerCase()}`,
  };
}

/**
 * A place on the room's court, percent of its box, moved to the same place on
 * another frame's. The lines below are written as the room's court has them.
 */
function placer({ box }: CourtFrame) {
  const from = ROOM_COURT.box;
  const map = (v: number, a: number, b: number, c: number, d: number) =>
    `${c + ((v - a) / (b - a)) * (d - c)}%`;
  return {
    x: (v: number) => map(v, from.left, from.right, box.left, box.right),
    y: (v: number) => map(v, from.top, from.bottom, box.top, box.bottom),
  };
}

/** A court line: everything but the marks and the readout. */
function Line({ style }: { style: React.CSSProperties }) {
  return <div aria-hidden="true" className="absolute" style={style} />;
}

function LegendKey({
  label,
  background,
  border,
}: {
  label: string;
  background: string;
  border?: string;
}) {
  return (
    <span
      className="inline-flex min-w-0 items-center gap-1"
      style={{ fontSize: 9.5, color: MUTED }}
    >
      <span
        aria-hidden="true"
        className="box-border shrink-0"
        style={{
          width: 6,
          height: 6,
          borderRadius: "var(--radius-pill)",
          background,
          border,
        }}
      />
      <span className="truncate">{label}</span>
    </span>
  );
}

/**
 * A 20px header glyph. Under a collapsed chrome both of them go to opacity 0
 * and out of the tab order, and the card keeps its box — nothing reflows.
 */
function HeaderButton({
  label,
  hidden,
  onClick,
  children,
}: {
  label: string;
  hidden: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      aria-hidden={hidden || undefined}
      tabIndex={hidden ? -1 : undefined}
      onClick={onClick}
      className="inline-flex h-5 w-5 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-cell)] transition-opacity duration-[var(--duration-hover)] hover:bg-white/[0.08] touch:hit-area"
      style={{ opacity: hidden ? 0 : 1 }}
    >
      {children}
    </button>
  );
}

export function FilmCourt({
  mode,
  title,
  caption,
  marks,
  youName,
  opponentName,
  controls,
  onSwapMode,
  legend,
  onHide,
  onSelectMark,
  overlay,
  seekKey,
  dock,
  handleProps,
  grabbing,
  scale,
  frame = ROOM_COURT,
}: FilmCourtProps) {
  const at = placer(frame);
  const cardSize = filmCourtSize(frame);
  const readoutGap = frame.width + READOUT_GAP;
  const { plateRef, courtRef, endRef, footRef, noteRef, leaving } =
    useCourtMorph(frame, scale);
  // One readout at a time — and the open one remembers the seek it belongs
  // to. A seek moves the film to another moment, so whatever the readout was
  // explaining is no longer on screen: the moment `seekKey` changes the stored
  // key stops matching and the readout is gone. Derived rather than cleared in
  // an effect, which would set state on every seek and cascade a second render
  // four times a second while the film runs.
  const [opened, setOpened] = useState<{
    key: string;
    seekKey: FilmCourtProps["seekKey"];
    /** Opened by a finger's tap rather than a hover or focus. */
    byTouch?: boolean;
  } | null>(null);
  const openKey = opened && opened.seekKey === seekKey ? opened.key : null;
  // The hands the Direction filter uses, so the readout's placement matches
  // the row the filter kept (Inside Out, not Crosscourt).
  const { context: filterContext } = useMatchFilters();
  const show = (key: string, byTouch?: boolean) =>
    setOpened({ key, seekKey, byTouch });

  // A finger has no hover, and the click that seeks closes the readout with
  // the seek — so on touch the first tap on a mark opens its readout and a
  // second tap on the same mark seeks (chrome.md, "Touch": a readout answers
  // a tap and stays until a tap outside). `pressRef` is the pointer type of
  // the press the next click belongs to.
  const pressRef = useRef<string>("mouse");
  const touchOpen = opened?.byTouch === true && openKey !== null;
  useEffect(() => {
    if (!touchOpen) return;
    const close = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.("[data-shot-id]")) return;
      setOpened(null);
    };
    document.addEventListener("pointerdown", close, true);
    return () => document.removeEventListener("pointerdown", close, true);
  }, [touchOpen]);

  const drawn = mode === "none" ? [] : marks;
  const heading = mode === "none" ? "Next point" : title;
  const footNote = mode === "none" ? "Not started" : caption;
  const isMatch = mode === "match";
  const hidden = controls === false;
  const size = isMatch ? 4.5 : 7;

  const open = drawn.find((mark) => keyOf(mark) === openKey) ?? null;
  const openLines = open
    ? readoutLines(
        open,
        open.hitter === "you" ? youName : opponentName,
        handOf(open.shot.isPlayer1, filterContext),
      )
    : null;
  const openAt = open ? readoutPlacement(open.x, open.y, dock) : null;

  return (
    <Scaled scale={scale}>
      <section
        aria-label="Shot placement"
        {...handleProps}
        data-film-court-handle={handleProps ? "" : undefined}
        // A press that lands on a mark or on either header glyph is that
        // button's. Capturing the pointer on the card would move the click off
        // the button it started on, so a mark would stop seeking and "Hide the
        // court" would stop hiding the court. Everything else on the card —
        // the heading, the court drawing between the marks, the foot note,
        // the padding — is a grab, the way the whole board is.
        onPointerDown={(e) => {
          if ((e.target as HTMLElement).closest("button")) return;
          handleProps?.onPointerDown(e);
        }}
        className={cn(
          "relative isolate box-border flex flex-col items-center",
          handleProps &&
            cn(
              "touch-none select-none",
              grabbing ? "cursor-grabbing" : "cursor-grab",
            ),
        )}
        style={{
          width: cardSize.width,
          height: cardSize.height,
          gap: FILM_CARD.gap,
          padding: FILM_CARD.pad,
          fontFamily: "var(--font-sans)",
        }}
      >
        {/* The card's ground, apart from what stands on it: it is what grows
            and shrinks as the drawing changes (`film-court-morph.ts`). */}
        <span
          ref={plateRef}
          aria-hidden="true"
          className="pointer-events-none absolute top-0 left-0 -z-10 size-full"
          style={{
            borderRadius: "var(--radius-element)",
            background: "rgba(13,13,13,0.8)",
            boxShadow: "var(--shadow-dropdown)",
          }}
        />
        <div
          className="flex w-full items-center"
          style={{ height: FILM_CARD.header, gap: 4, paddingLeft: 2 }}
        >
          <span
            className="min-w-0 truncate"
            style={{ fontSize: 10.5, fontWeight: 500, color: "#FFFFFF" }}
          >
            {heading}
          </span>
          <div className="flex-1" />
          <div ref={endRef} className="flex items-center gap-1">
            {onSwapMode ? (
              <HeaderButton
                label={
                  isMatch ? "Show this point only" : "Show the whole match"
                }
                hidden={hidden}
                onClick={onSwapMode}
              >
                <Layers
                  aria-hidden="true"
                  strokeWidth={1.6}
                  style={HEADER_ICON}
                />
              </HeaderButton>
            ) : null}
            <HeaderButton
              label="Hide the court"
              hidden={hidden}
              onClick={onHide}
            >
              <X aria-hidden="true" strokeWidth={1.6} style={HEADER_ICON} />
            </HeaderButton>
          </div>
        </div>

        {/* `shrink-0`: the card's height is pinned (see FILM_COURT_SIZE), so the
          court box must never be the thing that gives if the rows around it
          measure a pixel taller than the constant allows for. */}
        <div
          ref={courtRef}
          className="relative shrink-0"
          style={{ width: frame.width, height: frame.height }}
        >
          {/* The court's ground, then in one layer the singles tramlines, the
              two service boxes and their centre line, the doubles court round
              them, and the net across the middle. */}
          <Line
            style={{
              left: at.x(6),
              right: at.x(6),
              top: at.y(3),
              bottom: at.y(3),
              background: SURFACE,
            }}
          />
          <div
            aria-hidden="true"
            className="absolute inset-0"
            style={{ opacity: LINES_OPACITY }}
          >
            {[17, 83].map((x) => (
              <Line
                key={x}
                style={{
                  left: at.x(x),
                  top: at.y(3),
                  bottom: at.y(3),
                  width: 1,
                  background: LINE,
                }}
              />
            ))}
            {[24.7, 75.3].map((y) => (
              <Line
                key={y}
                style={{
                  left: at.x(17),
                  right: at.x(17),
                  top: at.y(y),
                  height: 1,
                  background: LINE,
                }}
              />
            ))}
            <Line
              style={{
                left: at.x(50),
                top: at.y(24.7),
                bottom: at.y(24.7),
                width: 1,
                background: LINE,
              }}
            />
            <Line
              style={{
                left: at.x(6),
                right: at.x(6),
                top: at.y(3),
                bottom: at.y(3),
                border: `1px solid ${OUTER_LINE}`,
              }}
            />
            <Line
              style={{
                left: at.x(2),
                right: at.x(2),
                top: at.y(50),
                height: 1,
                background: NET_LINE,
              }}
            />
          </div>

          {/* How far back is how far: a line at each whole distance behind
              the baselines, named at its left end. */}
          {[...frame.guides, ...leaving].flatMap((m) =>
            [-m, COURT_LENGTH_M + m].map((y) => (
              <div
                key={y}
                aria-hidden="true"
                data-court-guide={m}
                data-leaving={leaving.includes(m) ? "" : undefined}
                className="pointer-events-none absolute inset-x-0 flex h-0 items-center gap-1"
                style={{
                  top: `${courtPercent(0, y, true, frame.box).y}%`,
                  fontSize: 9,
                  color: GUIDE_TEXT,
                }}
              >
                {m} m
                <span
                  className="h-0 flex-1 border-t border-dashed"
                  style={{ borderColor: GUIDE_LINE }}
                />
              </div>
            )),
          )}

          {drawn.map((mark) => {
            const colour = colourOf(mark);
            const contact = mark.kind === "contact";
            const lines = readoutLines(
              mark,
              mark.hitter === "you" ? youName : opponentName,
              handOf(mark.shot.isPlayer1, filterContext),
            );
            return (
              <button
                key={keyOf(mark)}
                type="button"
                data-shot-id={mark.shotId}
                aria-label={`${lines.title} · ${lines.who} · ${lines.where} — ${mark.kind}`}
                onPointerDown={(e) => {
                  pressRef.current = e.pointerType;
                }}
                // A touch "enters" on press and "leaves" on lift; both are the
                // tap's, handled in `onClick` below.
                onPointerEnter={(e) => {
                  if (e.pointerType !== "touch") show(keyOf(mark));
                }}
                onPointerLeave={(e) => {
                  if (e.pointerType !== "touch") setOpened(null);
                }}
                // Some touch browsers focus a tapped button before its click;
                // that tap's readout belongs to `onClick`, or it would act at once.
                onFocus={() => {
                  if (pressRef.current !== "touch") show(keyOf(mark));
                }}
                onBlur={() => {
                  if (!opened?.byTouch) setOpened(null);
                }}
                onClick={() => {
                  const key = keyOf(mark);
                  const byTouch = pressRef.current === "touch";
                  // A later Enter on a focused mark is a keyboard click.
                  pressRef.current = "mouse";
                  if (byTouch && openKey !== key) {
                    show(key, true);
                    return;
                  }
                  onSelectMark(mark);
                }}
                // A point's few marks take 44px to a finger; the match view's
                // hundreds of 4.5px dots would only bury each other's areas.
                className={cn(
                  "absolute box-border cursor-pointer",
                  !isMatch && "touch:hit-area",
                )}
                style={{
                  left: `${mark.x}%`,
                  top: `${mark.y}%`,
                  width: size,
                  height: size,
                  opacity: mark.opacity,
                  transform: "translate(-50%,-50%)",
                  borderRadius: "var(--radius-pill)",
                  // A contact is the hollow donut, a bounce the filled dot.
                  border:
                    !isMatch && contact ? `1px solid ${colour}` : undefined,
                  background: contact && !isMatch ? "transparent" : colour,
                  boxShadow: mark.live && !isMatch ? RING : undefined,
                  transition: MARK_FADE_TRANSITION,
                  animation: isMatch ? undefined : MARK_IN_ANIMATION,
                }}
              />
            );
          })}

          {overlay}

          {open && openLines && openAt ? (
            <div
              role="tooltip"
              className={cn(
                "pointer-events-none absolute z-[3] flex flex-col whitespace-nowrap",
                DARK_READOUT_CLASS,
              )}
              style={{
                width: 168,
                gap: 3,
                padding: "10px 12px",
                top: `${openAt.top}%`,
                left: openAt.side === "right" ? readoutGap : undefined,
                right: openAt.side === "left" ? readoutGap : undefined,
                ...DARK_READOUT_STYLE,
              }}
            >
              <span
                className="truncate"
                style={{ fontSize: 12, fontWeight: 500, color: "#FFFFFF" }}
              >
                {openLines.title}
              </span>
              <span
                className="truncate"
                style={{ fontSize: 11, color: READOUT_LINE }}
              >
                {openLines.who}
              </span>
              <span
                className="truncate"
                style={{ fontSize: 11, color: READOUT_LINE }}
              >
                {openLines.where}
              </span>
            </div>
          ) : null}
        </div>

        <div
          ref={footRef}
          className="flex w-full items-center"
          // 6px apart and nothing between: the words and a two-figure count
          // fit the compact card's 148px whole.
          style={{ gap: 6, padding: "1px 2px 0" }}
        >
          {/* With no marks on the court there is nothing for a key to say. */}
          {mode === "none" ? null : isMatch ? (
            <>
              <LegendKey label={youName} background={YOU} />
              <LegendKey label={opponentName} background={OPP} />
            </>
          ) : (
            <>
              <LegendKey
                label={legend?.contact ?? "Contact"}
                background="transparent"
                border="1px solid rgba(255,255,255,0.65)"
              />
              <LegendKey
                label={legend?.bounce ?? "Bounce"}
                background="rgba(255,255,255,0.75)"
              />
            </>
          )}
          {footNote ? (
            <span
              ref={noteRef}
              // The room's own note holds its width, as it always has; a
              // caller's legend (cleaning) is kept whole and the note gives.
              className={cn(
                "mono tabular ml-auto",
                legend ? "min-w-0 truncate" : "shrink-0",
              )}
              style={{ fontSize: 9.5, color: "var(--on-dark-muted)" }}
            >
              {footNote}
            </span>
          ) : null}
        </div>
      </section>
    </Scaled>
  );
}
