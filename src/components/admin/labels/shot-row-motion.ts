import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { reducedMotionNow } from "@/components/dashboard/matches/match-detail/film/film-motion";

/**
 * The shots well's motion when the selection moves (↑ ↓, a click) or a stroke
 * is added or deleted. One idea: the lit block, the row and its tray, travels from the
 * old stroke to the new one, and the rows it passes make room.
 *
 * Read and played on the elements (FLIP, Web Animations), so the rows stay
 * plain markup and nothing waits: the selection, the film and the court have
 * moved before the first frame. Only transform, opacity and clip-path move. A
 * held arrow key stacks its steps (`composite: "add"`), and the block carries
 * on from wherever it had got to. Reduced motion keeps the rows' own colour
 * change and moves nothing.
 */
export const SHOT_ROW_MOVE_MS = 200;
const EASE = "cubic-bezier(0.23, 1, 0.32, 1)"; // --ease-out-expo
const NO_WASH = "transparent";

/** What stands under a selected row as part of its block. */
const BLOCK_PART =
  "[data-shot-tray], [data-shot-kind-strip], [data-review-inline-wash]";

/** The element that travels, drawn once in the well (`BlackShotsWell`). */
export const SHOT_GLIDER = "data-shot-glider";

/** A deleted row's stand-in while it shuts; never one of the rows. */
const GONE_ROW = "data-shot-gone";
/** A changed word's fade: `film-changed-word`, as Check match has it. */
const WORD_FADE: KeyframeAnimationOptions = {
  duration: 260,
  easing: "cubic-bezier(0.25, 0.46, 0.45, 0.94)", // --ease-primary
};
/** What an edit can change the words of: a shot's cells, a point's lines. */
const WORDS =
  "[data-cell]:not([data-cell='']), [data-calculated], [data-winner-mark], [data-point-sentence], [data-point-detail], [data-point-score], [data-game-outcome]";

interface Span {
  top: number;
  height: number;
}

/** The point drawn under the open one, which a combine may join to it. */
interface NextPoint {
  id: string;
  el: HTMLElement;
  height: number;
}

interface WellLayout {
  rows: HTMLElement;
  height: number;
  tops: Map<Element, number>;
  shotIds: Set<string>;
  selectedId: string | null;
  /** The lit block's elements, and where they stand. */
  block: HTMLElement[];
  span: Span | null;
  next: NextPoint | null;
}

/** Whether a new layout is a move worth showing, rather than an edit. */
export function movesRows(
  before: Pick<WellLayout, "rows" | "selectedId" | "shotIds">,
  after: Pick<WellLayout, "rows" | "selectedId" | "shotIds">,
): boolean {
  if (before.rows !== after.rows) return false;
  if (before.selectedId !== after.selectedId) return true;
  return (
    [...after.shotIds].some((id) => !before.shotIds.has(id)) ||
    [...before.shotIds].some((id) => !after.shotIds.has(id))
  );
}

/**
 * How something new is uncovered. The row above it sliding up off it uncovers
 * it from its foot; else the rows below slide down off it, from its head.
 */
export function revealFrom(above: number): string {
  return above > 0 ? "inset(100% 0 0 0)" : "inset(0 0 100% 0)";
}

function pointUnder(scroller: HTMLElement, rows: Element): NextPoint | null {
  const well = rows.parentElement;
  const id = well?.dataset.shotsWell;
  const points = [...scroller.querySelectorAll<HTMLElement>("[data-point-id]")];
  const el = points[points.findIndex((p) => p.dataset.pointId === id) + 1];
  if (!id || !el?.dataset.pointId) return null;
  return { id: el.dataset.pointId, el, height: el.offsetHeight };
}

function readWell(scroller: HTMLElement): WellLayout | null {
  const rows = scroller.querySelector<HTMLElement>("[data-shots-well] > *");
  if (!rows) return null;
  const tops = new Map<Element, number>();
  const shotIds = new Set<string>();
  let selected: HTMLElement | null = null;
  for (const el of rows.children as HTMLCollectionOf<HTMLElement>) {
    if (el.hasAttribute(SHOT_GLIDER) || el.hasAttribute(GONE_ROW)) continue;
    tops.set(el, el.offsetTop);
    const id = el.dataset.shotId;
    if (id !== undefined) shotIds.add(id);
    if (id !== undefined && el.dataset.selected !== undefined) selected = el;
  }
  const block: HTMLElement[] = [];
  if (selected) {
    block.push(selected);
    let next = selected.nextElementSibling as HTMLElement | null;
    while (next?.matches(BLOCK_PART)) {
      block.push(next);
      next = next.nextElementSibling as HTMLElement | null;
    }
  }
  const last = block[block.length - 1];
  return {
    rows,
    height: rows.offsetHeight,
    tops,
    shotIds,
    selectedId: selected?.dataset.shotId ?? null,
    block,
    span: selected
      ? {
          top: selected.offsetTop,
          height: last.offsetTop + last.offsetHeight - selected.offsetTop,
        }
      : null,
    next: pointUnder(scroller, rows),
  };
}

