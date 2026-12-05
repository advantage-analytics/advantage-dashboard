/**
 * The checkout whose payment nobody has confirmed or ruled out, remembered for
 * this tab. A reload, or leaving Settings, loses the dialog's own state; with
 * this the next checkout still names the one it takes the place of
 * (`replaces`), so the server closes that one, or refuses because it was paid.
 *
 * Only an id, which means nothing without its owner's sign-in. Storage that
 * is blocked remembers nothing, as before.
 */

const KEY = "advantage:unsettled-checkout";

export function rememberUnsettled(sessionId: string): void {
  try {
    window.sessionStorage.setItem(KEY, sessionId);
  } catch {
    // Blocked storage: nothing to keep it in.
  }
}

export function readUnsettled(): string | null {
  try {
    return window.sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function forgetUnsettled(): void {
  try {
    window.sessionStorage.removeItem(KEY);
  } catch {
    // Nothing was kept.
  }
}
