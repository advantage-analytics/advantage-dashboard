"use client";

import { useLayoutEffect, useRef } from "react";

/**
 * A bubble's words, with no empty strip beside them.
 *
 * CSS sizes a wrapped box to all the room it was offered, however short its
 * lines came out. This finds the narrowest width that takes no more lines, so
 * the lines are of about one length and the bubble ends where they do.
 * `text-wrap: balance` and `pretty` move the breaks but keep the wide box, and
 * Safari breaks again at every new width, so neither belongs beside this.
 *
 * Sits in a `<li>`: the list around it is the room it is offered.
 */
export function SnugText({
  children,
  className,
}: {
  children: string;
  /** Sets its display too: `block`, or a line clamp. */
  className: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    const room = el?.closest("ul");
    if (!el || !room) return;
    const fit = () => fitToLines(el);
    fit();
    let frame = 0;
    let offered = room.clientWidth;
    const resized = new ResizeObserver(() => {
      if (room.clientWidth === offered) return;
      offered = room.clientWidth;
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(fit);
    });
    resized.observe(room);
    let live = true;
    void document.fonts?.ready.then(() => live && fit());
    return () => {
      live = false;
      cancelAnimationFrame(frame);
      resized.disconnect();
    };
  }, [children]);
  return (
    <span ref={ref} className={className}>
      {children}
    </span>
  );
}

function fitToLines(el: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(el);
  const height = () => range.getBoundingClientRect().height;
  const width = () => parseFloat(getComputedStyle(el).width);

  // Never narrower than its longest word, which would then be cut in two.
  el.style.width = "min-content";
  const word = width();
  el.style.width = "";
  const offered = width();
  const wanted = height();
  if (!(wanted > 0) || !(word < offered)) return;

  let narrow = Math.floor(word);
  let wide = Math.ceil(offered);
  while (wide - narrow > 1) {
    const middle = Math.floor((narrow + wide) / 2);
    el.style.width = `${middle}px`;
    if (height() > wanted + 1) narrow = middle;
    else wide = middle;
  }
  el.style.width = wide < offered ? `${wide}px` : "";
}
