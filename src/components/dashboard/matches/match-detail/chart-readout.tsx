"use client";

import { CirclePlay } from "lucide-react";

import { ChartTooltip } from "@/components/dashboard/matches/match-detail/chart-tooltip";
import { LegendMark } from "@/components/dashboard/matches/match-detail/legend-swatch";
import { useCoarsePointer } from "@/hooks/use-coarse-pointer";
import { cn } from "@/lib/utils";

/**
 * What every readout on the Statistics tab says, in one shape (design canvas
 * "Match statistics tooltip variations", direction A) — and, since 2026-12-24,
 * the Visualizations tab's rows, serve zones and wall bars. `ChartTooltip` owns the
 * dark box and its anchoring; this owns what is inside it:
 *
 *   title                         aside
 *   ■ name            detail      value
 *   ■ name            detail      value
 *   note
 *   ─────────────────────────────────
 *   total                         value
 *   ▷ Watch all 17 in Video
 *
 * Players are in the card's own order and in their chart colours, so a readout
 * never needs the legend to be read. A bar shows both, since the card prints
 * neither count: the hovered bar's row stays white and the other recedes
 * (`muted`). A head to head figure shows its player alone.
 * The value column holds the figure the card draws; the detail beside it is
 * what the card does not show — its fraction, or its share.
 */

export type ReadoutSide = "you" | "opp";

export interface ReadoutRow {
  /** The player's chart colour; absent on a line about neither of them. */
  side?: ReadoutSide;
  name: string;
  detail?: string;
  value?: string;
  /** The side the pointer is not on. */
  muted?: boolean;
}

/**
 * What a click on the target would do. `watch` opens `count` points in Video;
 * `no-video` holds the same slot on a match with no playable video, so a
 * statistic reads the same with or without one — only the action is gone.
 * `action` is any other click, in its own words: a Visualizations row or zone
 * filters the court ("Click to keep these 8 points").
 */
export type ReadoutFooter =
  | { kind: "watch"; count: number }
  | { kind: "no-video" }
  | { kind: "action"; text: string };

export const NO_VIDEO_LINE = "No video attached";

/** The click-through a readout offers: the scope's point count, in Video. */
export function watchLine(count: number): string {
  // "Watch all 1" reads as a miscount; one point is just "it".
  return count === 1 ? "Watch it in Video" : `Watch all ${count} in Video`;
}

/** The same offer to a finger, whose first tap only selected the mark. */
function tapLine(count: number): string {
  return count === 1
    ? "Tap again to watch it"
    : `Tap again to watch all ${count}`;
}

/**
 * The footer's words for this pointer. Its own component so that only a readout
 * with a watch footer subscribes to the pointer query.
 */
function WatchWords({ count }: { count: number }) {
  return useCoarsePointer() ? tapLine(count) : watchLine(count);
}

/** The watch footer for a target that opens `count` points; none for 0. */
export function watchFooter(
  count: number | undefined,
): ReadoutFooter | undefined {
  return count ? { kind: "watch", count } : undefined;
}

/**
 * The swatch on the dark box: the side's chart colour, a step lighter for the
 * opponent, whose slate is too close to `--ink-900` to pick out.
 */
const SWATCH: Record<ReadoutSide, string> = {
  you: "var(--viz-you)",
  opp: "var(--viz-opp-mid)",
};

const LINE = "tabular text-[11px] leading-[17px]";
const RULE = "mt-[7px] border-t border-white/10 pt-2";

/**
 * Which edge a readout hangs from, so it never runs off the card: a mark whose
 * middle sits in the first quarter of the plot opens rightwards, one in the
 * last quarter leftwards, anything between is centred. `middle` is 0–100.
 */
export function readoutAlign(middle: number): "start" | "center" | "end" {
  return middle < 25 ? "start" : middle > 75 ? "end" : "center";
}

interface ReadoutContent {
  title: string;
  /** Right of the title: what the details are a share of, or a time. */
  aside?: string;
  rows?: readonly ReadoutRow[];
  note?: string;
  /** The line the rows add up to (the differential). */
  total?: { name: string; value: string };
  footer?: ReadoutFooter;
}

