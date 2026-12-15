import type { CSSProperties } from "react";
import Link from "next/link";
import type {
  AskSourceMatch,
  AskTreeBranch,
  AskTreeVisual,
} from "@/lib/services/ask/events";
import { watchHref } from "@/lib/services/ask/figure-video";
import { cn } from "@/lib/utils";
import { barWidth, type TreeNode, treeLayout } from "./visual-geometry";
import {
  ROW_LABEL,
  VisualFrame,
  WATCH_LINK,
  WATCH_ROW,
  WatchMark,
} from "./visual-frame";

const SHARE = "var(--viz-you)";

/**
 * The tree is one grid: every row and every nested list is a subgrid of it,
 * so the label column is as wide as the longest label plus its indent (the
 * nested lists' hairline margin and padding count toward it) and the bar
 * tracks and figure columns line up at every depth. Past `LABEL_CAP` a label
 * wraps rather than squeezing the bars below 24px.
 *
 * Under 30rem of room (a phone) the bar has no width to spare beside the
 * label, so each leaf turns into two lines: the label, with the bar under it
 * across the label column, and the figures beside both. The labels keep the
 * width the bar gave up instead of wrapping word by word.
 */
const LABEL_CAP = "260px";
const figureColumns = (hasPart: boolean) =>
  `auto${hasPart ? " auto" : ""} auto`;
const wideColumns = (hasPart: boolean) =>
  `fit-content(${LABEL_CAP}) minmax(24px,1fr) ${figureColumns(hasPart)}`;
const narrowColumns = (hasPart: boolean) =>
  `minmax(0,1fr) ${figureColumns(hasPart)}`;
/** A row or list that takes its columns from the tree's grid. */
const SUBGRID = "col-span-full grid grid-cols-subgrid";
/** Each variant applies only when the tree is phone-narrow. */
const NARROW = {
  grid: "[grid-template-columns:var(--tree-wide)] @max-[30rem]/tree:gap-x-2.5 @max-[30rem]/tree:[grid-template-columns:var(--tree-narrow)]",
  row: "@max-[30rem]/tree:gap-y-1 @max-[30rem]/tree:py-1",
  label: "@max-[30rem]/tree:col-start-1 @max-[30rem]/tree:row-start-1",
  bar: "@max-[30rem]/tree:col-start-1 @max-[30rem]/tree:row-start-2",
  figure: "@max-[30rem]/tree:row-span-2 @max-[30rem]/tree:min-w-0",
  barHead: "@max-[30rem]/tree:hidden",
};

/**
 * A play tree: the serve +1 breakdown's patterns, or the plays, as
 * branches under their first step — "T serve", then each +1 under it — each
 * leaf with a bar for its share (the points won, the shots missed) and its
 * cells beside it in the server's own text. The steps shared by several
 * branches are drawn once, so twelve rows read as a tree of four, and the
 * hairline down each group is the branch line.
 *
 * The cells stand in right-aligned columns named once at the top (the
 * count, the part, the share), so every track ends at the same x and the
 * figures scan down a line; the label column is shared across levels, so
 * the tracks start together too and no label wraps to fit a fixed width.
 * The share is the column the bar draws, so it reads in full ink.
 *
 * Nothing here is a number of the component's own: the bar is geometry over
 * the share cell, the counts are printed as sent. Over one source match, a
 * leaf whose branch carries a filter (`watch`) is a link to that match's
 * film on exactly the points it counted (`tree.ts`, `figure-video.ts`).
 */
