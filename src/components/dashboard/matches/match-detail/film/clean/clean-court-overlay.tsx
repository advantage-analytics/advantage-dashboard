"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";

import { cn } from "@/lib/utils";
import type { MatchShot } from "@/lib/data/match-points-server";
import { BASELINE_M } from "@/lib/services/splitstep/derivation/court";

import {
  COURT_BOX,
  courtPercent,
  fromCourtPercent,
  toCourtPercent,
  type CourtBox,
} from "../film-court";
import {
  EDGE_PX,
  behindBaseline,
  carryMark,
  keepDepth,
  markDistance,
} from "./clean-court-drag";
import {
  cleanCallOf,
  courtClickEnd,
  otherEnd,
  type CourtPoint,
} from "./clean-edits";

/**
 * Clean match (prototype): the court card's overlay in clean mode, drawn to
 * the "Distilled" board. It sits on the card's court box
 * (`FilmCourtProps.overlay`), so its percent coordinates are the marks' own,
 * and in clean mode it is the card's only marks: every shot of the point, the
 * selected one lit (ring = where it was hit, dot = where it landed, red when
 * called out or in the net), the others at 40%, each landing numbered, and a
 * dashed ghost where a moved mark started.
 *
 * Click empty court on the hitter's own half = where the shot was hit; on
 * the other half = where it landed (`courtClickEnd`), and the pointer shows
 * which before the click. Holding Shift asks for the other one, and what the
 * pointer shows changes with the key, moved or not: over a mark too, which
 * Shift does not pick up, so the hit and the landing can share a spot. Shift
 * pressed while the button is down swaps what is being placed. The ring and the dot
 * can each be dragged, and go as far as the pointer did (`carryMark`): one
 * deeper than the drawing sits on its edge with its distance beside it, and
 * keeps that depth when it is moved sideways. One change per release, so each
 * is one Undo step. The press never reaches the card, whose own handlers
 * would drag the whole card to a corner (`useCornerDrag`).
 */
const GRAB_PX = 10;
/** How near the net line a press counts as on the net. */
const NET_PX = 6;
/** A press on a mark that travels less than this is a click: nothing moves. */
const SLOP_PX = 3;
/** How far a mark held on the edge is pulled before it comes in off it. */
const PULL_PX = 8;
const YOU = "#60A5FA";
const OPP = "#94A3B8";
const RED = "#FF6478";

/** Four short lines around the shape, leaving its middle clear. */
const AIM = "M0-13V-9M0 9V13M-13 0H-9M9 0H13";

/**
 * The console's pointer (`replaces`): the mark a click would place, a ring for
 * the hit and a dot for the landing, with four short lines to aim by. The
 * user's pick over the system's plus, which sat on top of the shape
 * (2026-12-31).
 */
function AimPointer({ end, colour }: { end: End; colour: string }) {
  return (
    <svg
      data-clean-court-pointer={end}
      viewBox="-15 -15 30 30"
      fill="none"
      className="absolute -mt-[15px] -ml-[15px] size-[30px] max-w-none"
    >
      <path d={AIM} stroke="rgba(0,0,0,0.6)" strokeWidth={3} />
      <path d={AIM} stroke="#fff" strokeWidth={1.25} />
      <circle
        r={5}
        stroke="rgba(0,0,0,0.6)"
        strokeWidth={end === "contact" ? 4 : 2}
      />
      {end === "contact" ? (
        <circle r={5} stroke={colour} strokeWidth={2} />
      ) : (
        <circle r={5} fill={colour} />
      )}
    </svg>
  );
}

/** A few words beside a mark or the pointer. */
const LABEL =
  "pointer-events-none absolute rounded-[3px] bg-black/70 px-1 text-[9px] leading-[13px] whitespace-nowrap text-white";
/** On the side that has the room for them. */
const beside = (x: number, by = 9) => (x > 60 ? { right: by } : { left: by });

