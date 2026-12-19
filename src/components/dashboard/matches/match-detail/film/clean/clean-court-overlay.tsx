"use client";

import { useRef, useState, type PointerEvent } from "react";

import type { MatchShot } from "@/lib/data/match-points-server";
import { BASELINE_M } from "@/lib/services/splitstep/derivation/court";

import { fromCourtPercent, toCourtPercent } from "../film-court";
import {
  cleanCallOf,
  courtClickEnd,
  hitterAtTop,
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
 * which before the click. Shift asks for the other one. The ring and the dot
 * can each be dragged. One change per release, so each is one Undo step. The press never reaches the card, whose own handlers would drag
 * the whole card to a corner (`useCornerDrag`).
 */
const GRAB_PX = 10;
/** How near the net line a press counts as on the net. */
const NET_PX = 6;
const YOU = "#60A5FA";
const OPP = "#94A3B8";
const RED = "#FF6478";

type End = "contact" | "landing";
type Pct = { x: number; y: number };

export function CleanCourtOverlay({
  shots,
  pointShots,
  originals,
  selectedId,
  target = "landing",
  youIsPlayer1,
  youLow,
  onPlace,
  onNet,
}: {
  /** The point's shots as edited. */
  shots: readonly MatchShot[];
  /** Every shot of the point: where the hitter stands is read off them. */
  pointShots?: readonly MatchShot[];
  /** The same shots as the analysis read them, for the ghosts. */
  originals: ReadonlyMap<string, MatchShot>;
  selectedId: string | null;
  /** What a click places when the point says nothing of where anyone stands. */
  target?: "contact" | "landing";
  youIsPlayer1: boolean;
  /** The court's orientation for this point, as `pointMarks` chose it. */
  youLow: boolean;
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
    /** Pressed on the net: released there, the shot went into it. */
    net?: boolean;
  } | null>(null);
  const [near, setNear] = useState<End | null>(null);
  const [hover, setHover] = useState<{
    end: End;
    at: Pct;
    net?: boolean;
  } | null>(null);
  // Where the net is drawn, and how near a click counts as on it.
  const netY = toCourtPercent(0, BASELINE_M, true).y;
  const onNetLine = (p: Pct, rect: DOMRect) =>
    onNet !== undefined && (Math.abs(p.y - netY) / 100) * rect.height <= NET_PX;
  const netMark = (p: Pct) => ({
    end: "landing" as const,
    at: { x: p.x, y: netY },
    net: true,
  });
  const selected = shots.find((s) => s.id === selectedId) ?? null;
  const hitterTop = selected
    ? hitterAtTop(
        selected,
        pointShots ?? shots,
        (x, y) => toCourtPercent(x, y, youLow).y < 50,
      )
    : null;
  const endAt = (p: Pct, flip: boolean): End =>
    courtClickEnd(p.y < 50, hitterTop, flip, target);

  const pctOf = (s: MatchShot, end: End): Pct | null => {
    const x = end === "contact" ? s.contactX : s.landingX;
    const y = end === "contact" ? s.contactY : s.landingY;
    return x == null || y == null ? null : toCourtPercent(x, y, youLow);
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
  const nearOf = (p: Pct, rect: DOMRect): End | null => {
    if (!selected) return null;
    const d = (q: Pct | null) =>
      q === null
        ? Infinity
        : Math.hypot(
            ((q.x - p.x) / 100) * rect.width,
            ((q.y - p.y) / 100) * rect.height,
          );
    const dh = d(pctOf(selected, "contact"));
    const dl = d(pctOf(selected, "landing"));
    if (dh <= GRAB_PX && dh <= dl) return "contact";
    if (dl <= GRAB_PX) return "landing";
    return null;
  };

  const onDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || !selected) return;
    e.stopPropagation();
    e.preventDefault();
    const { at: p, rect } = pointer(e);
    e.currentTarget.setPointerCapture(e.pointerId);
    setHover(null);
    const grab = nearOf(p, rect);
    setDrag(
      // Shift places on the net's line as on any other court: a volley met
      // at the net is a hit, not a ball into it.
      grab === null && !e.shiftKey && onNetLine(p, rect)
        ? netMark(p)
        : { end: grab ?? endAt(p, e.shiftKey), at: p },
    );
  };
  const onMove = (e: PointerEvent<HTMLDivElement>) => {
    const { at: p, rect } = pointer(e);
    if (drag) {
      // Whether it is still the net is asked where it is let go: a press
      // that drifts off the line and back is the same click.
      setDrag({ ...drag, at: p });
      return;
    }
    const grab = nearOf(p, rect);
    setNear(grab);
    // Over empty court: what a click here would place.
    setHover(
      grab !== null || !selected
        ? null
        : !e.shiftKey && onNetLine(p, rect)
          ? netMark(p)
          : { end: endAt(p, e.shiftKey), at: p },
    );
  };
  const onUp = (e: PointerEvent<HTMLDivElement>) => {
    if (!drag || !selected) return;
    e.stopPropagation();
    const { at: p, rect } = pointer(e);
    setDrag(null);
    if (drag.net && onNet && !e.shiftKey && onNetLine(p, rect)) {
      onNet(selected.id, fromCourtPercent(p.x, netY, youLow).x);
      return;
    }
    // A net press let go as a placement (Shift, or off the line) is what a
    // click there places, not the landing the press stood for.
    const end = drag.net ? endAt(p, e.shiftKey) : drag.end;
    onPlace(selected.id, end, fromCourtPercent(p.x, p.y, youLow));
  };

  const dot = (p: Pct, size: number) => ({
    left: `${p.x}%`,
    top: `${p.y}%`,
    width: size,
    height: size,
    marginLeft: -size / 2,
    marginTop: -size / 2,
  });
  const selHit = selected ? at(selected, "contact") : null;
  const selLand = selected ? at(selected, "landing") : null;

  return (
    <div
      ref={boxRef}
      data-clean-court=""
      aria-label="Court: click the hitter's half to place the hit, the other half to place the landing, the net for a shot into it (hold Shift to place on the net line instead); drag a mark to move it"
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={onUp}
      onPointerLeave={() => {
        setNear(null);
        setHover(null);
      }}
      onPointerCancel={() => setDrag(null)}
      className="absolute inset-0 z-[2] touch-none select-none"
      style={{
        cursor: drag ? "grabbing" : near ? "grab" : "crosshair",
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
      {hover && selected ? (
        <span
          aria-hidden="true"
          data-clean-court-hover={hover.net ? "net" : hover.end}
          className="pointer-events-none absolute"
          style={{ left: `${hover.at.x}%`, top: `${hover.at.y}%` }}
        >
          <span
            className="absolute box-border rounded-full"
            style={{
              width: hover.end === "contact" ? 12 : 10,
              height: hover.end === "contact" ? 12 : 10,
              marginLeft: hover.end === "contact" ? -6 : -5,
              marginTop: hover.end === "contact" ? -6 : -5,
              opacity: 0.55,
              ...(hover.end === "contact"
                ? {
                    border: `2px solid ${selected.isPlayer1 === youIsPlayer1 ? YOU : OPP}`,
                  }
                : {
                    background: selected.isPlayer1 === youIsPlayer1 ? YOU : OPP,
                  }),
            }}
          />
          <span className="absolute top-[-5px] left-[9px] rounded-[3px] bg-black/70 px-1 text-[9px] leading-[13px] whitespace-nowrap text-white">
            {hover.net ? "Net" : hover.end === "contact" ? "Hit" : "Lands"}
          </span>
        </span>
      ) : null}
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
              </>
            )}
          </span>
        );
      })}
    </div>
  );
}