export function TreeVisual({
  visual,
  sources,
}: {
  visual: AskTreeVisual;
  sources?: readonly AskSourceMatch[] | null;
}) {
  const matchId = sources?.length === 1 ? sources[0].matchId : null;
  const nodes = treeLayout(visual.branches);
  const hasPart = Boolean(visual.partLabel);
  const leaf = (node: TreeNode, depth: number) => {
    const branch = visual.branches[node.branch ?? -1];
    if (!branch) return null;
    const href =
      matchId && branch.watch ? watchHref(matchId, branch.watch) : null;
    return (
      <li
        key={`${depth}-${node.branch}`}
        data-ask-tree-branch=""
        data-ask-row=""
        // The branches arrive in the order they were written — most played
        // first — whichever group each lands in.
        style={{ "--ask-row": node.branch } as CSSProperties}
        className={cn(
          SUBGRID,
          "min-h-[30px] items-center",
          NARROW.row,
          WATCH_ROW,
        )}
      >
        {href ? (
          <Link
            href={href}
            data-ask-tree-watch=""
            className={cn(WATCH_LINK, ROW_LABEL, "text-pretty", NARROW.label)}
          >
            {node.label}
            <WatchMark />
          </Link>
        ) : (
          <span className={cn(ROW_LABEL, "text-pretty", NARROW.label)}>
            {node.label}
          </span>
        )}
        <span
          aria-hidden="true"
          className={cn(
            "h-1.5 min-w-0 overflow-hidden rounded-[3px] bg-[var(--ink-100)]",
            NARROW.bar,
          )}
        >
          <span
            data-ask-grow=""
            className="block h-full rounded-[3px]"
            style={{
              width: `${barWidth(branch.share.value)}%`,
              background: SHARE,
            }}
          />
        </span>
        <BranchFigures visual={visual} branch={branch} />
      </li>
    );
  };
  const group = (node: TreeNode, depth: number) => (
    <li
      key={`${depth}-${node.label}`}
      data-ask-tree-group=""
      className={cn(SUBGRID, "gap-y-1")}
    >
      <span className="col-span-full text-[12px] font-medium text-[var(--ink-900)]">
        {node.label}
      </span>
      <ul
        className={cn(
          SUBGRID,
          "m-0 ml-1.5 list-none border-l border-[var(--border-hairline)] p-0 pl-3",
        )}
      >
        {node.children.map((child) =>
          child.branch !== undefined
            ? leaf(child, depth + 1)
            : group(child, depth + 1),
        )}
      </ul>
    </li>
  );

  return (
    <VisualFrame kind="tree" caption={visual.caption}>
      <div className="@container/tree max-w-[600px]">
        <div
          className={cn("grid gap-x-3 gap-y-2", NARROW.grid)}
          style={
            {
              "--tree-wide": wideColumns(hasPart),
              "--tree-narrow": narrowColumns(hasPart),
            } as CSSProperties
          }
        >
          {/* The figure columns' names, once, over the figure columns. */}
          <div
            aria-hidden="true"
            className={cn(
              SUBGRID,
              "items-end text-right text-[11px] whitespace-nowrap text-[var(--ink-600)]",
            )}
          >
            <span />
            <span className={NARROW.barHead} />
            <span>{visual.countLabel}</span>
            {hasPart && <span>{visual.partLabel}</span>}
            <span>{visual.shareLabel}</span>
          </div>
          <ul className={cn(SUBGRID, "m-0 list-none gap-y-3 p-0")}>
            {nodes.map((node) =>
              node.branch !== undefined ? leaf(node, 0) : group(node, 0),
            )}
          </ul>
        </div>
      </div>
      <p className="sr-only">
        {visual.levels.join(", then ")}: {visual.branches.length}{" "}
        {visual.branches.length === 1 ? "branch" : "branches"}, most played
        first.
      </p>
    </VisualFrame>
  );
}

/**
 * The branch's cells, one per column: the count and the part quiet, the
 * share in full ink. Each is named for a screen reader, since the column
 * heads are drawn for the eye alone.
 */
function BranchFigures({
  visual,
  branch,
}: {
  visual: AskTreeVisual;
  branch: AskTreeBranch;
}) {
  const cell = cn(
    "min-w-9 text-right text-[12px] whitespace-nowrap tabular-nums",
    NARROW.figure,
  );
  return (
    <>
      <span data-ask-after="" className={cn(cell, "text-[var(--ink-600)]")}>
        <span className="sr-only">{visual.countLabel} </span>
        {branch.count.text}
      </span>
      {visual.partLabel && (
        <span data-ask-after="" className={cn(cell, "text-[var(--ink-600)]")}>
          <span className="sr-only">{visual.partLabel} </span>
          {branch.part?.text ?? ""}
        </span>
      )}
      <span
        data-ask-after=""
        className={cn(cell, "text-[13px] font-medium text-[var(--ink-900)]")}
      >
        <span className="sr-only">{visual.shareLabel} </span>
        {branch.share.text}
      </span>
    </>
  );
}
