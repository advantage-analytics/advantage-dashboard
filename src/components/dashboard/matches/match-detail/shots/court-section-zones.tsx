import type { ReactNode } from "react";
import { SINGLES_HALF_M } from "../match-filters/approach";
import { WORD_INK, zoneFill } from "./court-colors";
import { projectReturnDot, zoneShade } from "./court-geometry";
import {
  BASELINE_M,
  sectionRect,
  sectionTitle,
  type CourtSection,
  type SectionRect,
} from "./court-sections";
import { courtSpotProps, rowTotals } from "./court-spot";
import {
  BAND_WASH_TRANSITION,
  CARD_LABEL_SIZE,
  CARD_PX,
  COURT_LABEL_OPACITY,
} from "./viz-bands-overlay";
import { ZoneDivider } from "./zone-parts";

function at(lateralM: number, depthM: number) {
  const { cx, cy } = projectReturnDot("placement", { lateralM, depthM });
  return { x: cx, y: cy };
}

function cardRect({ left, right, near, far }: SectionRect) {
  const a = at(left, near);
  const b = at(right, far);
  return {
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    width: Math.abs(b.x - a.x),
    height: Math.abs(b.y - a.y),
  };
}

/** The fills of Approaches' zones, on whichever court `box` places them, with
 *  that court's dividers as `children`. `spots`: each says what it holds when
 *  pointed at. */
export function SectionZoneLayer({
  sections,
  box,
  spots = false,
  children,
}: {
  sections: readonly CourtSection[];
  box: (rect: SectionRect) => {
    x: number;
    y: number;
    width: number;
    height: number;
  };
  spots?: boolean;
  children: ReactNode;
}) {
  // The count a zone's shade is measured against.
  const busiest = Math.max(
    0,
    ...sections.flatMap((s) => s.parts.map((p) => p.count)),
  );
  const average = { name: "Average", ...rowTotals(sections) };
  return (
    <g
      data-viz-sections=""
      aria-hidden="true"
      pointerEvents={spots ? undefined : "none"}
    >
      {sections.map(({ key, title, count: inThird, parts }) => (
        <g key={key} data-viz-section={key} data-count={inThird}>
          {parts.map(({ deep, count, won }) => (
            <rect
              key={deep ? "deep" : "short"}
              {...(spots && count > 0
                ? courtSpotProps({
                    title: sectionTitle(title, deep),
                    count,
                    won,
                    average,
                  })
                : {})}
              {...box(sectionRect(key, deep))}
              // The palest shade means a few: with none, the court shows.
              fill={
                count === 0
                  ? "transparent"
                  : zoneFill(zoneShade(count, busiest))
              }
              style={BAND_WASH_TRANSITION}
            />
          ))}
        </g>
      ))}
      {children}
    </g>
  );
}

/** The zones of Approaches on a card's court. */
export function CourtSectionZones({
  sections,
  spots,
}: {
  sections: readonly CourtSection[];
  spots?: boolean;
}) {
  return (
    <SectionZoneLayer sections={sections} box={cardRect} spots={spots}>
      {[-1, 1].map((side) => {
        const a = at((side * SINGLES_HALF_M) / 3, 0);
        const b = at((side * SINGLES_HALF_M) / 3, BASELINE_M);
        return <ZoneDivider key={side} x1={a.x} y1={a.y} x2={b.x} y2={b.y} />;
      })}
    </SectionZoneLayer>
  );
}

/** Their names, over the baseline, turned upright. */
export function CourtSectionLabels({
  sections,
}: {
  sections: readonly CourtSection[];
}) {
  return (
    <g
      data-viz-section-names=""
      aria-hidden="true"
      pointerEvents="none"
      fill={WORD_INK}
      fontFamily="var(--font-mono)"
      fontSize={CARD_LABEL_SIZE * CARD_PX}
      letterSpacing={0.755 * CARD_PX}
      textAnchor="middle"
    >
      {sections.map(({ key, name }) => {
        const { left, right } = sectionRect(key);
        const { x, y } = at((left + right) / 2, BASELINE_M);
        return (
          <text
            key={key}
            transform={`rotate(90 ${x} ${y})`}
            x={x}
            y={y - 9 * CARD_PX}
            fillOpacity={COURT_LABEL_OPACITY}
          >
            {name.toUpperCase()}
          </text>
        );
      })}
    </g>
  );
}
