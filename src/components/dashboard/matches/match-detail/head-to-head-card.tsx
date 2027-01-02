"use client";

import { useMemo, useState } from "react";
import { CirclePlay } from "lucide-react";

import {
  ChartReadout,
  NO_VIDEO_LINE,
  type ReadoutFooter,
  type ReadoutRow,
} from "@/components/dashboard/matches/match-detail/chart-readout";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { useCutCounts } from "@/components/dashboard/matches/match-detail/use-cut-counts";
import { useMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { useMatchReport } from "@/components/dashboard/matches/match-detail/match-report-context";
import {
  sideCut,
  type CutSide,
  type FilmCut,
} from "@/components/dashboard/matches/match-detail/film-cut-context";
import {
  buildStatRows,
  groupsFor,
  missingNote,
  tallySide,
  withLobAvailability,
  withoutShotKindRows,
  withoutUnmeasuredPassRow,
  withPointRows,
  type H2HRow,
  type H2HValue,
} from "@/components/dashboard/matches/match-detail/head-to-head-rows";
import {
  EASE,
  HeadToHeadTable,
  LABEL_SLOT,
  RowLabel,
  type FigureTarget,
  type RowInteraction,
  type TargetHandlers,
} from "@/components/dashboard/matches/match-detail/head-to-head-table";
import { STRETCHED } from "@/lib/ui/stretched-link";
import { useMatchFilters } from "@/components/dashboard/matches/match-detail/match-filters/provider";
import {
  useStatisticsLobDataAbsent,
  useStatisticsLobKeys,
} from "@/components/dashboard/matches/match-detail/statistics-lob-keys";
import { useFingerTap, useTouchReadout } from "@/hooks/use-touch-readout";
import { surnameLabels } from "@/lib/data/match-utils";
import { cn } from "@/lib/utils";

/**
 * The Statistics pane's head-to-head table (artboard 47f).
 *
 * A plain two-column table: the statistic on the left, both players' numbers
 * on the right, and nothing between them. The 46a card drew mirrored values
 * around a centred label with a share bar under each row and a fraction beside
 * each number; at fifteen rows that is three visual channels saying the same
 * thing, so the bar and the sub-figure are gone and the fraction moved into
 * the row's hover tooltip.
 *
 * Which side is "you" comes exclusively from `useMatchSides()` (guardrails §4).
 * Nothing in this file reads `player1`/`player2` to decide which column a
 * number belongs in — the row builder (`head-to-head-rows.ts`) takes `you` and
 * `opp` statistics as arguments precisely so the orientation is decided once,
 * at the call site that holds `sides`.
 *
 * The drawing — card, column header, groups, rows, the leader's emphasis and
 * the em dash — is `HeadToHeadTable` (`head-to-head-table.tsx`), shared with
 * the team player profile's season card. What stays here is the match's own:
 * the rows' data, and per row the readouts (`figureReadout`, `rowReadout`)
 * and the click-throughs into Video, handed to the table as `interaction`.
 */

// The rows as data — configuration, published values, leader rule and the
// point-derived tallies — live in `head-to-head-rows.ts`, a pure module the
// team player profile's season fold also runs on the server. Re-exported here
// so every existing import of this module keeps working.
export {
  DERIVED_H2H_GROUPS,
  DERIVED_SERVE_ROWS,
  H2H_GROUPS,
  NO_LOB_DATA_NOTE,
  NO_PASS_DATA_NOTE,
  POINT_ROWS,
  RETURN_ROWS,
  SERVE_ROWS,
  buildStatRows,
  h2hGroups,
  rowLeader,
  rowValue,
  statDisplay,
  tallySide,
  withErrorSplit,
  withLobAvailability,
  withPointRows,
} from "@/components/dashboard/matches/match-detail/head-to-head-rows";
export type {
  H2HRow,
  H2HRowConfig,
  H2HStatKey,
  H2HStats,
  H2HValue,
} from "@/components/dashboard/matches/match-detail/head-to-head-rows";

// `CutSide`/`sideCut` — one value cell's cut, the row's cut with the cell's
// side laid over it — now live in `film-cut-context.tsx` beside `FilmCut`
// itself, since `point-endings-card.tsx` composes a cut the same way.
// Re-exported here so this module's own call sites are unchanged.
export type { CutSide };
export { sideCut };

/* ── Readouts ───────────────────────────────────────────────────────────── */

/**
 * What the cursor (or keyboard focus) is on. The label is the "both players"
 * target and each number is one player's, so the hover says which of the two
 * a click will open before it happens. One hover state at a time: the label
 * washes the row, a number washes only itself — never both at once.
 */
type Zone = "row" | "you" | "opp";

interface HoverTarget {
  row: string;
  zone: Zone;
}

/**
 * A value's fraction in words: `9/12` → `9 of 12`, and a count published with
 * an `of N` detail (total points won) → `68 of 148`. `null` when the value has
 * no fraction behind it.
 */
export function fractionWords(value: H2HValue): string | null {
  const { detail, display } = value;
  if (!detail || !display) return null;
  if (detail.startsWith("of ")) return `${display} ${detail}`;
  const [made, attempts] = detail.split("/");
  return attempts === undefined ? detail : `${made} of ${attempts}`;
}

/**
 * What the Video tab's banner names a label click by. The label opens every
 * point the row is about, won or not, so "Net points won · 16 of 87" would read
 * as 16 won: it says "Net points" instead. A figure's click keeps the row's own
 * name, because it does open the points that side won.
 */
export function rowCutLabel(row: Pick<H2HRow, "label" | "sideWon">): string {
  return row.sideWon ? row.label.replace(/ won$/, "") : row.label;
}

/** The same click, for a screen reader, which has no readout title to lean on. */
export function watchLabel(count: number, noun: string): string {
  return count === 1
    ? "Watch it in Video"
    : `Watch all ${count} ${noun} in Video`;
}

/** Everything one readout says. */
interface ReadoutContent {
  title: string;
  /** The hovered player, or both in the card's column order for the label. */
  lines: ReadoutRow[];
  note?: string;
  footer?: ReadoutFooter;
}

/**
 * Whether a readout has anything to say. The title and the two figures alone
 * repeat the row the cursor is already on, so they do not count: it takes a
 * fraction, a note or a footer.
 */
export function hasReadout(
  content: ReadoutContent | null,
): content is ReadoutContent {
  if (!content) return false;
  return (
    content.lines.some((line) => line.detail) ||
    Boolean(content.note || content.footer)
  );
}

const IN_SCOPE = "in this match";

/** A measured zero count. Only a count: 0% of 3 break points is not "none". */
function isZeroCount(value: H2HValue): boolean {
  return value.display === "0";
}

/** A figure's fraction in words with its verb: `11 of 25 won`, or null. */
function fractionPhrase(row: H2HRow, value: H2HValue): string | null {
  const fraction = fractionWords(value);
  return fraction ? [fraction, row.verb].filter(Boolean).join(" ") : null;
}

/** One side's figure in words: `44%, 11 of 25 won`, `68 of 148 won`, `3`. */
function figureWords(row: H2HRow, side: "you" | "opp"): string {
  const value = row[side];
  const inWords = fractionPhrase(row, value);
  // "74 of 138 won" already carries the figure; "44%" does not.
  if (!inWords) return value.display;
  return value.detail?.startsWith("of ")
    ? inWords
    : `${value.display}, ${inWords}`;
}

/** Both players' surnames, viewer first. */
interface SideNames {
  you: string;
  opp: string;
}

/** One player's figure, with the fraction behind it (`fractionWords`). */
function figureLine(
  row: H2HRow,
  side: "you" | "opp",
  name: string,
): ReadoutRow {
  return {
    side,
    name,
    detail: fractionWords(row[side]) ?? undefined,
    value: row[side].display || "—",
  };
}

interface ReadoutScope {
  /** The match has a playable video, so its cuts can be opened. */
  hasVideo: boolean;
  /** How many points the target's cut opens (0 without video). */
  count: number;
  /**
   * Whether "No video attached" is true to say. False on a read-only share
   * link (`meta.readOnly`), which never shows video even when the match has
   * one — the readout carries its evidence alone there.
   */
  noVideoLine: boolean;
}

/**
 * One figure's readout. That player ALONE, so the readout names exactly the points
 * its click plays: the other's figure is already beside it on the row, and the
 * label is the target that compares the two. The same shape with or without
 * video. A zero names its player ("No aces for Ellis") and offers nothing; an
 * em dash says why it is one (`missingNote`) and offers nothing either. The
 * footer is the watch line when the cut has points, "No video attached" when it
 * would have had a watch line but the match has no video (never on a read-only
 * share link), and nothing on a statistic with no cut.
 */
export function figureReadout(
  row: H2HRow,
  side: "you" | "opp",
  name: string,
  { hasVideo, count, noVideoLine }: ReadoutScope,
): ReadoutContent {
  const value = row[side];
  const title = row.label;
  const lines = [figureLine(row, side, name)];

  if (!value.display) {
    return { title, lines, note: missingNote(row, value, name) };
  }

  // A zero has nothing to watch, with or without a video, so it says so and
  // nothing more. That holds even where the cut finds points: a lone first
  // serve in the net, its second serve never recorded, is a double fault to the
  // Video tab's filter but not to the published count, and "0" beside "Watch
  // it" would contradict itself.
  if (isZeroCount(value)) {
    const note = row.noun ? `No ${row.noun} for ${name}` : undefined;
    return { title, lines, note };
  }
  if (hasVideo && row.cut && count > 0) {
    return { title, lines, footer: { kind: "watch", count } };
  }
  const footer: ReadoutFooter | undefined =
    noVideoLine && row.cut ? { kind: "no-video" } : undefined;
  return { title, lines, footer };
}

/**
 * The label's readout — "both players", then the same footer rule a figure
 * follows, over the row's own sideless cut.
 */
export function rowReadout(
  row: H2HRow,
  names: SideNames,
  { hasVideo, count, noVideoLine }: ReadoutScope,
): ReadoutContent {
  const title = row.label;
  const hasFigure = Boolean(row.you.display || row.opp.display);
  const lines = hasFigure
    ? [figureLine(row, "you", names.you), figureLine(row, "opp", names.opp)]
    : [];

  // Both players at a measured zero: the label answers the way each zero
  // does, with nothing to watch, rather than going silent between them.
  if (isZeroCount(row.you) && isZeroCount(row.opp)) {
    const note = row.noun ? `No ${row.noun} ${IN_SCOPE}` : row.note;
    return { title, lines, note };
  }
  // Likewise two dashes that both mean "never happened".
  if (row.you.none && row.opp.none && row.noun && !row.note) {
    return { title, lines, note: `No ${row.noun} ${IN_SCOPE}` };
  }
  if (hasVideo && row.cut && count > 0 && hasFigure) {
    return { title, lines, note: row.note, footer: { kind: "watch", count } };
  }
  const footer: ReadoutFooter | undefined =
    noVideoLine && row.cut && hasFigure ? { kind: "no-video" } : undefined;
  return { title, lines, note: row.note, footer };
}

/** A readout's note and no-video line as a sentence (the lines excluded). */
function tailWords(content: ReadoutContent): string {
  return [
    content.note,
    content.footer?.kind === "no-video" ? NO_VIDEO_LINE : undefined,
  ]
    .filter(Boolean)
    .join(". ");
}

/** A readout as one sentence, for a target that has no click to name. */
function readoutWords(content: ReadoutContent): string {
  return [
    content.lines
      .map((line) => `${line.name} ${line.detail ?? line.value}`)
      .join("; "),
    tailWords(content),
  ]
    .filter(Boolean)
    .join(". ");
}

/**
 * One target's readout, in the page's shared shape (`ChartReadout`). It opens
 * ABOVE its anchor, never over the numbers: for the label it starts at the
 * label's left edge, for a number it ends at that number's right edge. One
 * with nothing to say does not open (`hasReadout`).
 */
function Readout({
  open,
  align,
  content,
}: {
  open: boolean;
  align: "start" | "end";
  content: ReadoutContent | null;
}) {
  if (!hasReadout(content)) return null;
  const { title, lines, note, footer } = content;
  return (
    <ChartReadout
      open={open}
      align={align}
      title={title}
      rows={lines}
      note={note}
      footer={footer}
    />
  );
}

export function HeadToHeadCard() {
  const { match, points } = useMatchData();
  const { meta, actions } = useMatchReport();
  const sides = useMatchSides();
  // Only the filter CONTEXT, never the applied filters: the card itself is
  // always the whole match — the match filters live on the Video tab alone.
  const { context } = useMatchFilters();
  const lobKeys = useStatisticsLobKeys();
  const lobDataAbsent = useStatisticsLobDataAbsent();
  const [hover, setHover] = useState<HoverTarget | null>(null);
  // Touch: a tap selects a target and its readout stays until a tap lands
  // outside the card; a second tap on it opens its cut in Video.
  const cardRef = useTouchReadout<HTMLElement>(hover !== null, () =>
    setHover(null),
  );
  const fingerTap = useFingerTap();

  const youStats = sides.you.stats;
  const oppStats = sides.opp.stats;
  const youIsPlayer1 = sides.you.isPlayer1;
  const [youName, oppName] = surnameLabels(sides.you.name, sides.opp.name);

  // An Advantage Intelligence match counts its aces from the points
  // (`DERIVED_H2H_GROUPS`). `meta.isDerived` is set by the dashboard and by
  // the /m/[token] share page alike. The table and the counts below iterate
  // the SAME configs, so a cell's "Watch all N" and its click open one cut.
  const isDerived = meta.isDerived;
  // One "Errors" row until the match's errors are judged forced/unforced,
  // then Unforced + Forced (`withErrorSplit`) — read off the filter context,
  // never re-derived here.
  const errorSplitJudged = context.errorSplitJudged === true;
  const groups = useMemo(
    () =>
      // Lob points and Drop shot points are left off the match report
      // (`withoutShotKindRows`), and so is Passed once the view is known to
      // have no ball flight data to tell a pass from a lob
      // (`withoutUnmeasuredPassRow`). While the file loads it keeps its dash,
      // so the row does not drop out and come back.
      withoutUnmeasuredPassRow(
        withoutShotKindRows(
          withLobAvailability(
            groupsFor(isDerived, errorSplitJudged),
            !!lobKeys,
          ),
        ),
        !lobDataAbsent,
      ),
    [isDerived, errorSplitJudged, lobKeys, lobDataAbsent],
  );

  const sections = useMemo(() => {
    if (!youStats || !oppStats) return [];
    // Tallied whole-match too: the statistics only the points carry (return
    // winners) have no published figure to fall back on.
    const youDerived = tallySide(points, youIsPlayer1, lobKeys);
    const oppDerived = tallySide(points, !youIsPlayer1, lobKeys);

    return groups.map((group) => {
      const published = buildStatRows(group.configs, youStats, oppStats);
      return {
        title: group.title,
        rows: withPointRows(group.configs, published, youDerived, oppDerived),
      };
    });
  }, [groups, youStats, oppStats, youIsPlayer1, points, lobKeys]);

  // Each row's three cuts, keyed `Aces|you`, for `useCutCounts`. `both` is a
  // cut of its own, not `you + opp`: a row's own cut carries no side, so it
  // also admits what neither side's does — the rare two-shot "winner" the
  // server won on Return winners, every point a won-row's sides did not win —
  // and the readout must say what the tab will actually list.
  const cuts = useMemo(
    () =>
      Object.fromEntries(
        groups
          .flatMap((group) => group.configs)
          .flatMap(({ label, cut, sideBy, sideWon }) =>
            cut
              ? [
                  [`${label}|both`, cut],
                  [`${label}|you`, sideCut(cut, "you", sideBy, sideWon)],
                  [`${label}|opp`, sideCut(cut, "opp", sideBy, sideWon)],
                ]
              : [],
          ),
      ) as Record<string, FilmCut>,
    [groups],
  );
  const counts = useCutCounts(cuts);

  if (sections.length === 0) return null;

  const handlersFor = (
    row: string,
    zone: Zone,
    watch?: () => void,
  ): TargetHandlers => ({
    onMouseEnter: () => setHover({ row, zone }),
    // Leaving a number hands the hover back to its row, which the cursor is
    // still inside; leaving the label is the row's own mouseleave.
    onMouseLeave: () =>
      zone === "row"
        ? undefined
        : setHover((current) =>
            current?.row === row ? { row, zone: "row" } : current,
          ),
    onFocus: () => setHover({ row, zone }),
    onBlur: () =>
      setHover((current) =>
        current?.row === row && current.zone === zone ? null : current,
      ),
    onPointerDown: (e) => {
      if (fingerTap.press(e, hover?.row === row && hover.zone === zone)) {
        setHover({ row, zone });
      }
    },
    onClick: () => fingerTap.click(watch, () => setHover(null)),
  });

  /**
   * One row's readouts and click-throughs, for the table to lay over its
   * static row. Every figure with something to say hovers the same way; only
   * a cut with points behind it on a match with a playable video clicks
   * through.
   */
  const interaction = (row: H2HRow): RowInteraction => {
    const noun = row.noun ?? "points";
    const names = { you: youName, opp: oppName };
    const hasVideo = meta.hasPlayableVideo;
    const noVideoLine = !hasVideo && !meta.readOnly;

    // One figure's readout and target.
    const cell = (side: "you" | "opp") => {
      const name = names[side];
      const content = figureReadout(row, side, name, {
        hasVideo,
        noVideoLine,
        count: counts[`${row.label}|${side}`] ?? 0,
      });
      if (!hasReadout(content)) {
        return { content: null, target: undefined };
      }
      // A dash has no figure to read out; its note follows the name.
      const figure = row[side].display
        ? `${row.label}, ${name}: ${figureWords(row, side)}`
        : `${row.label}, ${name}`;
      const { footer } = content;
      const watch = () =>
        actions.watchCut(
          sideCut(row.cut!, side, row.sideBy, row.sideWon),
          `${row.label} · ${name}`,
          "head_to_head",
        );
      const target: FigureTarget =
        footer?.kind === "watch"
          ? {
              onClick: watch,
              label: `${figure}. ${watchLabel(footer.count, noun)}`,
              handlers: handlersFor(row.label, side, watch),
            }
          : {
              label: [figure, tailWords(content)].filter(Boolean).join(". "),
              handlers: handlersFor(row.label, side),
            };
      return { content, target };
    };
    const you = cell("you");
    const opp = cell("opp");

    const rowContent = rowReadout(row, names, {
      hasVideo,
      noVideoLine,
      count: counts[`${row.label}|both`] ?? 0,
    });
    const rowHasReadout = hasReadout(rowContent);
    const rowFooter = rowContent.footer;
    const rowWatchable = rowFooter?.kind === "watch";

    const active = hover?.row === row.label ? hover.zone : null;
    // One hover at a time: the label (and any part of the row that is not a
    // figure) washes the row; a figure washes itself alone. A row with
    // nothing to say does not wash.
    const rowLit = active === "row" && rowHasReadout;
    const readout = (
      <Readout open={active === "row"} align="start" content={rowContent} />
    );
    // The label's target is stretched over the whole row by its `::after`,
    // so the hit area is exactly the row's wash; the figures sit above it
    // (`z-[1]`) with their own. The target itself stays unpositioned so the
    // `::after` resolves against the row, and the readout anchors to the
    // label text instead (`RowLabel`). The ring moves onto the `::after` too,
    // so focus draws the same box the wash does.
    const label = (
      <RowLabel label={row.label}>
        {rowWatchable && (
          <CirclePlay
            aria-hidden="true"
            strokeWidth={1.5}
            className={cn(
              // In a narrow pane it sits in the gap before the figures, so the
              // name keeps the width the glyph would hold while invisible.
              "h-3 w-3 shrink-0 text-[var(--ink-900)] transition-[opacity,transform] motion-reduce:transform-none @max-[520px]:absolute @max-[520px]:left-full @max-[520px]:ml-1",
              EASE,
              rowLit ? "translate-x-0 opacity-100" : "-translate-x-1 opacity-0",
            )}
          />
        )}
        {readout}
      </RowLabel>
    );

    return {
      lit: rowLit,
      onMouseEnter: () =>
        setHover((current) =>
          current?.row === row.label
            ? current
            : { row: row.label, zone: "row" },
        ),
      onMouseLeave: () =>
        setHover((current) => (current?.row === row.label ? null : current)),
      label: rowWatchable ? (
        <button
          type="button"
          aria-label={`${row.label}, both players. ${watchLabel(rowFooter.count, noun)}`}
          data-focus-ring="none"
          {...handlersFor(row.label, "row", () =>
            actions.watchCut(row.cut!, rowCutLabel(row), "head_to_head"),
          )}
          className={cn(
            "flex min-w-0 flex-1 cursor-pointer items-center self-stretch border-0 bg-transparent p-0 pr-3 text-left text-[12px] transition-colors @max-[520px]:-mr-3 @max-[520px]:pr-0",
            EASE,
            STRETCHED,
            rowLit ? "text-[var(--ink-900)]" : "text-[var(--ink-600)]",
          )}
        >
          {label}
        </button>
      ) : (
        <span
          // Focusable only when it has something to say, so a keyboard gets
          // the same readout a hover does.
          {...(rowHasReadout && {
            tabIndex: 0,
            role: "note",
            "aria-label": `${row.label}. ${readoutWords(rowContent)}`,
            "data-focus-ring": "none",
            ...handlersFor(row.label, "row"),
          })}
          className={cn(LABEL_SLOT, rowHasReadout && STRETCHED)}
        >
          {label}
        </span>
      ),
      you: {
        washed: active === "you",
        target: you.target,
        readout: (
          <Readout open={active === "you"} align="end" content={you.content} />
        ),
      },
      opp: {
        washed: active === "opp",
        target: opp.target,
        readout: (
          <Readout open={active === "opp"} align="end" content={opp.content} />
        ),
      },
    };
  };

  return (
    <HeadToHeadTable
      sectionRef={cardRef}
      tour="head-to-head"
      groups={sections}
      youName={youName}
      oppName={oppName}
      caption={`Whole match · ${points.length} points`}
      interaction={interaction}
    />
  );
}
