"use client";

import { memo, useId, useState, type PointerEvent } from "react";
import { HEAT_SOLID, heatFill } from "./court-colors";
import {
  spotAt,
  type HeatField,
  type HeatLayerPath,
  type HeatSpot,
} from "./heat-field";

/** A card's hovered spot, and where its circle is on screen. */
export interface PlacedHeatSpot {
  field: HeatField;
  spot: HeatSpot;
  clientX: number;
  clientY: number;
  radiusPx: number;
}

const HeatPaths = memo(function HeatPaths({
  layers,
}: {
  layers: readonly HeatLayerPath[];
}) {
  return layers.map((layer) => (
    <path
      key={`${layer.tone}-${layer.step}`}
      data-viz-heat-tone={layer.tone}
      data-viz-heat-step={layer.step}
      d={layer.d}
      fill={heatFill(layer.tone, layer.step)}
      fillOpacity={HEAT_SOLID[layer.step]}
      fillRule="evenodd"
    />
  ));
});

/**
 * The Heat chart (`heat-field.ts` works it out): green where the points were
 * won, red where they were lost, darker for more shots. The opened court draws
 * its lines again over it.
 *
 * `spot` is the hover circle: what is inside keeps its colour and the rest
 * sits back. The opened court finds it and draws the label, and the layer
 * stays deaf to the pointer so a click still reaches the zone underneath.
 */
export function HeatLayer({
  field,
  spot,
}: {
  field: HeatField;
  spot: HeatSpot | null;
}) {
  const id = useId();
  const { bounds, radius } = field;
  const box = `M${bounds.xMin} ${bounds.yMin}H${bounds.xMax}V${bounds.yMax}H${bounds.xMin}Z`;
  const circle =
    spot &&
    `M${spot.x - radius} ${spot.y}a${radius} ${radius} 0 1 0 ${2 * radius} 0a${radius} ${radius} 0 1 0 ${-2 * radius} 0Z`;
  return (
    <g data-viz-heat="" pointerEvents="none">
      {circle && (
        <defs>
          <clipPath id={`${id}in`}>
            <path d={circle} />
          </clipPath>
          <clipPath id={`${id}out`}>
            <path d={box + circle} clipRule="evenodd" />
          </clipPath>
        </defs>
      )}
      <g
        opacity={circle ? 0.72 : undefined}
        clipPath={circle ? `url(#${id}out)` : undefined}
      >
        <g id={`${id}heat`}>
          <HeatPaths layers={field.layers} />
        </g>
      </g>
      {circle && (
        <>
          <g clipPath={`url(#${id}in)`}>
            <use href={`#${id}heat`} />
          </g>
          {/* White, with a soft edge that keeps it off a pale court. */}
          <g data-viz-heat-spot="" fill="none">
            <path
              d={circle}
              stroke="var(--ink-900)"
              strokeOpacity={0.16}
              strokeWidth={5}
              vectorEffect="non-scaling-stroke"
            />
            <path
              d={circle}
              stroke="var(--surface-card)"
              strokeWidth={3}
              vectorEffect="non-scaling-stroke"
            />
          </g>
        </>
      )}
    </g>
  );
}

/** The pointer, where `matrix` puts it. Safari leaves the CSS half turn of a
 *  landing card's `<svg>` out of `getScreenCTM()`, so the court's own centre
 *  comes out opposite where it is drawn; the pointer is then turned with it. */
function pointerFor(
  matrix: DOMMatrix,
  event: PointerEvent<SVGGElement>,
  { xMin, xMax, yMin, yMax }: HeatField["bounds"],
): DOMPoint {
  const { clientX, clientY } = event;
  // The transparent rect, which is exactly `bounds`.
  const box = event.currentTarget.lastElementChild?.getBoundingClientRect();
  if (box === undefined) return new DOMPoint(clientX, clientY);
  const drawn = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  const read = new DOMPoint(
    (xMin + xMax) / 2,
    (yMin + yMax) / 2,
  ).matrixTransform(matrix);
  return Math.hypot(read.x - drawn.x, read.y - drawn.y) > 1
    ? new DOMPoint(read.x + drawn.x - clientX, read.y + drawn.y - clientY)
    : new DOMPoint(clientX, clientY);
}

/** The same on a wall card, which finds its own spot and hands it up for the
 *  card to label. A card is a link, so a touch opens it instead. */
export function CardHeatLayer({
  field,
  onSpot,
}: {
  field: HeatField;
  onSpot?: (placed: PlacedHeatSpot | null) => void;
}) {
  const [spot, setSpot] = useState<HeatSpot | null>(null);
  const { bounds } = field;

  function track(event: PointerEvent<SVGGElement>): void {
    if (event.pointerType === "touch") return;
    // The court is turned and scaled, so the pointer is read through the
    // court's own transform.
    const matrix = event.currentTarget.getScreenCTM();
    if (matrix === null) return;
    const at = pointerFor(matrix, event, bounds).matrixTransform(
      matrix.inverse(),
    );
    const found = spotAt(field, at.x, at.y);
    setSpot(found);
    onSpot?.(
      found && {
        field,
        spot: found,
        clientX: event.clientX,
        clientY: event.clientY,
        radiusPx: field.radius * Math.hypot(matrix.a, matrix.b),
      },
    );
  }

  return (
    <g
      onPointerMove={onSpot && track}
      onPointerLeave={
        onSpot &&
        (() => {
          setSpot(null);
          onSpot(null);
        })
      }
    >
      <HeatLayer field={field} spot={spot} />
      <rect
        x={bounds.xMin}
        y={bounds.yMin}
        width={bounds.xMax - bounds.xMin}
        height={bounds.yMax - bounds.yMin}
        fill="transparent"
      />
    </g>
  );
}
