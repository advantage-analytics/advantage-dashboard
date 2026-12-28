/**
 * Going back from a report returns to the row it was opened from.
 *
 * The dashboard scrolls a pane inside the page, which the browser does not
 * restore by itself. Which page of the list it was is in the URL (`?page=`);
 * the position is kept on the list's own history entry, so only Back (or Forward)
 * finds it: a fresh visit from the menu still starts at the top.
 */
const KEY = "matchesListScroll";

/** The nearest ancestor that scrolls vertically. */
function scrollPane(from: HTMLElement): HTMLElement | null {
  let node = from.parentElement;
  while (node && !/auto|scroll/.test(getComputedStyle(node).overflowY)) {
    node = node.parentElement;
  }
  return node;
}

/** Call just before leaving the list. */
export function rememberListScroll(from: HTMLElement): void {
  // From above the table: a narrow one scrolls sideways, and CSS then makes
  // its card a vertical scroll box as well, one that never moves.
  const table = from.closest<HTMLElement>("[data-matches-table]");
  const pane = scrollPane(table ?? from);
  if (!pane) return;
  // Spread, so the router's own fields on this entry survive.
  window.history.replaceState(
    { ...window.history.state, [KEY]: pane.scrollTop },
    "",
  );
}

/** Call once the rows are on the page. Used once: a later reload starts fresh. */
export function restoreListScroll(from: HTMLElement): void {
  const { [KEY]: top, ...rest } = (window.history.state ?? {}) as Record<
    string,
    unknown
  >;
  if (typeof top !== "number") return;
  window.history.replaceState(rest, "");
  // Instant: the pane scrolls smoothly by default, and this is not a journey.
  scrollPane(from)?.scrollTo({ top, behavior: "instant" });
}

/** A new page of rows is read from its top. */
export function scrollListToTop(from: HTMLElement): void {
  scrollPane(from)?.scrollTo({ top: 0, behavior: "instant" });
}
