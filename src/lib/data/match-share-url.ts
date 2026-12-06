import { siteUrl } from "@/lib/site-url";

/**
 * `${origin}/m/${token}` — one spelling, shared by the share loader, its
 * actions and the MCP connector's `get_match`. Its own file so a module that
 * must not import `match-share-server.ts` (which pulls in the cookie client)
 * can still print the link.
 *
 * `origin` is the address the link is built on. The Share popover passes
 * `requestOrigin()`, the address its reader is on: a link read on screen
 * (`site-url.ts`), so a dev server opened at `192.168.1.20:3000` hands out a
 * link a phone on the same network can open, not `localhost:3000`. Without a
 * request (the MCP connector) it is the configured `siteUrl()`.
 */
export function matchShareUrl(token: string, origin = siteUrl()): string {
  return `${origin}/m/${encodeURIComponent(token)}`;
}

/** The match page inside the app, for the same callers. */
export function matchPageUrl(matchId: string, origin = siteUrl()): string {
  return `${origin}/dashboard/matches/${encodeURIComponent(matchId)}`;
}
