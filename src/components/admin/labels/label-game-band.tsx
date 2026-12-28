"use client";

import { memo, useMemo, useState } from "react";
import {
  ArrowLeftRight,
  ChevronDown,
  GripVertical,
  ListOrdered,
  Lock,
  Merge,
  type LucideIcon,
} from "lucide-react";
import {
  FloatMenu,
  FloatMenuDivider,
  FloatMenuItem,
  type FloatMenuTone,
} from "@/components/ui/float-menu";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { cn } from "@/lib/utils";
import {
  gameFirstServer,
  gameTypeOf,
  livePointsOfGame,
} from "@/lib/services/labels/game-operations";
import type {
  GameCombineDirection,
  GameCombineOption,
} from "@/lib/services/labels/game-shift";
import type { LabelGame } from "@/lib/services/labels/operations";
import {
  gameKey,
  type LabelGameBand as LabelGameBandScore,
  type LabelGameOutcome,
} from "@/lib/services/labels/score";
import type {
  LabelGameType,
  LabelPoint,
  LabelSide,
} from "@/lib/services/labels/session";
import { canSeePoint, isUnseenGame } from "@/lib/services/labels/unseen";
import { shortName, type SideNames } from "./label-format";
import { MenuPairRow, type PairWay } from "./label-menu-pair";
import { UnseenItem } from "./label-menu-unseen";

/**
 * What one game band says, as plain data. Read off the game's live points: the
 * type is its first live point's, the server its first live point's that names
 * one.
 */
export interface GameBandModel {
  game: LabelGame;
  /** "Set 2", or null for a match tiebreak — it stands in place of a set. */
  setLabel: string | null;
  /** "Game 3", "Tiebreak" or "Match tiebreak". */
  gameLabel: string;
  type: LabelGameType;
  /** Games won in the set before this one, p1 first: "2–1". */
  score: string;
  server: LabelSide | null;
  /** The game's place in its set, from 1. */
  gameInSet: number;
  /**
   * The labeller dragged this game's start (game-boundary.ts): its first live
   * point holds `gameStartLocked`. The band says so ("set by you").
   */
  locked: boolean;
}

export function gameBandModel(
  band: LabelGameBandScore,
  points: readonly LabelPoint[],
): GameBandModel {
  const game = { setNumber: band.setNumber, gameNumber: band.gameNumber };
  const live = livePointsOfGame(points, game);
  const type = gameTypeOf(live);
  return {
    game,
    setLabel:
      type === "match_tiebreak"
        ? null
        : `Set ${band.setShown ?? band.setNumber}`,
    gameLabel:
      type === "game" ? `Game ${band.gameInSet}` : GAME_TYPE[type].label,
    type,
    score: band.gamesBefore,
    server: gameFirstServer(live),
    gameInSet: band.gameInSet,
    locked: live[0]?.gameStartLocked === true,
  };
}

/** "<player> serves" — "serves first" in a tiebreak, where the serve rotates. */
export function gameBandServes(model: GameBandModel, names: SideNames): string {
  if (!model.server) return "No server";
  return `${names[model.server]} ${model.type === "game" ? "serves" : "serves first"}`;
}

/**
 * How the game ended, at the band's end: "Vargas · 4–2" for a settled game,
 * "Unfinished · 30–40" for one the points leave short (drawn in amber), and
 * "Vargas · 4–2 · 2 extra" for one with rows past its end.
 */
export function gameBandOutcome(
  outcome: LabelGameOutcome,
  names: SideNames,
): { text: string; amber: boolean } {
  switch (outcome.kind) {
    case "decided":
      return {
        text: `${names[outcome.winner]} · ${outcome.score}`,
        amber: false,
      };
    case "unfinished":
      return { text: `Unfinished · ${outcome.score}`, amber: true };
    case "overflow":
      return {
        text: `${names[outcome.winner]} · ${outcome.score} · ${outcome.extra} extra`,
        amber: false,
      };
  }
}

const GAME_TYPE: Record<LabelGameType, { label: string; make: string }> = {
  game: { label: "Game", make: "Make it an ordinary game" },
  tiebreak: { label: "Tiebreak", make: "Make it a tiebreak" },
  match_tiebreak: { label: "Match tiebreak", make: "Make it a match tiebreak" },
};

/** An action in the game menu, under its type rows: it does, it is not a state. */
export interface GameBandMenuAction {
  key: string;
  label: string;
  description: string;
  run: () => void;
}

/**
 * "Combine with game above / below" for the game menu, where the game has
 * that neighbour (`combine`, game-shift.ts `gameCombineOptions`). The lower
 * game's points always join the upper, so the words say which game goes.
 */
