/**
 * `[matchId]/layout.tsx` raises not-found before it renders, and a layout's own
 * segment cannot catch what its layout throws: this is the nearest file that
 * can. Without it a missing match fell through to the bare 404 outside the
 * dashboard.
 */
export { default } from "./[matchId]/not-found";