const timing: KeyframeAnimationOptions = {
  duration: SHOT_ROW_MOVE_MS,
  easing: EASE,
};

/** From `by` px away to its own place, on top of any move still running. */
function slide(el: Element, by: number) {
  el.animate(
    [{ transform: `translateY(${by}px)` }, { transform: "translateY(0)" }],
    { ...timing, composite: "add" },
  );
}

const at = ({ top, height }: Span) => `translateY(${top}px) scaleY(${height})`;

/**
 * A deleted shot shuts where it stood. React has already taken the row out,
 * so a copy of it, with its tray, is drawn there: closed from its foot as the
 * rows below come up over it, then thrown away.
 */
function shutGone(before: WellLayout, after: WellLayout) {
  let gone: HTMLElement | null = null;
  for (const [el, top] of before.tops) {
    const id = (el as HTMLElement).dataset.shotId;
    if (id !== undefined) {
      gone = after.shotIds.has(id) ? null : shutter(after.rows, top);
    } else if (!el.matches(BLOCK_PART)) gone = null;
    if (!gone || after.tops.has(el)) continue;
    gone.append(stillCopy(el));
  }
}

/** A row's picture: nothing that finds, names or animates the row itself. */
function stillCopy(el: Element): HTMLElement {
  const copy = el.cloneNode(true) as HTMLElement;
  for (const node of [copy, ...copy.querySelectorAll("*")]) {
    for (const { name } of [...node.attributes]) {
      if (name === "id" || name.startsWith("data-")) {
        node.removeAttribute(name);
      }
    }
  }
  copy.classList.remove("film-shot-row-in");
  return copy;
}

/** How long a combine takes, and how far its rows come up. */
const JOIN: KeyframeAnimationOptions = { duration: 250, easing: EASE };
const JOIN_RISE = 24;
/** The joined shots stay lit a moment, so the eye finds what was added. */
const JOIN_LIT: KeyframeAnimationOptions = {
  duration: 900,
  easing: "cubic-bezier(0.25, 0.46, 0.45, 0.94)", // --ease-primary
};

/** The line a point leaves once it is combined into the one above. */
function tombstoneOf(scroller: HTMLElement, pointId: string) {
  return scroller.querySelector<HTMLElement>(
    `[data-combined][data-tombstone-id="${CSS.escape(pointId)}"]`,
  );
}

/**
 * A let joins the point below to the open one: that point goes up into it and
 * its shots come up behind, lit for a moment. Nothing waits for it.
 */
function joinRows(
  before: WellLayout,
  after: WellLayout,
  joined: readonly HTMLElement[],
  tombstone: HTMLElement,
) {
  const box = document.createElement("div");
  box.setAttribute(GONE_ROW, "");
  box.setAttribute("aria-hidden", "true");
  box.inert = true;
  box.className = "pointer-events-none absolute inset-x-0";
  box.style.top = `${before.height}px`;
  box.append(stillCopy(before.next!.el));
  after.rows.append(box);
  const leave = box.animate(
    [
      { opacity: 1, transform: "translateY(0)" },
      { opacity: 0, transform: `translateY(-${JOIN_RISE}px)` },
    ],
    { ...JOIN, duration: 150, fill: "forwards" },
  );
  leave.onfinish = () => box.remove();
  leave.oncancel = () => box.remove();
  for (const el of joined) {
    el.animate(
      [
        { opacity: 0, transform: `translateY(${JOIN_RISE}px)` },
        { opacity: 1, transform: "translateY(0)" },
      ],
      { ...JOIN, delay: 60, fill: "backwards" },
    );
    lightUp(el);
  }
  tombstone.animate([{ opacity: 0 }, { opacity: 1 }], {
    ...JOIN,
    delay: 150,
    fill: "backwards",
  });
}

function lightUp(el: HTMLElement) {
  el.animate([{ backgroundColor: "rgb(255 255 255 / 0.14)" }, {}], JOIN_LIT);
}

/** What a deleted row and its tray shut in, as one. */
function shutter(rows: HTMLElement, top: number): HTMLElement {
  const box = document.createElement("div");
  box.setAttribute(GONE_ROW, "");
  box.setAttribute("aria-hidden", "true");
  box.inert = true;
  box.className = "pointer-events-none absolute inset-x-0";
  box.style.top = `${top}px`;
  rows.append(box);
  const shut = box.animate(
    [
      { opacity: 1, clipPath: "inset(0 0 0 0)" },
      { opacity: 0, clipPath: "inset(0 0 100% 0)" },
    ],
    { ...timing, fill: "forwards" },
  );
  shut.onfinish = () => box.remove();
  shut.oncancel = () => box.remove();
  return box;
}

/**
 * A cell's words, whether it stands as text or as its editor: an empty one
 * is a dash in both, with other words for a reader beside it.
 */
export function wordOf(text: string): string {
  const word = text.trim();
  return word.startsWith("—") ? "—" : word;
}