export function gameBandCombineActions(
  game: LabelGame,
  combine: GameCombineOption | undefined,
  onCombineGames:
    ((gameKey: string, direction: GameCombineDirection) => void) | undefined,
): GameBandMenuAction[] {
  if (!combine || !onCombineGames) return [];
  const key = gameKey(game);
  const after = "The servers and scores after it are checked again";
  return [
    ...(combine.above === undefined
      ? []
      : [
          {
            key: "combine-above",
            label: "Combine with game above",
            description: `This game’s points join game ${combine.above}. ${after}`,
            run: () => onCombineGames(key, "above"),
          },
        ]),
    ...(combine.below === undefined
      ? []
      : [
          {
            key: "combine-below",
            label: "Combine with game below",
            description: `Game ${combine.below}’s points join this game. ${after}`,
            run: () => onCombineGames(key, "below"),
          },
        ]),
  ];
}

export interface GameBandMenuRow {
  key: string;
  label: string;
  run: () => void;
}

/**
 * The game menu's rows beside its combines, as plain data: Check match's
 * (`structureMoves`), each a change and none the state it is in already. The
 * server is one row, the other player; with nobody serving yet, one for each.
 * A match tiebreak stands in place of a set, so only a set's first game is
 * offered it. Picking one hands the request to the console; nothing is
 * written here.
 */
export function gameBandMenus(
  model: GameBandModel,
  names: SideNames,
  handlers: {
    onSetGameType: (game: LabelGame, type: LabelGameType) => void;
    onSetGameServer: (game: LabelGame, server: LabelSide) => void;
  },
): { type: GameBandMenuRow[]; server: GameBandMenuRow[] } {
  return {
    server: (["p1", "p2"] as const)
      .filter((side) => side !== model.server)
      .map((side) => ({
        key: side,
        label: `Switch server to ${shortName(names[side])}`,
        run: () => handlers.onSetGameServer(model.game, side),
      })),
    type: (["game", "tiebreak", "match_tiebreak"] as const)
      .filter(
        (type) =>
          type !== model.type &&
          (type !== "match_tiebreak" || model.gameInSet === 1),
      )
      .map((type) => ({
        key: type,
        label: GAME_TYPE[type].make,
        run: () => handlers.onSetGameType(model.game, type),
      })),
  };
}

/**
 * The points rail's game header type (`film/point-list.tsx`). Copied, not
 * imported: that rail keeps its tones private, so a change there is a change
 * here too.
 */
const BAND_LABEL = "mono text-[9px] tracking-[1.4px] uppercase";
const BAND_META = "mono tabular text-[10px]";

/** What a band's lock means (`GameBandModel.locked`). */
const LOCKED = "You set where this game starts";

/** The band's paint, in the rail's palette: one paint for both grounds. */
const PAINT = {
  band: "flex items-center px-[14px] pt-[13px] pb-[5px]",
  labelInk: "text-white/45",
  metaInk: "text-white/40",
} as const;

/**
 * A game band: the points rail's game header, above the first live point of
 * each `(set_number, game_number)`. Left, "Set N · Game M", "Set N · Tiebreak"
 * or "Match tiebreak"; right, the set's games before it, who serves and —
 * given `outcome` — how the game ended (`gameBandOutcome`). With both
 * callbacks the game's name opens the one menu of what is done to the whole
 * game, its server included; without them the band is the same text.
 *
 * Changing a game here is a request to the console, which owns the write.
 * Memoised with the rail's rows: a band never renders for the film moving on.
 */
