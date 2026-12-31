// Argument parsing for scripts/eyes-on/capture.mjs, kept free of side effects
// so a spec can import it without a browser, a dev server or credentials.

/** The prefix that selects the team workspace for a path outside /dashboard/team. */
export const TEAM_PREFIX = "team:";

/**
 * The prefix that signs in as the labeller account (`EYES_ON_LABELLER_*`)
 * instead of the verifier, for a path outside /label.
 */
export const LABELLER_PREFIX = "labeller:";

/** The prefix that opens a path signed out: "guest:/login". */
export const GUEST_PREFIX = "guest:";

/** The dynamic segment `fillSessionId` replaces in a labeller path. */
export const SESSION_ID_SEGMENT = "[sessionId]";

/** True for `/label` itself and anything beneath it — not `/labels…`. */
function isLabellerArea(path) {
  return path === "/label" || path.startsWith("/label/");
}

/**
 * Parse one path argument: `[team:|labeller:|guest:]<path>[::<click>…]`.
 *
 * Returns `{ team, labeller, guest, path, clicks }`:
 *   - `team` is true for a `team:` prefix or a path under `/dashboard/team`;
 *   - `labeller` is true for a `labeller:` prefix or a path under `/label`,
 *     and a labeller path is never a team one (the labeller account has no
 *     workspace to select);
 *   - `guest` is true for a `guest:` prefix, and such a path is neither;
 *   - `path` has the prefix stripped;
 *   - `clicks` are the `::` segments after the path, untouched.
 * Returns null when the argument is not a path spec (it must start with `/`
 * once one prefix is removed — prefixes do not combine).
 */
export function parsePathSpec(arg) {
  const prefix =
    [TEAM_PREFIX, LABELLER_PREFIX, GUEST_PREFIX].find((p) =>
      arg.startsWith(p),
    ) ?? "";
  const rest = arg.slice(prefix.length);
  if (!rest.startsWith("/")) return null;
  const [path, ...clicks] = rest.split("::");
  const guest = prefix === GUEST_PREFIX;
  const labeller =
    !guest && (prefix === LABELLER_PREFIX || isLabellerArea(path));
  return {
    team:
      !labeller &&
      !guest &&
      (prefix === TEAM_PREFIX || path.startsWith("/dashboard/team")),
    labeller,
    guest,
    path,
    clicks,
  };
}

/**
 * Replace a `[sessionId]` segment with the seeded labeller session's id
 * (`EYES_ON_LABELLER_SESSION_ID`, printed by seed-labeller-session.ts), so a
 * `routes:` line written as `labeller:/label/[sessionId]` opens a real
 * session. Without an id the path is returned unchanged (and will 404 — the
 * report says so).
 */
export function fillSessionId(path, sessionId) {
  if (!sessionId || !path.includes(SESSION_ID_SEGMENT)) return path;
  return path.split(SESSION_ID_SEGMENT).join(sessionId);
}

/** Replace the `[token]` in `/m/[token]` with a share link the verifier's
 * match has (`EYES_ON_SHARE_TOKEN`), as `fillSessionId` does for a session. */
export function fillShareToken(path, token) {
  return token ? path.replace(/^\/m\/\[token\]/, `/m/${token}`) : path;
}

/** Put `[token]` back wherever the share token would be written or printed. */
export function hideShareToken(text, token) {
  return token ? text.split(token).join("[token]") : text;
}

/**
 * The paths to open, each once, and those of them the branch did not change.
 * A path given both ways was changed: `--unchanged` says one size is enough,
 * and it must never take the other sizes away from a page that needs them.
 */
export function pathsToOpen(named) {
  const changed = new Set(
    named.filter((path) => !path.unchanged).map((path) => path.spec),
  );
  const paths = [...new Set(named.map((path) => path.spec))];
  return {
    paths,
    unchanged: new Set(paths.filter((spec) => !changed.has(spec))),
  };
}

/**
 * A click whose name reads as an action on real data. The harnesses may only
 * open, switch or filter, so a name that matches is refused before a browser
 * starts.
 */
export const ACTS_ON_DATA =
  /\b(send|save|delete|remove|revoke|confirm|submit|turn off|reset|sign out|leave|archive|approve|decline|accept|transfer|upgrade|pay)\b/i;
