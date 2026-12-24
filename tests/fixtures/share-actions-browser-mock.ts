import type {
  HoldActionResult,
  ShareActionResult,
} from "@/app/dashboard/matches/(detail)/[matchId]/share-actions";

/**
 * `share-actions.ts` for a browser harness: the Share popover's server
 * actions, answered in the page. Each call is recorded in
 * `window.__shareCalls`, and a link that is turned on gets a new synthetic
 * token every time — as the real action mints one — so a spec can tell a
 * second link from the first. `?share=refuse` makes turning the link on fail.
 * Nothing is written anywhere.
 */
declare global {
  interface Window {
    __shareCalls?: Array<[string, ...unknown[]]>;
  }
}

let minted = 0;
let link: Extract<ShareActionResult, { ok: true }> | null = null;

const record = (...call: [string, ...unknown[]]) =>
  void (window.__shareCalls ??= []).push(call);

const OFF: ShareActionResult = {
  ok: true,
  url: null,
  includesVisualizations: false,
  includesVideo: false,
};

export async function enableMatchShare(
  matchId: string,
  options: { includeVideo: boolean },
): Promise<ShareActionResult> {
  record("enableMatchShare", matchId, options);
  if (new URLSearchParams(window.location.search).get("share") === "refuse") {
    return { ok: false, error: "failed" };
  }
  minted += 1;
  link = {
    ok: true,
    url: `${window.location.origin}/m/journey-token-${minted}`,
    includesVisualizations: true,
    includesVideo: options.includeVideo,
    includesStatistics: true,
  };
  return link;
}

export async function disableMatchShare(
  matchId: string,
): Promise<ShareActionResult> {
  record("disableMatchShare", matchId);
  link = null;
  return OFF;
}

function setFlag(
  name: string,
  patch: (
    include: boolean,
  ) => Partial<Extract<ShareActionResult, { ok: true }>>,
) {
  return async (
    matchId: string,
    include: boolean,
  ): Promise<ShareActionResult> => {
    record(name, matchId, include);
    if (!link) return { ok: false, error: "forbidden" };
    link = { ...link, ...patch(include) };
    return link;
  };
}

export const setMatchShareVisualizations = setFlag(
  "setMatchShareVisualizations",
  (include) => ({ includesVisualizations: include }),
);
export const setMatchShareStatistics = setFlag(
  "setMatchShareStatistics",
  (include) => ({ includesStatistics: include }),
);
export const setMatchShareVideo = setFlag("setMatchShareVideo", (include) => ({
  includesVideo: include,
}));

export async function setMatchHeldFromPlayers(
  matchId: string,
  held: boolean,
): Promise<HoldActionResult> {
  record("setMatchHeldFromPlayers", matchId, held);
  return { ok: true, held };
}