export const LabelGameBand = memo(function LabelGameBand({
  band,
  points,
  names,
  outcome,
  onSetGameType,
  onSetGameServer,
  combine,
  onCombineGames,
  onSetUnseen,
  drag,
  dragging = false,
  gripTrack = false,
  menu = "dark",
  question,
}: {
  band: LabelGameBandScore;
  points: readonly LabelPoint[];
  names: SideNames;
  /** The game's `outcome` (`band.outcome`); absent, the band ends at the server. */
  outcome?: LabelGameOutcome;
  /** Both absent: no menus, the band only reads. */
  onSetGameType?: (game: LabelGame, type: LabelGameType) => void;
  onSetGameServer?: (game: LabelGame, server: LabelSide) => void;
  /** The neighbours this game can be combined with; absent, none. */
  combine?: GameCombineOption;
  /** Present with `combine`: the game menu offers the combine actions. */
  onCombineGames?: (gameKey: string, direction: GameCombineDirection) => void;
  /** "Can't see this game", on its live points (unseen.ts); absent, none. */
  onSetUnseen?: (pointIds: readonly string[], unseen: boolean) => void;
  /**
   * Present: the band can be dragged to where the game starts (the rail owns
   * the drop). It gains a grip in the rows' number track, and its name
   * starts where the rows' content does.
   */
  drag?: {
    onStart: (game: LabelGame, event: React.DragEvent) => void;
    onEnd: () => void;
  };
  /** This band is the one in the air. */
  dragging?: boolean;
  /**
   * This rail's bands drag, and without `drag` this is the one that cannot:
   * the match's first. It draws the grip dimmed, and says why on hover.
   */
  gripTrack?: boolean;
  /** The menus' tone: portalled, so the rail's palette does not reach them. */
  menu?: FloatMenuTone;
  /**
   * The game's question, asked after its server in amber with its answers
   * as text links (variant D, the film room's review): "One point too many ·
   * Recheck". It takes the outcome's place. The rail binds the answers.
   */
  question?: {
    text: string;
    title: string;
    actions: readonly { label: string; run: () => void }[];
  } | null;
}) {
  // The model reads every row of the game: once per band and rows, not on
  // every playback crossing.
  const model = useMemo(() => gameBandModel(band, points), [band, points]);
  const serves = gameBandServes(model, names);
  const menus =
    onSetGameType && onSetGameServer
      ? gameBandMenus(model, names, { onSetGameType, onSetGameServer })
      : null;
  const live = useMemo(
    () => livePointsOfGame(points, model.game),
    [points, model],
  );
  const cannotSee = isUnseenGame(live);
  const unseen =
    onSetUnseen && (!cannotSee || live.some(canSeePoint))
      ? {
          chosen: cannotSee,
          run: () =>
            onSetUnseen(
              live.map((p) => p.id),
              !cannotSee,
            ),
        }
      : null;
  const bandName = model.setLabel
    ? `${model.setLabel} · ${model.gameLabel}`
    : model.gameLabel;
  const ended = outcome ? gameBandOutcome(outcome, names) : null;
  // A start the labeller dragged into place: a lock, and what it means on
  // hover. It sits where the band's grip does, since it is the start that is
  // held, and gives way to the grip under the pointer (2026-12-24; "set by
  // you" was printed on every such band before). A band with no grip track
  // has it after the game's name.
  const lockMark = model.locked ? (
    <Lock
      className="size-3 shrink-0 text-white/55"
      strokeWidth={1.8}
      aria-hidden="true"
    />
  ) : null;
  const tail = question ? (
    <span
      data-game-question=""
      className={cn(
        BAND_META,
        "ml-1 flex items-center gap-1.5 text-[var(--rail-amber)]",
      )}
    >
      <ChromeTooltip label={question.title} side="bottom" wrap>
        <span>· {question.text}</span>
      </ChromeTooltip>
      {question.actions.map((action) => (
        <button
          key={action.label}
          type="button"
          // A click on the band's text starts no drag.
          draggable={false}
          onMouseDown={(event) => event.stopPropagation()}
          onClick={action.run}
          className="-my-1 inline-flex h-[22px] items-center rounded-[4px] px-1 underline underline-offset-[3px] transition-colors duration-[var(--duration-hover)] hover:text-white focus-visible:text-white focus-visible:outline-none"
        >
          {action.label}
        </button>
      ))}
    </span>
  ) : ended ? (
    <span
      data-game-outcome={outcome?.kind}
      className={cn(
        BAND_META,
        "ml-1",
        ended.amber ? "text-[var(--rail-amber)]" : PAINT.metaInk,
      )}
    >
      · {ended.text}
    </span>
  ) : null;
  return (
    <div
      data-game-band={`${band.setNumber}-${band.gameNumber}`}
      data-game-key={gameKey(band)}
      data-game-type={model.type}
      data-game-draggable={drag ? "" : undefined}
      draggable={drag ? true : undefined}
      onDragStart={
        drag ? (event) => drag.onStart(model.game, event) : undefined
      }
      onDragEnd={drag?.onEnd}
      className={cn(
        PAINT.band,
        "group/band",
        drag && "cursor-grab active:cursor-grabbing",
        dragging && "opacity-40",
      )}
    >
      {drag || gripTrack ? (
        // The rows' number track (22px, then their 10px gap): the grip sits
        // where a point's number does, and the band's name starts on the
        // rows' own content edge instead of crowding the grip.
        <ChromeTooltip
          label={
            drag
              ? `${LOCKED}. Drag to move it.`
              : "The first game can’t be moved"
          }
          side="top"
          hidden={drag !== undefined && !lockMark}
        >
          <span
            data-game-grip={drag ? "" : undefined}
            data-game-fixed={drag ? undefined : ""}
            data-game-locked={drag && lockMark ? "" : undefined}
            {...(drag
              ? lockMark
                ? { role: "img", "aria-label": LOCKED }
                : { "aria-hidden": true }
              : { role: "img", "aria-label": "The first game can’t be moved" })}
            className="-my-1 mr-[10px] flex h-[22px] w-[22px] shrink-0 items-center justify-center"
          >
            {drag && lockMark ? (
              <span className="flex group-hover/band:hidden">{lockMark}</span>
            ) : null}
            <GripVertical
              className={cn(
                "size-3.5",
                drag && lockMark && "hidden group-hover/band:block",
                drag
                  ? "text-white/35 transition-colors duration-[var(--duration-hover)] group-hover/band:text-white/80"
                  : "text-white/[0.14]",
              )}
              strokeWidth={1.8}
              aria-hidden="true"
            />
          </span>
        </ChromeTooltip>
      ) : null}
      <span className="flex items-center">
        {menus ? (
          <GameMenu
            name={bandName}
            menus={menus}
            combine={gameBandCombineActions(
              model.game,
              combine,
              onCombineGames,
            )}
            unseen={unseen}
            tone={menu}
          />
        ) : (
          <span className={cn(BAND_LABEL, PAINT.labelInk)}>{bandName}</span>
        )}
        {lockMark && !drag ? (
          <ChromeTooltip label={LOCKED} side="top">
            <span
              data-game-locked=""
              role="img"
              aria-label={LOCKED}
              // Past the menu's chevron, which draws over no other mark.
              className={cn("flex", menus ? "ml-5" : "ml-1.5")}
            >
              {lockMark}
            </span>
          </ChromeTooltip>
        ) : null}
      </span>
      <span className="flex-1" />
      <span className={cn(BAND_META, PAINT.metaInk, "flex items-center")}>
        {model.score} · {serves}
        {tail}
      </span>
    </div>
  );
});

