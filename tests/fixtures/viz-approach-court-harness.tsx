import { useState } from "react";
import { createRoot } from "react-dom/client";
import { CourtArt } from "@/components/dashboard/matches/match-detail/shots/court-art";
import type {
  VizDot,
  VizDotMeta,
} from "@/components/dashboard/matches/match-detail/shots/viz-model";

/** The wall cards' `CourtArt`, from hand-built dots: Approaches as marks
 *  beside Rally shots, then Approaches on Zones (hand unknown, and a KNOWN
 *  left-handed opponent), Errors on Zones, and Returns as Heat. No database,
 *  no model. */

function meta(extra: Partial<VizDotMeta>): VizDotMeta {
  return {
    setNumber: 1,
    pointScore: "15-0",
    wonBySubject: true,
    shotType: "Forehand",
    result: "In",
    isAce: false,
    entry: "approach",
    handAssumed: true,
    ...extra,
  };
}

// Right-hander assumed (hand unknown): the hitter's left third is their FH.
const DOTS: VizDot[] = [
  {
    id: "pair-fh",
    outcome: "won",
    shape: "circle",
    lateralM: -2,
    depthM: 8,
    atNet: false,
    pair: { lateralM: 1, depthM: 0.5 },
    meta: meta({ wing: "forehand" }),
  },
  {
    id: "pair-bh",
    outcome: "lost",
    shape: "triangle",
    lateralM: 3,
    depthM: 5,
    atNet: false,
    pair: { lateralM: -1, depthM: -1 },
    meta: meta({ wing: "backhand", shotType: "Backhand" }),
  },
  {
    id: "solo",
    outcome: "won",
    shape: "circle",
    lateralM: 0,
    depthM: 6,
    atNet: false,
    meta: meta({ wing: "middle" }),
  },
  {
    // Far out and far back.
    id: "wild",
    outcome: "lost",
    shape: "circle",
    lateralM: 9,
    depthM: 15,
    atNet: false,
    pair: { lateralM: -9, depthM: 12 },
    meta: meta({ wing: "backhand" }),
  },
];

// A known left-hander: the left-third placement is their backhand.
const LEFTY_DOTS: VizDot[] = [
  {
    id: "lefty",
    outcome: "won",
    shape: "circle",
    lateralM: -2,
    depthM: 8,
    atNet: false,
    pair: { lateralM: 0, depthM: 0 },
    meta: meta({ wing: "backhand", handAssumed: false }),
  },
];

const CARDS = [
  { id: "card", cut: "approaches", dots: DOTS, chart: "scatter" },
  { id: "rally", cut: "rallyPlacement", dots: DOTS, chart: "scatter" },
  { id: "zones", cut: "approaches", dots: DOTS, chart: "zones" },
  { id: "lefty", cut: "approaches", dots: LEFTY_DOTS, chart: "zones" },
] as const;

// One tight cluster, off the centre line and deep.
const HEAT_DOTS: VizDot[] = Array.from({ length: 12 }, (_, i) => ({
  id: `heat-${i}`,
  outcome: "won",
  shape: "circle",
  lateralM: 2 + (i % 4) * 0.1,
  depthM: 8 + (i % 3) * 0.1,
  atNet: false,
  meta: meta({}),
}));

function HeatCard() {
  const [count, setCount] = useState<number | null>(null);
  return (
    <section
      data-testid="heat"
      data-spot-count={count ?? "none"}
      style={{ width: 388, height: 270 }}
    >
      <CourtArt
        cut="returnPlacement"
        dots={HEAT_DOTS}
        chart="heat"
        card
        onHeatSpot={(placed) => setCount(placed?.spot.count ?? null)}
      />
    </section>
  );
}

function Harness() {
  return (
    <div style={{ display: "flex", flexWrap: "wrap", gap: 24, padding: 16 }}>
      {CARDS.map(({ id, cut, dots, chart }) => (
        <section key={id} data-testid={id} style={{ width: 388, height: 270 }}>
          <CourtArt
            cut={cut}
            dots={[...dots]}
            chart={chart}
            card
            labels={chart === "zones"}
          />
        </section>
      ))}
      <HeatCard />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
