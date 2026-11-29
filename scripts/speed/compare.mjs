// The speed stage's rules, free of side effects so a spec can import them.
//
// FAIL is for what a machine counts exactly: server renders and database
// requests. Time and page weight only WARN, because they move with the
// network and whatever else the laptop is doing.

/** A click may not add this many database requests, or more, over the base. */
export const DB_REQUEST_SLACK = 2;
/** A load may grow by this share of the base's database requests… */
export const DB_LOAD_SHARE = 0.2;
/** …and by at least this many, before it fails. */
export const DB_LOAD_MIN = 3;
/** Time warns past both of these. */
export const TIME_SHARE = 0.25;
export const TIME_MIN_MS = 200;
/** Page weight warns past both of these. */
export const BYTES_SHARE = 0.2;
export const BYTES_MIN = 50_000;

/** The middle of `values`; the mean of the two middles when even. */
export function median(values) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = sorted.length >> 1;
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

const grew = (now, was, share, min) =>
  now !== null && was !== null && now - was >= min && now > was * (1 + share);

/**
 * `{ level, path, step, message }` for everything head does worse than base.
 * `base` is null when the branch adds the page, or no base was measured:
 * then only the absolute rule applies, that a click on a page must not render
 * the same page on the server again.
 */
export function compareRuns(head, base) {
  const findings = [];
  const add = (level, path, step, message) =>
    findings.push({ level, path, step, message });

  for (const page of head.pages) {
    const was = base?.pages.find((p) => p.path === page.path) ?? null;
    if (page.error) {
      add("FAIL", page.path, "load", `could not be measured: ${page.error}`);
      continue;
    }
    const usable = was && !was.error ? was : null;
    if (base && !usable)
      add(
        "WARN",
        page.path,
        "load",
        was ? `no baseline: ${was.error}` : "no baseline: not on the base",
      );
    if (usable) {
      const { load } = page;
      const before = usable.load;
      if (grew(load.dbRequests, before.dbRequests, DB_LOAD_SHARE, DB_LOAD_MIN))
        add(
          "FAIL",
          page.path,
          "load",
          `${load.dbRequests} database requests, was ${before.dbRequests}`,
        );
      if (grew(load.settledMs, before.settledMs, TIME_SHARE, TIME_MIN_MS))
        add(
          "WARN",
          page.path,
          "load",
          `${Math.round(load.settledMs)} ms to settle, was ${Math.round(before.settledMs)}`,
        );
      if (grew(load.bytes, before.bytes, BYTES_SHARE, BYTES_MIN))
        add(
          "WARN",
          page.path,
          "load",
          `${Math.round(load.bytes / 1000)} KB document, was ${Math.round(before.bytes / 1000)}`,
        );
    }

    page.clicks.forEach((click, i) => {
      if (click.error) {
        add("FAIL", page.path, click.name, `not measured: ${click.error}`);
        return;
      }
      const before = usable?.clicks[i] ?? null;
      const same =
        before !== null && !before.error && before.name === click.name;
      const wasRenders = same ? before.serverRenders : 0;
      if (click.serverRenders > wasRenders)
        add(
          "FAIL",
          page.path,
          click.name,
          `renders this page on the server ${click.serverRenders}×${same ? `, was ${wasRenders}` : ""}`,
        );
      else if (click.serverRenders > 0)
        add(
          "WARN",
          page.path,
          click.name,
          `renders this page on the server ${click.serverRenders}×, as it did before`,
        );
      if (!same) return;
      if (
        click.dbRequests !== null &&
        before.dbRequests !== null &&
        click.dbRequests - before.dbRequests >= DB_REQUEST_SLACK
      )
        add(
          "FAIL",
          page.path,
          click.name,
          `${click.dbRequests} database requests, was ${before.dbRequests}`,
        );
      if (grew(click.ms, before.ms, TIME_SHARE, TIME_MIN_MS))
        add(
          "WARN",
          page.path,
          click.name,
          `${Math.round(click.ms)} ms, was ${Math.round(before.ms)}`,
        );
    });
  }
  return findings;
}

/** `pass`, `warn` or `fail` for a list of findings. */
export function verdictOf(findings) {
  if (findings.some((f) => f.level === "FAIL")) return "fail";
  return findings.length > 0 ? "warn" : "pass";
}
