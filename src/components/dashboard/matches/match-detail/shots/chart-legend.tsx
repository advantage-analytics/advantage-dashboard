import { cn } from "@/lib/utils";
import { COURT_FILL, HEAT_COLORS, heatFill, ZONE_WASH } from "./court-colors";
import { zoneShade } from "./court-geometry";
import { HEAT_STEPS, type HeatTone } from "./heat-field";
import type { PlayerChipLabels } from "./player-chip-labels";
import { outcomeNames } from "./viz-labels";
import type { PlayerFilter } from "./viz-model";

function Word({ children }: { children: string }) {
  return (
    <span className="text-micro whitespace-nowrap text-[var(--ink-600)]">
      {children}
    </span>
  );
}

/** A run of shades, faintest first. */
function Ramp({ rows, step }: { rows: string[][]; step: string }) {
  return (
    <span
      className="inline-flex flex-col overflow-hidden rounded-[2px]"
      aria-hidden="true"
    >
      {rows.map((shades) => (
        <span key={shades[0]} className="flex">
          {shades.map((background) => (
            <span
              key={background}
              className={cn(step, rows.length > 1 ? "h-[5px]" : "h-2.5")}
              style={{ background }}
            />
          ))}
        </span>
      ))}
    </span>
  );
}

const STEPS = Array.from({ length: HEAT_STEPS }, (_, step) => step);
const shadesOf = (tone: HeatTone) => STEPS.map((step) => heatFill(tone, step));

/** The Heat chart's key: what each colour says about who won there, named as
 *  the marks' key names them, then that darker is more shots. `errors`: every
 *  error is a point lost, so there is only the one colour and nothing to say
 *  of it. */
export function HeatLegend({
  player,
  labels,
  errors = false,
}: {
  player?: PlayerFilter;
  labels?: PlayerChipLabels;
  errors?: boolean;
}) {
  const names = outcomeNames(player, labels);
  const tones: [HeatTone, string][] = [
    ["won", names ? `${names.won} more` : "Won more"],
    ["even", "Even"],
    ["lost", names ? `${names.lost} more` : "Lost more"],
  ];
  return (
    <span className="inline-flex flex-wrap items-center gap-x-[14px] gap-y-1">
      {!errors &&
        tones.map(([tone, word]) => (
          <span key={tone} className="inline-flex items-center gap-1.5">
            <span
              aria-hidden="true"
              className="size-2 rounded-[2px]"
              style={{ background: HEAT_COLORS[tone] }}
            />
            <Word>{word}</Word>
          </span>
        ))}
      <span className="inline-flex items-center gap-1.5">
        <Ramp
          rows={
            errors ? [shadesOf("lost")] : [shadesOf("won"), shadesOf("lost")]
          }
          step="w-2"
        />
        <Word>{errors ? "Darker = more errors" : "Darker = more shots"}</Word>
      </span>
    </span>
  );
}

/** The Zones key: what the shade says. */
export function ZoneLegend() {
  return (
    <span className="inline-flex items-center gap-1.5">
      <Ramp
        rows={[
          [0.1, 0.55, 1].map(
            (share) =>
              `color-mix(in srgb, ${ZONE_WASH} ${zoneShade(share, 1) * 100}%, ${COURT_FILL})`,
          ),
        ]}
        step="w-3.5"
      />
      <Word>Darker = more shots</Word>
    </span>
  );
}