/**
 * The game's name, as the one menu of what is done to the whole game: who
 * serves it, the games beside it, and whether it is a tiebreak. It reads as
 * the name always did (Check match's `GameMenu`): the chevron shows only while
 * the band is reached for or the menu is open, so nothing moves.
 */
function GameMenu({
  name,
  menus,
  combine,
  unseen,
  tone,
}: {
  name: string;
  menus: ReturnType<typeof gameBandMenus>;
  combine: readonly GameBandMenuAction[];
  /** "Can't see this game": whether it is so, and the change. */
  unseen: { chosen: boolean; run: () => void } | null;
  tone: FloatMenuTone;
}) {
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const dark = tone === "dark";
  const row = (item: GameBandMenuRow, Icon: LucideIcon) => (
    <FloatMenuItem
      key={item.key}
      label={item.label}
      className="items-center rounded-[var(--radius-button)]"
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
        item.run();
      }}
    />
  );
  const way = (key: string): PairWay | null => {
    const action = combine.find((a) => a.key === key);
    return action ? { run: action.run, says: action.description } : null;
  };
  return (
    <FloatMenu
      open={open}
      onOpenChange={setOpen}
      align="start"
      sideOffset={6}
      width={236}
      tone={tone}
      label={name}
      trigger={
        <button
          type="button"
          data-game-menu=""
          aria-label={`${name} actions`}
          aria-haspopup="menu"
          aria-expanded={open}
          className={cn(
            BAND_LABEL,
            "relative cursor-pointer rounded-[var(--radius-cell)] transition-colors duration-[var(--duration-hover)] after:absolute after:-inset-x-1.5 after:-inset-y-1.5 hover:text-white focus-visible:text-white focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
            open ? "text-white" : PAINT.labelInk,
          )}
        >
          {name}
          <ChevronDown
            className={cn(
              "absolute top-1/2 left-full ml-0.5 size-3 -translate-y-1/2 transition-opacity duration-[var(--duration-hover)] group-focus-within/band:opacity-100 group-hover/band:opacity-100 touch:opacity-100",
              open ? "opacity-100" : "opacity-0",
            )}
            strokeWidth={1.8}
            aria-hidden="true"
          />
        </button>
      }
    >
      {unseen ? (
        <>
          <UnseenItem
            label="Can’t see this game"
            chosen={unseen.chosen}
            tone={tone}
            onSelect={() => {
              close();
              unseen.run();
            }}
          />
          <FloatMenuDivider />
        </>
      ) : null}
      {menus.server.map((item) => row(item, ArrowLeftRight))}
      {combine.length > 0 ? (
        <MenuPairRow
          label="Combine with game"
          Icon={Merge}
          above={way("combine-above")}
          below={way("combine-below")}
          close={close}
          tone={tone}
        />
      ) : null}
      {menus.type.length > 0 ? <FloatMenuDivider /> : null}
      {menus.type.map((item) => row(item, ListOrdered))}
    </FloatMenu>
  );
}
