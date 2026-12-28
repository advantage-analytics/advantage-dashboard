"use client";

import { Component, type ReactNode, type RefObject } from "react";

import { reducedMotionNow } from "./film-motion";
import { switchRest } from "./use-point-switch";

const GLIDE_MS = 280;
const EASE = "cubic-bezier(0.23, 1, 0.32, 1)"; // --ease-out-expo

interface ListChangeProps {
  /** Which list is shown: a playlist's id, or null for All points. */
  listId: string | null;
  scroller: RefObject<HTMLElement | null>;
  /** The point whose row is open. */
  openId: string | null;
  children: ReactNode;
}

/** A row, with its open shots where it has them. */
function rowParts(row: Element): Element[] {
  const wrap = row.closest("[data-open-point]");
  if (wrap) return [wrap];
  const next = row.nextElementSibling;
  return next?.matches("[data-shot-well], [data-well-of]")
    ? [row, next]
    : [row];
}

/** The rows and game headers on screen in the scroller, by name. */
function onScreen(box: HTMLElement): Map<string, Element> {
  const { top, bottom } = box.getBoundingClientRect();
  const seen = new Map<string, Element>();
  for (const el of box.querySelectorAll("[data-point-id], [data-game]")) {
    const at = el.getBoundingClientRect();
    if (at.top >= bottom) break;
    if (at.bottom <= top) continue;
    seen.set(
      el.getAttribute("data-point-id") ??
        `game ${el.getAttribute("data-game")}`,
      el,
    );
  }
  return seen;
}

/**
 * All points giving way to a playlist, or back. The open point holds its place
 * where the new list lets it, the rows in both lists glide to theirs, and the
 * rest fade in around them. Reduced motion only fades.
 *
 * A class for `getSnapshotBeforeUpdate`: where the rows were has to be read
 * after the new list is known and before it is drawn.
 */
export class ListChange extends Component<ListChangeProps> {
  /** Where the rows stood, from the scroller's top. */
  private was: Map<string, number> | null = null;
  private running: Animation[] = [];
  private frame = 0;

  getSnapshotBeforeUpdate(before: ListChangeProps): null {
    const box = this.props.scroller.current;
    if (before.listId !== this.props.listId) {
      this.was = new Map();
      if (box) {
        const { top } = box.getBoundingClientRect();
        for (const [name, el] of onScreen(box))
          this.was.set(name, el.getBoundingClientRect().top - top);
      }
      // The filters follow the playlist a render later, before anything is
      // painted: until then every render starts from these same places.
      cancelAnimationFrame(this.frame);
      this.frame = requestAnimationFrame(() => {
        this.was = null;
      });
    }
    return null;
  }

  componentDidUpdate() {
    const box = this.props.scroller.current;
    if (this.was) this.arrange(box, this.was);
  }

  componentWillUnmount() {
    cancelAnimationFrame(this.frame);
    this.stop();
  }

  private stop() {
    for (const animation of this.running) animation.cancel();
    this.running = [];
  }

  private arrange(box: HTMLElement | null, was: Map<string, number>) {
    this.stop();
    if (!box) return;
    const { openId } = this.props;
    const frame = box.getBoundingClientRect();
    const open =
      openId === null ? null : box.querySelector(`[data-point-id="${openId}"]`);
    if (open && openId !== null) {
      const row = open.getBoundingClientRect();
      const well = rowParts(open)[1]?.getBoundingClientRect().height ?? 0;
      const stood = was.get(openId);
      const rest = switchRest(
        {
          top: stood === undefined ? row.top : frame.top + stood,
          height: row.height,
        },
        well,
        frame,
      );
      box.scrollTop += row.top - rest;
    }
    const still = reducedMotionNow();
    for (const [name, el] of onScreen(box)) {
      const from = was.get(name);
      const by =
        from === undefined
          ? 0
          : frame.top + from - el.getBoundingClientRect().top;
      if (from !== undefined && (still || Math.abs(by) < 1)) continue;
      const start =
        from === undefined
          ? { opacity: 0 }
          : { transform: `translateY(${by}px)` };
      for (const part of rowParts(el))
        this.running.push(
          part.animate([start, {}], { duration: GLIDE_MS, easing: EASE }),
        );
    }
  }

  render() {
    return this.props.children;
  }
}
