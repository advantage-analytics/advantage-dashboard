/**
 * Runs in the page (`page.evaluate(sizeProblems)`): what goes wrong when a
 * page meets a screen size it was not drawn for.
 *
 *   sidewaysScroll       the page itself scrolls left and right. A failure.
 *   unreachableControls  a button, link or field that is off screen with
 *                        nothing to scroll it into view, or under something.
 *   clippedText          text cut off by its box with no ellipsis.
 *
 * The last two are places to look, not verdicts: ui-verifier confirms each on
 * the screenshot. Call it after the screenshot, since it scrolls the page.
 *
 * Self-contained: the function is serialised into the page.
 */
export function sizeProblems() {
  /** Sub-pixel layout rounds either way. */
  const SLACK = 1;
  const MOST = 10;
  const root = document.documentElement;
  const screenWidth = root.clientWidth;
  const screenHeight = root.clientHeight;

  const styleOf = (el) => getComputedStyle(el);
  const scrolls = (value) => value === "auto" || value === "scroll";
  const cuts = (value) => value === "hidden" || value === "clip";
  const shown = (el) =>
    el.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    !el.closest('[aria-hidden="true"], [inert]');
  const describe = (el) => {
    const name =
      el.getAttribute("aria-label") ||
      (el.textContent ?? "").trim().replace(/\s+/g, " ") ||
      el.getAttribute("placeholder") ||
      el.getAttribute("class") ||
      "";
    return `${el.tagName.toLowerCase()} "${name.slice(0, 60)}"`;
  };

  // The topmost open dialog. One that fills the screen (the phone gate) is the
  // whole page: nobody can see or touch what is under it.
  const dialog = [
    ...document.querySelectorAll('[role="dialog"], [role="alertdialog"]'),
  ]
    .filter(shown)
    .at(-1);
  const dialogBox = dialog?.getBoundingClientRect();
  const page =
    dialogBox?.width >= screenWidth && dialogBox?.height >= screenHeight
      ? dialog
      : document.body;

  // ── sideways scroll ──
  // The dashboard scrolls inside its shell, not on the document, so the page
  // is the document plus every pane that is most of the screen. A wide
  // table's own `overflow-x-auto` strip is meant to scroll and is not one.
  // `overflow-y: auto` alone computes overflow-x to auto as well, which is
  // how a pane comes to scroll sideways with nobody asking for it.
  const viewportOverflow =
    styleOf(root).overflowX !== "visible" || !document.body
      ? styleOf(root).overflowX
      : styleOf(document.body).overflowX;
  const documentScrolls =
    !cuts(viewportOverflow) && root.scrollWidth - screenWidth > SLACK;
  const meantToScroll = /(^|[\s:])overflow(-x)?-(auto|scroll)(\s|$)/;
  const panes = [page, ...page.querySelectorAll("*")].filter(
    (el) =>
      el.scrollWidth - el.clientWidth > SLACK &&
      el.clientWidth >= screenWidth / 2 &&
      el.clientHeight >= screenHeight / 2 &&
      el.clientHeight <= screenHeight &&
      scrolls(styleOf(el).overflowX) &&
      !meantToScroll.test(el.getAttribute("class") ?? "") &&
      shown(el),
  );
  /** The element that sticks out furthest, not counting ones already cut. */
  const widestIn = (scroller, edge) => {
    let widest = null;
    let right = edge + SLACK;
    for (const el of scroller.querySelectorAll("*")) {
      const box = el.getBoundingClientRect();
      if (box.width === 0 || box.right <= right) continue;
      let parent = el.parentElement;
      // An absolute element is only cut by a box at or above the one it is
      // placed against: a hidden label in a table's scrolling strip can widen
      // the page when the strip itself is not positioned.
      let escapes = styleOf(el).position === "absolute";
      while (parent && parent !== scroller) {
        const { position, overflowX } = styleOf(parent);
        if (escapes && position !== "static") escapes = false;
        if (!escapes && parent !== document.body && overflowX !== "visible")
          break;
        if (!escapes) escapes = position === "absolute";
        parent = parent.parentElement;
      }
      if (parent !== scroller) continue;
      widest = el;
      right = box.right;
    }
    return widest ? describe(widest) : "";
  };
  const sidewaysScroll = [
    ...(documentScrolls
      ? [
          {
            scroller: "page",
            by: root.scrollWidth - screenWidth,
            widest: widestIn(root, screenWidth),
          },
        ]
      : []),
    ...panes.map((el) => ({
      scroller: describe(el),
      by: el.scrollWidth - el.clientWidth,
      widest: widestIn(
        el,
        el.getBoundingClientRect().left + el.clientLeft + el.clientWidth,
      ),
    })),
  ];

  // ── controls nobody can press ──
  // Behind an open dialog everything is covered on purpose.
  const controls = [
    ...(dialog ?? page).querySelectorAll(
      'button, a[href], input, select, textarea, [role="button"], [role="tab"]',
    ),
  ].filter((el) => {
    const box = el.getBoundingClientRect();
    // Under 4px is a screen-reader-only control, never meant to be seen.
    return box.width >= 4 && box.height >= 4 && shown(el);
  });
  /** Is the middle of `el` cut off sideways with no way to scroll to it? */
  const cutOff = (el) => {
    let box = el.getBoundingClientRect();
    let fixed = false;
    for (let at = el; at && at !== document.body; at = at.parentElement) {
      const style = styleOf(at);
      if (at !== el) {
        const outer = at.getBoundingClientRect();
        const middle = box.left + box.width / 2;
        const outside = middle < outer.left || middle > outer.right;
        if (outside && scrolls(style.overflowX)) box = outer;
        else if (outside && cuts(style.overflowX)) return true;
      }
      if (style.position === "fixed") {
        fixed = true;
        break;
      }
    }
    const x = box.left + box.width / 2;
    const y = box.top + box.height / 2;
    if (fixed && (y < 0 || y > screenHeight)) return true;
    return x < 0 || (x > screenWidth && (fixed || !documentScrolls));
  };
  const covering = (el) => {
    el.scrollIntoView({
      block: "center",
      inline: "nearest",
      behavior: "instant",
    });
    const box = el.getBoundingClientRect();
    const hit = document.elementFromPoint(
      box.left + box.width / 2,
      box.top + box.height / 2,
    );
    if (!hit || el.contains(hit) || hit.contains(el)) return null;
    // `next dev`'s own badge, which sits over a corner of every page here.
    if (hit.localName === "nextjs-portal") return null;
    if ([...(el.labels ?? [])].some((label) => label.contains(hit)))
      return null;
    // A link stretched under its whole row, whose words and buttons sit on it.
    if (styleOf(el).position === "absolute" && el.parentElement?.contains(hit))
      return null;
    return hit;
  };
  const unreachableControls = [];
  const inPlace = controls.filter((el) => {
    if (!cutOff(el)) return true;
    unreachableControls.push(`${describe(el)} is off screen`);
    return false;
  });

  // ── text cut off by its box ── (before anything below scrolls)
  const clippedText = [];
  const walker = document.createTreeWalker(page, NodeFilter.SHOW_TEXT);
  const range = document.createRange();
  while (walker.nextNode() && clippedText.length < MOST) {
    const text = walker.currentNode;
    const el = text.parentElement;
    if (!text.textContent.trim() || !el || el.closest("svg, script, style"))
      continue;
    range.selectNodeContents(text);
    const box = range.getBoundingClientRect();
    if (box.width < 4 || !shown(el)) continue;
    for (let at = el; at && at !== document.body; at = at.parentElement) {
      const style = styleOf(at);
      if (style.textOverflow === "ellipsis" || scrolls(style.overflowX)) break;
      if (!cuts(style.overflowX)) continue;
      const outer = at.getBoundingClientRect();
      // Wholly outside is a closed panel or a slide, not cut-off text.
      if (outer.width < 4 || box.left >= outer.right) break;
      if (box.right > outer.right + 2) {
        clippedText.push(`"${text.textContent.trim().slice(0, 60)}"`);
        break;
      }
    }
  }

  for (const el of inPlace) {
    if (unreachableControls.length >= MOST) break;
    const over = covering(el);
    if (over)
      unreachableControls.push(`${describe(el)} is under ${describe(over)}`);
  }

  return {
    sidewaysScroll,
    unreachableControls: unreachableControls.slice(0, MOST),
    clippedText,
  };
}
