/**
 * Clean match (prototype): a cleaning as a file, to look at outside the
 * browser that keeps it. Every point as it now stands, with when it was
 * checked, and the shots that were changed, added or deleted. Row ids are the
 * ones cleaned: the analyst session's in compare mode.
 */

import type {
  LabelPoint,
  LabelStartScore,
} from "@/lib/services/labels/session";

import type { CleanSession } from "./use-clean-session";

export interface CleaningExport {
  version: 1;
  matchId: string;
  players: { p1: string; p2: string };
  exportedAt: string;
  comparing: boolean;
  agreement: CleanSession["compare"];
  startScore: LabelStartScore | null;
  points: {
    id: string;
    number: number;
    set: number | null;
    game: number | null;
    server: LabelPoint["server"];
    winner: LabelPoint["winner"];
    ending: LabelPoint["ending"];
    endedBy: LabelPoint["endedBy"];
    status: LabelPoint["status"];
    checkedAt: string | null;
    dismissed: string[];
    /** Live shots in order, and the ones this cleaning touched, in full. */
    shotIds: string[];
    changed: {
      id: string;
      status: string;
      hitter: string | null;
      stroke: string | null;
      result: string | null;
      spin: string | null;
      landing: [number | null, number | null];
      time: number | null;
    }[];
  }[];
}

export function cleaningExport(
  session: Pick<CleanSession, "rows" | "startScore" | "compare">,
  match: { id: string; p1: string; p2: string },
): CleaningExport {
  return {
    version: 1,
    matchId: match.id,
    players: { p1: match.p1, p2: match.p2 },
    exportedAt: new Date().toISOString(),
    comparing: session.compare !== null,
    agreement: session.compare,
    startScore: session.startScore,
    points: session.rows.map((p) => ({
      id: p.id,
      number: p.pointIndex + 1,
      set: p.setNumber,
      game: p.gameNumber,
      server: p.server,
      winner: p.winner,
      ending: p.ending,
      endedBy: p.endedBy,
      status: p.status,
      checkedAt: p.checkedAt,
      dismissed: [...p.dismissed],
      shotIds: p.shots.filter((s) => s.status !== "deleted").map((s) => s.id),
      changed: p.shots
        .filter((s) => s.status !== "kept")
        .map((s) => ({
          id: s.id,
          status: s.status,
          hitter: s.hitter,
          stroke: s.stroke,
          result: s.result,
          spin: s.spin,
          landing: [s.landingX, s.landingY],
          time: s.videoTime,
        })),
    })),
  };
}

/** Downloads `data` as "cleaning-emon-v-roger.json". */
export function downloadCleaning(data: CleaningExport): void {
  const slug = (name: string) =>
    name
      .split(" ")[0]
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "") || "player";
  const url = URL.createObjectURL(
    new Blob([JSON.stringify(data)], { type: "application/json" }),
  );
  const link = document.createElement("a");
  link.href = url;
  link.download = `cleaning-${slug(data.players.p1)}-v-${slug(data.players.p2)}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  // Safari reads the file after the click returns.
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