/**
 * Words an edit changed fade in, wherever they are in the list: the shot's,
 * and the server, score or ending it settled. A time being typed holds no
 * words, so it is neither faded in nor out.
 */
function fadeChangedWords(
  scroller: HTMLElement,
  before: ReadonlyMap<Element, string>,
): Map<Element, string> {
  const now = new Map<Element, string>();
  for (const el of scroller.querySelectorAll(WORDS)) {
    const word = wordOf(el.textContent ?? "");
    now.set(el, word);
    const was = before.get(el);
    if (was && word && was !== word) {
      el.animate([{ opacity: 0 }, {}], WORD_FADE);
    }
  }
  return now;
}

/**
 * Everything drawn under the well, down to the scroller's foot; all but
 * `still`, which plays its own part.
 */
function slideBelow(
  well: HTMLElement,
  scroller: HTMLElement,
  by: number,
  still: Element | null = null,
) {
  const foot = scroller.getBoundingClientRect().bottom + Math.abs(by);
  for (
    let el: Element | null = well;
    el && el !== scroller;
    el = el.parentElement
  ) {
    for (
      let next = el.nextElementSibling;
      next && next.getBoundingClientRect().top < foot;
      next = next.nextElementSibling
    ) {
      if (next !== still) slide(next, by);
    }
  }
}

export function useShotRowMotion(
  scrollerRef: RefObject<HTMLElement | null> | undefined,
) {
  const last = useRef<WellLayout | null>(null);
  const words = useRef<Map<Element, string>>(new Map());
  /** The block's own travel: its element, and the washes held off for it. */
  const travel = useRef<Animation[]>([]);

  // After every commit: a move is read off the rows, not off what caused it.
  useLayoutEffect(() => {
    const scroller = scrollerRef?.current;
    if (!scroller) return;
    // An opacity fade alone, so reduced motion keeps it.
    if (typeof scroller.animate === "function") {
      words.current = fadeChangedWords(scroller, words.current);
    }
    const before = last.current;
    const after = readWell(scroller);
    last.current = after;
    if (!before || !after || !movesRows(before, after)) return;
    if (typeof after.rows.animate !== "function") return;
    const tombstone =
      before.next && before.next.id !== after.next?.id
        ? tombstoneOf(scroller, before.next.id)
        : null;
    const joined = tombstone
      ? ([...after.tops.keys()] as HTMLElement[]).filter(
          (el) =>
            el.dataset.shotId !== undefined &&
            !before.shotIds.has(el.dataset.shotId),
        )
      : [];
    if (reducedMotionNow()) {
      for (const el of joined) lightUp(el);
      return;
    }

    shutGone(before, after);
    if (tombstone) joinRows(before, after, joined, tombstone);
    // Shorter now: the last rows start below its foot and must still show.
    if (before.height > after.height) {
      after.rows.animate(
        [{ overflow: "visible" }, { overflow: "visible" }],
        timing,
      );
    }
    const moved = (el: Element) => {
      const was = before.tops.get(el);
      return was === undefined ? 0 : was - after.tops.get(el)!;
    };
    let above = 0;
    for (const el of after.tops.keys()) {
      if (before.tops.has(el)) {
        above = moved(el);
        if (above !== 0) slide(el, above);
      } else if (!joined.includes(el as HTMLElement)) {
        el.animate(
          [
            { opacity: 0, clipPath: revealFrom(above) },
            { opacity: 1, clipPath: "inset(0 0 0 0)" },
          ],
          timing,
        );
      }
    }
    const grown = before.height - after.height;
    const well = after.rows.parentElement;
    // The rows under a point that joined start from where it stood.
    const shut = tombstone ? before.next!.height - tombstone.offsetHeight : 0;
    if (grown + shut !== 0 && well) {
      slideBelow(well, scroller, grown + shut, tombstone);
    }

    const glider = after.rows.querySelector<HTMLElement>(`[${SHOT_GLIDER}]`);
    if (!glider || !before.span || !after.span) return;
    if (before.selectedId === after.selectedId) return;
    // Where it has got to, when the last step is still running.
    let from = before.span;
    if (travel.current[0]?.playState === "running") {
      const drawn = glider.getBoundingClientRect();
      from = {
        top: drawn.top - after.rows.getBoundingClientRect().top,
        height: drawn.height,
      };
    }
    for (const animation of travel.current) animation.cancel();
    // While it travels the rows at both ends leave the wash to it.
    const ends = new Set([...before.block, ...after.block]);
    travel.current = [
      glider.animate(
        [
          { opacity: 1, transform: at(from) },
          { opacity: 1, transform: at(after.span) },
        ],
        timing,
      ),
      ...[...ends]
        .filter((el) => el.isConnected)
        .map((el) =>
          el.animate(
            [{ backgroundColor: NO_WASH }, { backgroundColor: NO_WASH }],
            timing,
          ),
        ),
    ];
  });

  useEffect(
    () => () => {
      for (const animation of travel.current) animation.cancel();
    },
    [],
  );
}
