"use client";

import { Fragment, useState } from "react";
import {
  ArrowLeftRight,
  Ban,
  CornerDownRight,
  Merge,
  MoreHorizontal,
  Plus,
  RotateCcw,
  Rows2,
  Trash2,
  Undo2,
  type LucideIcon,
} from "lucide-react";
import {
  FloatMenu,
  FloatMenuItem,
  FloatMenuDivider,
  type FloatMenuTone,
} from "@/components/ui/float-menu";
import { UnseenItem } from "./label-menu-unseen";
import { canSeePoint, isUnseen } from "@/lib/services/labels/unseen";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { cn } from "@/lib/utils";
import type { LabelPointPatch } from "@/lib/services/labels/edit";
import { deriveEnding } from "@/lib/services/labels/ending-derived";
import {
  isNonPointEnding,
  type LabelPoint,
} from "@/lib/services/labels/session";
import { planGameSplit } from "@/lib/services/labels/game-shift";
import {
  destinationServerIn,
  gameInSetOf,
  moveNeedsServerSwitch,
  neighbourGames,
} from "@/lib/services/labels/operations";
import {
  canSwitchPlayers,
  moveSwapsPlayers,
  rowsContradictServer,
  servingShot,
} from "@/lib/services/labels/player-swap";
import { combineNeighbour } from "@/lib/services/labels/point-combine";
import { shownSetNumber } from "@/lib/services/labels/score";
import { sharesVendorRally } from "@/lib/services/labels/point-split";
import { pointResetScope } from "@/lib/services/labels/reset";
import {
  allows,
  type EditContext,
  type LabelRowOperations,
  type RailAction,
} from "./label-row-parts";
import { MenuPairRow } from "./label-menu-pair";

/**
 * The patch that makes a let or a non-point a played point again: the ending
 * its rows describe (`deriveEnding` — with the winner when they settle one
 * the point does not hold, as `endingPatchForShotChange` writes it), else
 * the ending it was seeded with, else none. `ghosts` is whether the session
 * draws the site's removed strokes as ghosts (`drawsGhosts`).
 */
export function countPointPatch(
  point: Pick<LabelPoint, "winner" | "shots" | "seed">,
  ghosts: boolean,
): Pick<LabelPointPatch, "ending" | "ended_by" | "winner"> {
  const derived = deriveEnding(point, ghosts);
  if (derived) {
    return {
      ending: derived.ending,
      ended_by: derived.endedBy,
      ...(derived.winner !== null && derived.winner !== point.winner
        ? { winner: derived.winner }
        : {}),
    };
  }
  const seeded = point.seed?.ending ?? null;
  if (seeded !== null && !isNonPointEnding(seeded)) {
    return { ending: seeded, ended_by: point.seed?.ended_by ?? null };
  }
  return { ending: null };
}

/**
 * What the ⋯ menu can ask for on `point`, as plain data.
 *
 * - `addAbove` / `addBelow`: an empty point beside this one, in its game.
 * - `combineAbove` / `combineBelow`: only when that neighbour is in the same
 *   game (point-combine.ts).
 * - `switchPlayers`: on every live point with a stroke that names a hitter
 *   (player-swap.ts). When the rows contradict the server it `contradicts`, and
 *   the menu tags it.
 * - `markLet` / `markNotAPoint`: one point patch; null once the point is
 *   either. `countPoint` puts the ending back (`countPointPatch`).
 * - `move`: the games either side of the point; empty with no neighbouring
 *   game.
 * - `reset`: only on a changed point with a stored seed, and not while another
 *   live point was built from one of its vendor rallies (`sharesVendorRally`):
 *   half of a split is not `unchanged`.
 * - `remove`: always.
 */