type End = "contact" | "landing";
type Pct = { x: number; y: number };

export function CleanCourtOverlay({
  shots,
  hitterFar,
  originals,
  selectedId,
  target = "landing",
  youIsPlayer1,
  youLow,
  box = COURT_BOX,
  replaces = false,
  missOf,
  onPlace,
  onNet,
}: {
  /** The point's shots as edited. */
  shots: readonly MatchShot[];
  /** The selected shot's hitter is past the net (`hitterFarAt`); null: unknown. */
  hitterFar: boolean | null;
  /** The same shots as the analysis read them, for the ghosts. */
  originals: ReadonlyMap<string, MatchShot>;
  selectedId: string | null;
  /** What a click places when the point says nothing of where anyone stands. */
  target?: "contact" | "landing";
  youIsPlayer1: boolean;
  /** The court's orientation for this point, as `pointMarks` chose it. */
  youLow: boolean;
  /** Where the lines sit in the card's drawing (`CourtFrame.box`). */
  box?: CourtBox;
  /**
   * Every click places, on top of a mark too, and no mark is picked up: the
   * analysts' console (the user, 2026-12-27).
   */
  replaces?: boolean;
  /**
   * How far past its line a landing at `at` misses ("0.4 m long"), said beside
   * the pointer. Null, or absent: how far behind the baseline it is.
   */
  missOf?: (at: CourtPoint) => string | null;
  onPlace: (shotId: string, end: End, at: CourtPoint) => void;
  /**
   * A click on the net: the shot went into it, `x` metres across the court.
   * Absent, the net is court like any other.
   */
  onNet?: (shotId: string, x: number) => void;
}) {
  const boxRef = useRef<HTMLDivElement>(null);
  const [drag, setDrag] = useState<{
    end: End;
    at: Pct;
    /**
     * A mark picked up: where it really is, where it was pressed, and its
     * depth in metres before the move (`keepDepth`).
     */
    mark?: { from: Pct; press: Pct; moved: boolean; was: number };
    /** Pressed on the net: released there, the shot went into it. */
    net?: boolean;
  } | null>(null);
  const [near, setNear] = useState<End | null>(null);
  const [hover, setHover] = useState<{
    at: Pct;
    /** Shift is held: the other end. */
    flip?: boolean;
    net?: boolean;
    /** Just clicked, not moved since: drawn without its word. */
    still?: boolean;
  } | null>(null);
  // Where the net is drawn, and how near a click counts as on it.
  const netY = toCourtPercent(0, BASELINE_M, true, box).y;
  const onNetLine = (p: Pct, rect: DOMRect) =>
    onNet !== undefined && (Math.abs(p.y - netY) / 100) * rect.height <= NET_PX;
  const netMark = (p: Pct) => ({
    end: "landing" as const,
    at: { x: p.x, y: netY },
    net: true,
  });
  /** What a click at `p` would do: read again for whichever shot is selected. */
  const hoverAt = (p: Pct, rect: DOMRect, shift: boolean) =>
    !shift && onNetLine(p, rect)
      ? { at: { x: p.x, y: netY }, net: true }
      : { at: p, flip: shift };
  const selected = shots.find((s) => s.id === selectedId) ?? null;
  // The far end is drawn at the top when you are low, else at the bottom.
  const hitterTop =
    selected === null || hitterFar === null ? null : hitterFar === youLow;
  const endAt = (p: Pct, flip: boolean): End =>
    courtClickEnd(p.y < 50, hitterTop, flip, target);

  const metresOf = (s: MatchShot, end: End) => {
    const x = end === "contact" ? s.contactX : s.landingX;
    const y = end === "contact" ? s.contactY : s.landingY;
    return x == null || y == null ? null : { x, y };
  };
  const pctOf = (s: MatchShot, end: End): Pct | null => {
    const m = metresOf(s, end);
    return m && toCourtPercent(m.x, m.y, youLow, box);
  };
  /** Where a mark dragged to `p` would be saved. */
  const placedAt = (p: Pct, was: number | null): CourtPoint => {
    const m = fromCourtPercent(p.x, p.y, youLow, box);
    return { x: m.x, y: keepDepth(m.y, was) };
  };
  const at = (s: MatchShot, end: End) =>
    s === selected && drag?.end === end ? drag.at : pctOf(s, end);

  const pointer = (e: PointerEvent) => {
    const rect = boxRef.current!.getBoundingClientRect();
    return {
      at: {
        x: ((e.clientX - rect.left) / rect.width) * 100,
        y: ((e.clientY - rect.top) / rect.height) * 100,
      },
      rect,
    };
  };
  const nearOf = (p: Pct, rect: DOMRect, shift: boolean): End | null => {
    if (!selected || shift || replaces) return null;
    const d = (q: Pct | null) =>
      q === null ? Infinity : markDistance(q, p, rect);
    const dh = d(pctOf(selected, "contact"));
    const dl = d(pctOf(selected, "landing"));
    if (dh <= GRAB_PX && dh <= dl) return "contact";
    if (dl <= GRAB_PX) return "landing";
    return null;
  };

  /** Where the pointer last was over the court; null once it has left. */
  const lastAt = useRef<Pct | null>(null);
  /** The pointer over the court, no button down: what a click would do. */
  const look = (p: Pct, rect: DOMRect, shift: boolean) => {
    const grab = nearOf(p, rect, shift);
    setNear(grab);
    // Over empty court: what a click here would place.
    setHover(grab !== null || !selected ? null : hoverAt(p, rect, shift));
  };
  const onShift = (down: boolean) => {
    const p = lastAt.current;
    if (p === null || !boxRef.current) return;
    if (!drag) return look(p, boxRef.current.getBoundingClientRect(), down);
    // A press takes the key as it was then: letting go of Shift a moment
    // before the button changes nothing, pressing it swaps the two.
    if (drag.mark || !down) return;
    setDrag(
      drag.net
        ? { end: endAt(p, true), at: p }
        : { ...drag, end: otherEnd(drag.end) },
    );
  };
  const latestShift = useRef(onShift);
  useEffect(() => {
    latestShift.current = onShift;
  });
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Shift" && !e.repeat) {
        latestShift.current(e.type === "keydown");
      }
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
    };
  }, []);

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !selected) return;
    e.stopPropagation();
    e.preventDefault();
    const { at: p, rect } = pointer(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    lastAt.current = p;
    setHover(null);
    const grab = nearOf(p, rect, e.shiftKey);
    const held = grab && metresOf(selected, grab);
    if (grab && held) {
      const from = courtPercent(held.x, held.y, youLow, box);
      const mark = { from, press: p, moved: false, was: held.y };
      setDrag({ end: grab, at: from, mark });
      return;
    }
    setDrag(
      // Shift places on the net's line as on any other court: a volley met
      // at the net is a hit, not a ball into it.
      !e.shiftKey && onNetLine(p, rect)
        ? netMark(p)
        : { end: endAt(p, e.shiftKey), at: p },
    );
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const { at: p, rect } = pointer(e);
    lastAt.current = p;
    if (drag?.mark) {
      const { from, press } = drag.mark;
      const by = { x: p.x - press.x, y: p.y - press.y };
      const moved =
        drag.mark.moved ||
        Math.hypot((by.x / 100) * rect.width, (by.y / 100) * rect.height) >
          SLOP_PX;
      if (!moved) return;
      const pull = {
        x: (PULL_PX / rect.width) * 100,
        y: (PULL_PX / rect.height) * 100,
      };
      setDrag({
        ...drag,
        at: carryMark(from, by, pull),
        mark: { ...drag.mark, moved: true },
      });
      return;
    }
    if (drag) {
      // Whether it is still the net is asked where it is let go: a press
      // that drifts off the line and back is the same click.
      setDrag({ ...drag, at: p });
      return;
    }
    look(p, rect, e.shiftKey);
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag || !selected) return;
    e.stopPropagation();
    const { at: p, rect } = pointer(e);
    setDrag(null);
    // The system pointer is hidden, so the shape stays where it was clicked.
    // A press let go off the court has left it.
    if (replaces && p.x >= 0 && p.x <= 100 && p.y >= 0 && p.y <= 100) {
      setHover({ ...hoverAt(p, rect, e.shiftKey), still: true });
    }
    if (drag.mark) {
      if (!drag.mark.moved) return;
      onPlace(selected.id, drag.end, placedAt(drag.at, drag.mark.was));
      return;
    }
    if (drag.net && onNet && !e.shiftKey && onNetLine(p, rect)) {
      onNet(selected.id, fromCourtPercent(p.x, netY, youLow, box).x);
      return;
    }
    // A net press let go as a placement (Shift, or off the line) is what a
    // click there places, not the landing the press stood for.
    const end = drag.net ? endAt(p, e.shiftKey) : drag.end;
    onPlace(selected.id, end, placedAt(p, null));
  };

  /** On the drawing, whole: a mark past its edge is held just inside. */
  const inside = (v: number) =>
    `clamp(${EDGE_PX}px, ${v}%, calc(100% - ${EDGE_PX}px))`;
  const dot = (p: Pct, size: number) => ({
    left: inside(p.x),
    top: inside(p.y),
    width: size,
    height: size,
    marginLeft: -size / 2,
    marginTop: -size / 2,
  });
  /** The end's word, with how far behind the baseline it is. */
  const words = (end: End, at: CourtPoint) => {
    const name = end === "contact" ? "Hit" : "Lands";
    const miss = end === "landing" ? missOf?.(at) : null;
    if (miss) return `${name} ${miss}`;
    const back = behindBaseline(at.y);
    return back === null ? name : `${name} ${back.toFixed(1)} m`;
  };
  /** Said beside a mark while it is held, and for one off the drawing. */
  const labelOf = (s: MatchShot, end: End): string | null => {
    if (s !== selected) return null;
    if (drag?.mark && drag.end === end) {
      return words(end, placedAt(drag.at, drag.mark.was));
    }
    const m = metresOf(s, end);
    if (!m) return null;
    const { y } = courtPercent(m.x, m.y, youLow, box);
    const back = behindBaseline(m.y);
    return back !== null && (y < 0 || y > 100) ? `${back.toFixed(1)} m` : null;
  };
  const hoverEnd: End | null =
    hover && (hover.net ? "landing" : endAt(hover.at, hover.flip === true));
  const ink = selected?.isPlayer1 === youIsPlayer1 ? YOU : OPP;
  const selHit = selected ? at(selected, "contact") : null;
  const selLand = selected ? at(selected, "landing") : null;

  return (
    <div
      ref={boxRef}
      data-clean-court=""
      aria-label={`Court: click the hitter's half to place the hit, the other half to place the landing, the net for a shot into it; hold Shift to place the other one instead, on the net line too${replaces ? "" : "; drag a mark to move it"}`}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerLeave={() => {
        lastAt.current = null;
        setNear(null);
        setHover(null);
      }}
      onPointerCancel={() => setDrag(null)}
      className="absolute inset-0 z-[2] touch-none select-none"
      style={{
        cursor: replaces
          ? // Drawn by `AimPointer`, or by the mark while the button is down.
            hover || drag
            ? "none"
            : "crosshair"
          : drag
            ? "grabbing"
            : near
              ? "grab"
              : "crosshair",
      }}
    >
      {selHit && selLand && (
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 size-full"
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
        >
          <line
            x1={selHit.x}
            y1={selHit.y}
            x2={selLand.x}
            y2={selLand.y}
            stroke="rgba(255,255,255,0.55)"
            strokeWidth={1}
            strokeDasharray="3 3"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
      )}
      {shots.map((s) => {
        const o = originals.get(s.id);
        const ghosts: Pct[] = [];
        if (o) {
          for (const end of ["contact", "landing"] as const) {
            const was = pctOf(o, end);
            const now = at(s, end);
            if (was && (!now || was.x !== now.x || was.y !== now.y)) {
              ghosts.push(was);
            }
          }
        }
        return ghosts.map((g, i) => (
          <span
            key={`${s.id}-ghost-${i}`}
            aria-hidden="true"
            className="pointer-events-none absolute box-border rounded-full border border-dashed border-white/65"
            style={dot(g, 11)}
          />
        ));
      })}
      {shots.map((s) => {
        const lit = s === selected;
        const colour = s.isPlayer1 === youIsPlayer1 ? YOU : OPP;
        const call = cleanCallOf(s.result);
        const hit = at(s, "contact");
        const land = at(s, "landing");
        const landLabel = labelOf(s, "landing");
        const label = (p: Pct, text: string) => (
          <span
            data-court-label=""
            className="pointer-events-none absolute"
            style={{ left: inside(p.x), top: inside(p.y) }}
          >
            <span className={cn(LABEL, "top-[-7px]")} style={beside(p.x)}>
              {text}
            </span>
          </span>
        );
        const hitLabel = labelOf(s, "contact");
        return (
          <span key={s.id} aria-hidden="true">
            {hit && (
              <span
                className="pointer-events-none absolute box-border rounded-full"
                style={{
                  ...dot(hit, lit ? 12 : 8),
                  border: `${lit ? 2 : 1.5}px solid ${colour}`,
                  opacity: lit ? 1 : 0.4,
                }}
              />
            )}
            {land && (
              <>
                <span
                  className="pointer-events-none absolute rounded-full"
                  style={{
                    ...dot(land, lit ? 10 : 7),
                    background: call === "Out" || call === "Net" ? RED : colour,
                    opacity: lit ? 1 : 0.4,
                    boxShadow: lit
                      ? "0 0 0 2px rgba(255,255,255,0.9)"
                      : undefined,
                  }}
                />
                {landLabel ? null : (
                  <span
                    className="pointer-events-none absolute text-[9px] leading-none"
                    style={{
                      left: `calc(${land.x}% + 7px)`,
                      top: `calc(${land.y}% - 13px)`,
                      color: lit ? "#fff" : "rgba(255,255,255,0.45)",
                    }}
                  >
                    {s.shotNumber}
                  </span>
                )}
              </>
            )}
            {hit && hitLabel ? label(hit, hitLabel) : null}
            {land && landLabel ? label(land, landLabel) : null}
          </span>
        );
      })}
      {hover && hoverEnd && selected ? (
        <span
          aria-hidden="true"
          data-clean-court-hover={hover.net ? "net" : hoverEnd}
          className="pointer-events-none absolute"
          style={{ left: `${hover.at.x}%`, top: `${hover.at.y}%` }}
        >
          {replaces ? (
            <AimPointer end={hoverEnd} colour={ink} />
          ) : (
            <span
              className="absolute box-border rounded-full"
              style={{
                width: hoverEnd === "contact" ? 12 : 10,
                height: hoverEnd === "contact" ? 12 : 10,
                marginLeft: hoverEnd === "contact" ? -6 : -5,
                marginTop: hoverEnd === "contact" ? -6 : -5,
                opacity: 0.55,
                ...(hoverEnd === "contact"
                  ? { border: `2px solid ${ink}` }
                  : { background: ink }),
              }}
            />
          )}
          {hover.still ? null : (
            <span
              className={cn(LABEL, "top-[-7px]")}
              style={beside(hover.at.x, replaces ? 17 : 9)}
            >
              {hover.net ? "Net" : words(hoverEnd, placedAt(hover.at, null))}
            </span>
          )}
        </span>
      ) : null}
    </div>
  );
}