/**
 * The box's size and padding, for a readout that is not a `ChartReadout`.
 * Narrower on a phone, where the differential's halves have only half a card
 * to open into. `w-max`: a row with no swatch spans two of the grid's tracks,
 * which a shrink-to-fit box does not count, so its name ran into the detail.
 */
export const CHART_READOUT_CLASS =
  "w-max min-w-[192px] px-3 py-2.5 text-left max-sm:min-w-[168px]";

export function ChartReadout({
  open,
  align,
  offset = 6,
  ...content
}: ReadoutContent & {
  open: boolean;
  align: "start" | "center" | "end";
  offset?: number;
}) {
  return (
    <ChartTooltip
      open={open}
      align={align}
      offset={offset}
      className={CHART_READOUT_CLASS}
    >
      <ChartReadoutBody {...content} />
    </ChartTooltip>
  );
}

/**
 * What is inside the box, for a readout that places its own: the
 * Visualizations lightbox hangs one beside a Statistics row and one over the
 * court. The parent is a flex column on the dark skin.
 */
export function ChartReadoutBody({
  title,
  aside,
  rows = [],
  note,
  total,
  footer,
}: ReadoutContent) {
  return (
    <>
      <span className="flex items-baseline justify-between gap-4">
        <span className="text-[12px] leading-4 font-medium text-white">
          {title}
        </span>
        {aside && (
          <span className="tabular text-[11px] leading-[15px] text-[var(--on-dark)]">
            {aside}
          </span>
        )}
      </span>

      {rows.length > 0 && (
        // One grid for every row, so details and values line up in columns
        // whatever the names' lengths; each row is `contents`. The last two are
        // `max-content`, not `auto`: the box hangs from a zero-width anchor, and
        // there an `auto` column shrinks to its cell's `min-w`, so a value wider
        // than that ("Games 4–5") ran out of the box.
        <span
          className={cn(
            LINE,
            "mt-[5px] grid grid-cols-[8px_1fr_max-content_max-content] items-center",
          )}
        >
          {rows.map((row) => (
            <span
              key={row.side ?? row.name}
              className={cn(
                "contents",
                row.muted ? "text-[var(--on-dark)]" : "text-white",
              )}
            >
              {row.side && <LegendMark color={SWATCH[row.side]} />}
              <span className={row.side ? "pl-[7px]" : "col-span-2"}>
                {row.name}
              </span>
              {row.detail && (
                <span className="pl-5 text-right text-[var(--on-dark)]">
                  {row.detail}
                </span>
              )}
              <span
                className={cn(
                  "min-w-[38px] text-right",
                  // With no detail beside it, the value takes that column too.
                  row.detail ? "pl-2" : "col-span-2 pl-5",
                  !row.muted && "font-medium",
                )}
              >
                {row.value}
              </span>
            </span>
          ))}
        </span>
      )}

      {note && (
        // A reason longer than the box takes a second line rather than running
        // off the card ("No ball flight data, so a lob can't be told…").
        <span
          className={cn(
            LINE,
            "w-max max-w-[200px] whitespace-normal text-[var(--on-dark)] max-sm:max-w-[168px]",
          )}
        >
          {note}
        </span>
      )}

      {total && (
        <span
          className={cn(
            LINE,
            RULE,
            "flex justify-between gap-4 font-medium text-white",
          )}
        >
          <span>{total.name}</span>
          <span>{total.value}</span>
        </span>
      )}

      {footer && (
        <span
          className={cn(
            "tabular flex items-center gap-1.5 text-[11px] leading-[15px]",
            RULE,
            footer.kind === "no-video"
              ? "text-[var(--on-dark)]"
              : "text-[var(--on-dark-strong)]",
          )}
        >
          {footer.kind === "watch" ? (
            <>
              <CirclePlay
                aria-hidden="true"
                className="h-3 w-3 shrink-0"
                strokeWidth={1.5}
              />
              <WatchWords count={footer.count} />
            </>
          ) : footer.kind === "action" ? (
            footer.text
          ) : (
            NO_VIDEO_LINE
          )}
        </span>
      )}
    </>
  );
}