export function pointMenuActions(
  point: LabelPoint,
  context: Pick<
    EditContext,
    | "points"
    | "names"
    | "adScoring"
    | "matchTiebreakSet"
    | "startScore"
    | "onPatchPoint"
  > & {
    /** Whether a site-removed stroke is a ghost here; a stroke by default. */
    ghosts?: boolean;
  },
  operations: LabelRowOperations,
): {
  addAbove: () => void;
  addBelow: () => void;
  combineAbove: { description: string; run: () => void } | null;
  combineBelow: { description: string; run: () => void } | null;
  switchPlayers: {
    description: string;
    /** The rows say the other side served. */
    contradicts: boolean;
    run: () => void;
  } | null;
  markLet: (() => void) | null;
  markNotAPoint: (() => void) | null;
  countPoint: (() => void) | null;
  move: {
    key: string;
    label: string;
    /** What moving changes besides the game; the console asks before it does. */
    tag?: string;
    run: () => void;
  }[];
  /** "Start a new game here": null at a game's first point or in a tiebreak. */
  newGame: (() => void) | null;
  reset: (() => void) | null;
  remove: () => void;
} {
  const number = point.pointIndex + 1;
  // The set the video opens in, as the rows store it.
  const openingSet =
    context.points.find(
      (p) =>
        p.status !== "deleted" && p.setNumber !== null && p.gameNumber !== null,
    )?.setNumber ?? undefined;
  const above = combineNeighbour(context.points, point.id, "above");
  const below = combineNeighbour(context.points, point.id, "below");
  const contradicts = rowsContradictServer(point);
  const serveHitter = contradicts ? servingShot(point.shots)?.hitter : null;
  const uncounted = isNonPointEnding(point.ending);
  const patch = (values: LabelPointPatch) => () =>
    context.onPatchPoint?.(point.id, values);
  return {
    addAbove: () => operations.onInsertPoint(point.id, "before"),
    addBelow: () => operations.onInsertPoint(point.id, "after"),
    combineAbove: above
      ? {
          description: `Point ${number}'s shots join point ${above.pointIndex + 1}`,
          run: () => operations.onCombinePoints(point.id, "above"),
        }
      : null,
    combineBelow: below
      ? {
          description: `Point ${below.pointIndex + 1}'s shots join point ${number}`,
          run: () => operations.onCombinePoints(point.id, "below"),
        }
      : null,
    switchPlayers: canSwitchPlayers(point)
      ? {
          description:
            contradicts && point.server && serveHitter
              ? `${context.names[point.server]} serves this game, but ${context.names[serveHitter]} hits the serve here`
              : point.winner
                ? "Every shot changes hands, and so does who won it"
                : "Every shot changes hands",
          contradicts,
          run: () => operations.onSwitchPlayers(point.id),
        }
      : null,
    markLet: uncounted ? null : patch({ ending: "let_replayed" }),
    markNotAPoint: uncounted ? null : patch({ ending: "not_a_point" }),
    countPoint: uncounted
      ? patch(countPointPatch(point, context.ghosts ?? false))
      : null,
    newGame:
      operations.onStartGame &&
      "ok" in
        planGameSplit(
          context.points.map((p) => ({ ...p, shots: [] })),
          point.id,
        )
        ? () => operations.onStartGame?.(point.id)
        : null,
    move: neighbourGames(context.points, point.id).map((game) => {
      const server = destinationServerIn(context.points, point.id, game);
      return {
        key: `${game.setNumber}-${game.gameNumber}`,
        label:
          game.setNumber === point.setNumber
            ? `Move to game ${gameInSetOf(context.points, game)}`
            : `Move to set ${shownSetNumber(game.setNumber, openingSet, context.startScore ?? null)}, game ${gameInSetOf(context.points, game)}`,
        tag:
          server === null || !moveNeedsServerSwitch(point, server)
            ? undefined
            : moveSwapsPlayers(point, server)
              ? "players switch"
              : "server changes",
        run: () => operations.onMovePoint(point.id, game),
      };
    }),
    reset: pointResetScope(point, sharesVendorRally(point, context.points))
      ? () => operations.onAskResetPoint(point.id)
      : null,
    remove: () => operations.onAskDeletePoint(point.id),
  };
}

/** Every point-menu item's permission: none allowed, no ⋯ at all. */
const POINT_MENU_ACTIONS: readonly RailAction[] = [
  "insertPoint",
  "combinePoints",
  "switchPlayers",
  "letOrNotAPoint",
  "movePoint",
  "gameBoundary",
  "resetPoint",
  "deletePoint",
];

/**
 * The row's ⋯: a 22px trigger in the rail's ink, over the menu Check match has
 * (`clean-point-list.tsx`): one line a row, a rule between what is done to the
 * point and which game it is in, an arrow each way where an action has a
 * direction, and an amber tag for what the words cannot say. What is done to a
 * whole game is on the game's own name (`LabelGameBand`), and a game with a
 * point too many asks about it in its own row. Undo covers a wrong guess.
 */
export function PointMenu({
  point,
  number,
  edit,
  operations,
  menu = "dark",
  ghosts = false,
}: {
  point: LabelPoint;
  number: number;
  edit: EditContext;
  operations: LabelRowOperations;
  /** The menu's tone: portalled, so the rail's palette does not reach it. */
  menu?: FloatMenuTone;
  /** Whether the well draws site-removed strokes as ghosts (`drawsGhosts`). */
  ghosts?: boolean;
}) {
  const [open, setOpen] = useState(false);
  if (!POINT_MENU_ACTIONS.some((action) => allows(edit, action))) return null;
  return (
    <span
      data-cell=""
      className="flex justify-end"
      onClick={(event) => event.stopPropagation()}
    >
      {/* The tooltip hides while open: the menu already says its name. */}
      <ChromeTooltip label="Point actions" side="top" hidden={open}>
        <span className="inline-flex">
          <FloatMenu
            open={open}
            onOpenChange={setOpen}
            width={236}
            tone={menu}
            label={`Point ${number} actions`}
            trigger={
              <button
                type="button"
                aria-label={`Point ${number} actions`}
                aria-haspopup="menu"
                aria-expanded={open}
                data-point-menu=""
                className={cn(
                  "flex size-[22px] shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] transition-[color,background-color,scale] duration-200 hover:bg-white/[0.08] hover:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none active:scale-[0.96] active:duration-100 motion-reduce:active:scale-100",
                  open ? "bg-white/[0.08] text-white" : "text-white/55",
                )}
              >
                <MoreHorizontal
                  className="size-3.5"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
            }
          >
            {/* Planned only while open: it scans every row, and a closed menu
                on every row would do it per render. */}
            {open ? (
              <PointMenuItems
                point={point}
                edit={edit}
                operations={operations}
                tone={menu}
                ghosts={ghosts}
                close={() => setOpen(false)}
              />
            ) : null}
          </FloatMenu>
        </span>
      </ChromeTooltip>
    </span>
  );
}

