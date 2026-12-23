/**
 * Runs in the page (`page.evaluate(stackedGreyBars)`): pairs of grey notice
 * bars drawn one under the other, as `"first" / "second"`. A place may show
 * one grey bar (the design skill's primitives.md, Notice strips). Tests and
 * the drift script see one file at a time; this sees what is on screen, so it
 * also catches two bars that come from different components.
 *
 * Self-contained: the function is serialised into the page.
 */
export function stackedGreyBars() {
  /** Closer than this and nothing between them can be a section of its own. */
  const MAX_GAP = 40;
  const bars = [...document.querySelectorAll("div, p")]
    .filter((el) => {
      const cls = el.getAttribute("class") ?? "";
      return (
        cls.includes("bg-[var(--surface-subtle)] px-3 py-2.5 text-[11px]") &&
        el.checkVisibility({ opacityProperty: true })
      );
    })
    .map((el) => ({
      box: el.getBoundingClientRect(),
      // A bar behind an open dialog is not under the dialog's own bar.
      layer: el.closest('[role="dialog"], [role="alertdialog"]'),
      text: (el.textContent ?? "").trim().slice(0, 80),
    }))
    .sort((a, b) => a.box.top - b.box.top);
  const found = [];
  for (let i = 0; i < bars.length; i++)
    for (let j = i + 1; j < bars.length; j++) {
      const [a, b] = [bars[i], bars[j]];
      const gap = b.box.top - a.box.bottom;
      if (
        a.layer === b.layer &&
        gap >= 0 &&
        gap <= MAX_GAP &&
        a.box.left < b.box.right &&
        b.box.left < a.box.right
      )
        found.push(`"${a.text}" / "${b.text}"`);
    }
  return found;
}
