/**
 * "Video hours were just bought", said across the page. The header's hours
 * pill outlives the dialog the hours are bought in, and extra hours change
 * nothing it could otherwise see. Browser only; a no-op without a window.
 */
const HOURS_BOUGHT = "advantage:hours-bought";

export function announceHoursBought(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(HOURS_BOUGHT));
  }
}

/** Returns the unsubscribe. */
export function onHoursBought(listener: () => void): () => void {
  window.addEventListener(HOURS_BOUGHT, listener);
  return () => window.removeEventListener(HOURS_BOUGHT, listener);
}