/** What the open menu lists. */
export function PointMenuItems({
  point,
  edit,
  operations,
  tone,
  ghosts,
  close,
}: {
  point: LabelPoint;
  edit: EditContext;
  operations: LabelRowOperations;
  tone: FloatMenuTone;
  ghosts: boolean;
  close: () => void;
}) {
  const plan = pointMenuActions(point, { ...edit, ghosts }, operations);
  // What this rail may change (`RailAction`); the console allows everything.
  const may = (action: RailAction) => allows(edit, action);
  const dark = tone === "dark";
  const item = (
    label: string,
    Icon: LucideIcon,
    run: (() => void) | null | undefined,
    tag?: string,
  ) =>
    run ? (
      <FloatMenuItem
        key={label}
        label={label}
        className="items-center rounded-[var(--radius-button)]"
        meta={
          tag ? (
            <span
              data-menu-tag=""
              className={cn(
                "whitespace-nowrap",
                dark ? "text-[rgb(252,211,77)]" : "text-[var(--warning-text)]",
              )}
            >
              {tag}
            </span>
          ) : undefined
        }
        icon={
          <Icon
            className={cn(
              "-mt-px size-3",
              dark ? "text-white/50" : "text-[var(--ink-500)]",
            )}
            strokeWidth={1.5}
            aria-hidden="true"
          />
        }
        onSelect={() => {
          close();
          run();
        }}
      />
    ) : null;
  const unseen = isUnseen(point);
  const setUnseen = operations.onSetUnseen;
  const groups: { name: string; rows: React.ReactNode[] }[] = [
    {
      name: "Seen",
      rows: [
        // Nobody said who won it: there would be nothing left of the point.
        may("letOrNotAPoint") &&
        setUnseen &&
        point.winner !== null &&
        !isNonPointEnding(point.ending) &&
        (!unseen || canSeePoint(point)) ? (
          <UnseenItem
            key="unseen"
            label="Can’t see this point"
            chosen={unseen}
            tone={tone}
            onSelect={() => {
              close();
              setUnseen([point.id], !unseen);
            }}
          />
        ) : null,
      ],
    },
    {
      name: "Point",
      rows: [
        may("insertPoint") ? (
          <MenuPairRow
            key="add"
            label="Add a point"
            Icon={Plus}
            above={{ run: plan.addAbove }}
            below={{ run: plan.addBelow }}
            close={close}
            tone={tone}
          />
        ) : null,
        may("combinePoints") && (plan.combineAbove || plan.combineBelow) ? (
          <MenuPairRow
            key="combine"
            label="Combine with point"
            Icon={Merge}
            above={
              plan.combineAbove && {
                run: plan.combineAbove.run,
                says: plan.combineAbove.description,
              }
            }
            below={
              plan.combineBelow && {
                run: plan.combineBelow.run,
                says: plan.combineBelow.description,
              }
            }
            close={close}
            tone={tone}
          />
        ) : null,
        may("switchPlayers")
          ? item(
              "Switch players",
              ArrowLeftRight,
              plan.switchPlayers?.run,
              // The serve was hit by the player who is not the point's
              // server: the cue that this is the point to switch.
              plan.switchPlayers?.contradicts ? "serve disagrees" : undefined,
            )
          : null,
        ...(may("letOrNotAPoint")
          ? [
              item("Mark as a let", RotateCcw, plan.markLet),
              item("Not a point", Ban, plan.markNotAPoint),
              item("Count this point", Undo2, plan.countPoint),
            ]
          : []),
        may("resetPoint") ? item("Reset point", RotateCcw, plan.reset) : null,
        may("deletePoint") ? item("Delete point", Trash2, plan.remove) : null,
      ],
    },
    {
      name: "Game",
      rows: [
        ...(may("movePoint")
          ? plan.move.map((game) =>
              item(game.label, CornerDownRight, game.run, game.tag),
            )
          : []),
        ...(may("gameBoundary")
          ? [item("Start a new game here", Rows2, plan.newGame)]
          : []),
      ],
    },
  ];
  return groups
    .map((group) => ({ ...group, rows: group.rows.filter(Boolean) }))
    .filter((group) => group.rows.length > 0)
    .map((group, i) => (
      <Fragment key={group.name}>
        {i > 0 ? <FloatMenuDivider /> : null}
        {group.rows}
      </Fragment>
    ));
}
