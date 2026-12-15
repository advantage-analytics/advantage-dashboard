import type { CSSProperties } from "react";
import Link from "next/link";
import type { AskBarsVisual, AskSourceMatch } from "@/lib/services/ask/events";
import { barRowVideoHref } from "@/lib/services/ask/figure-video";
import { cn } from "@/lib/utils";
import { barWidth } from "./visual-geometry";
import {
  MeasureLabel,
  ROW_LABEL,
  VisualFrame,
  VisualKey,
  VisualReadout,
  WATCH_LINK,
  WATCH_ROW,
  WatchMark,
} from "./visual-frame";

const SUBJECT = "var(--viz-you)";
const BASELINE = "var(--viz-opp-light)";

/**
 * Comparison bars: one measure per row, the subject's bar over the
 * baseline's. Blue is the player's series and slate is what it is being read
 * against; the figures beside the bars stay ink.
 *
 * A hovered bar names its series and figure in a dark readout — the figure
 * is printed beside it, the series only by colour and the key. Over one
 * source match, a row whose label is a measure the Video tab can filter on
 * (`figure-video.ts`) is a link to that match's film on those points.
 */
export function BarsVisual({
  visual,
  sources,
}: {
  visual: AskBarsVisual;
  sources?: readonly AskSourceMatch[] | null;
}) {
  return (
    <VisualFrame kind="bars" caption={visual.caption}>
      <div className="@container/bars flex flex-col gap-3">
        <VisualKey
          items={[
            { label: visual.subjectLabel, color: SUBJECT },
            { label: visual.baselineLabel, color: BASELINE },
          ]}
        />
        {/* One grid, each row a subgrid of it: the label column is as wide as
          the longest label (wrapping only past 240px), so labels sit on one
          line and every bar starts at the same x. Under 26rem (a phone)
          there is no room for both side by side: each label sits over its
          bars, which then run the full width. */}
        <ul className="m-0 grid list-none grid-cols-[fit-content(240px)_minmax(0,1fr)] gap-x-4 gap-y-1 p-0 @max-[26rem]/bars:grid-cols-1 @max-[26rem]/bars:gap-y-2">
          {visual.rows.map((row, index) => {
            const watch = barRowVideoHref(row.label, sources);
            return (
              <li
                key={index}
                data-ask-bar-row=""
                style={{ "--ask-row": index } as CSSProperties}
                className={cn(
                  "col-span-full grid grid-cols-subgrid items-center gap-y-1.5 py-1.5",
                  WATCH_ROW,
                )}
              >
                {watch ? (
                  <Link
                    href={watch}
                    data-ask-bar-watch=""
                    className={cn(WATCH_LINK, ROW_LABEL, "text-pretty")}
                  >
                    <MeasureLabel label={row.label} />
                    <WatchMark />
                  </Link>
                ) : (
                  <span className={cn(ROW_LABEL, "text-pretty")}>
                    <MeasureLabel label={row.label} />
                  </span>
                )}
                <span className="flex flex-col gap-1">
                  <Bar
                    series={visual.subjectLabel}
                    value={row.subject.value}
                    text={row.subject.text}
                    color={SUBJECT}
                    strong
                  />
                  <Bar
                    series={visual.baselineLabel}
                    value={row.baseline.value}
                    text={row.baseline.text}
                    color={BASELINE}
                  />
                </span>
              </li>
            );
          })}
        </ul>
      </div>
    </VisualFrame>
  );
}

function Bar({
  series,
  value,
  text,
  color,
  strong = false,
}: {
  series: string;
  value: number;
  text: string;
  color: string;
  strong?: boolean;
}) {
  return (
    <span className="group/bar relative flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-[3px] bg-[var(--ink-100)]"
      >
        <span
          data-ask-grow=""
          className="block h-full rounded-[3px]"
          style={{ width: `${barWidth(value)}%`, background: color }}
        />
      </span>
      <span
        data-ask-after=""
        className={cn(
          "w-14 shrink-0 text-right text-[13px] leading-4 whitespace-nowrap tabular-nums",
          strong
            ? "font-medium text-[var(--ink-900)]"
            : "text-[var(--ink-600)]",
        )}
      >
        {/* The bar's colour says which series this is; a reader who cannot
            see it is told in words. */}
        <span className="sr-only">{series}: </span>
        {text}
      </span>
      {/* A finger reads it by tapping the bar (`VisualFrame`). */}
      <VisualReadout className="bottom-full left-0 mb-1 opacity-0 group-hover/bar:opacity-100 group-data-[ask-tapped]/bar:opacity-100">
        {series}: {text}
      </VisualReadout>
    </span>
  );
}
