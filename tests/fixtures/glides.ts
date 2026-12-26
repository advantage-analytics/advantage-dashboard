import type { Locator } from "@playwright/test";

/**
 * How something moves when `act` runs: where it stood, where it came to rest,
 * and every place it was drawn at on the way. A jump has nothing in between
 * (foundations.md, "Nothing on screen jumps").
 */
export async function glides(
  target: Locator,
  act: () => Promise<unknown>,
): Promise<{ from: number; to: number; between: number[] }> {
  const element = await target.elementHandle();
  if (!element) throw new Error("nothing to watch");
  const page = target.page();
  // From rest: an entrance still playing is not this move.
  await page.evaluate(
    (el) =>
      new Promise<void>((done) => {
        let last = NaN;
        let still = 0;
        const read = () => {
          const { top } = el.getBoundingClientRect();
          still = top === last ? still + 1 : 0;
          last = top;
          if (still > 10) done();
          else requestAnimationFrame(read);
        };
        read();
      }),
    element,
  );
  const tops = await page.evaluateHandle((el) => {
    const seen: number[] = [];
    const read = () => {
      seen.push(el.getBoundingClientRect().top);
      requestAnimationFrame(read);
    };
    read();
    return seen;
  }, element);
  await act();
  await page.waitForTimeout(500);
  const seen = await tops.jsonValue();
  const from = seen[0];
  const to = seen.at(-1)!;
  const [low, high] = [Math.min(from, to), Math.max(from, to)];
  return {
    from,
    to,
    between: [...new Set(seen)].filter((y) => y > low + 0.5 && y < high - 0.5),
  };
}
