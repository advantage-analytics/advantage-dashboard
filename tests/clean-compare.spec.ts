import { expect, test } from "@playwright/test";

import { toLabelPoints } from "@/components/dashboard/matches/match-detail/film/clean/clean-label-points";
import { splitRows } from "@/components/dashboard/matches/match-detail/film/clean/use-clean-session";
import { agreement, analysisRows } from "@/lib/services/labels/compare";
import { applyLabelPointPatch } from "@/lib/services/labels/edit";
import type { LabelPoint } from "@/lib/services/labels/session";

import { pt } from "./fixtures/film-point";

function serveAt(id: string, t: number, leeWins: boolean) {
  return pt({
    id,
    videoTime: t,
    resultType: "Ace",
    wonByPlayer1: leeWins,
    shots: [
      {
        id: `${id}-s1`,
        shotNumber: 1,
        isPlayer1: true,
        shotType: "First Serve",
        spinType: null,
        zone: null,
        result: "In",
        videoTime: t,
        bounceVideoTime: null,
        contactX: null,
        contactY: null,
        landingX: null,
        landingY: null,
      },
      {
        id: `${id}-s2`,
        shotNumber: 2,
        isPlayer1: false,
        shotType: "Forehand",
        spinType: null,
        zone: null,
        result: "Out",
        videoTime: t + 1,
        bounceVideoTime: null,
        contactX: null,
        contactY: null,
        landingX: null,
        landingY: null,
      },
    ],
  });
}

const ok = (r: LabelPoint[] | { error: string }) => {
  if ("error" in r) throw new Error(r.error);
  return r;
};

/** The analysis: point b is really two rallies, and a's winner is wrong. */
const analysed = toLabelPoints([
  serveAt("a", 0, false),
  pt({
    ...serveAt("b", 10, true),
    shots: [
      ...(serveAt("b", 10, true).shots ?? []),
      ...(serveAt("c", 20, true).shots ?? []),
    ],
  }),
]);

/** What the analyst published: a's winner fixed, b split at c's serve. */
function analystRows(): LabelPoint[] {
  const fixed = analysed.map((p) =>
    p.id === "a"
      ? {
          ...applyLabelPointPatch(p, { winner: "p1" }),
          status: "edited" as const,
        }
      : p,
  );
  return ok(splitRows(fixed, "b", "c-s1", "analyst-new"));
}

test.describe("Clean match: compare mode", () => {
  test("the analysis is rebuilt from the analyst's rows: seeds back, split undone", () => {
    const rebuilt = analysisRows(analystRows());
    expect(rebuilt.map((p) => p.id)).toEqual(["a", "b"]);
    expect(rebuilt[0].winner).toBe("p2");
    expect(rebuilt[0].status).toBe("unchanged");
    expect(rebuilt[1].shots.map((s) => s.id)).toEqual([
      "b-s1",
      "b-s2",
      "c-s1",
      "c-s2",
    ]);
  });

  test("the analysis scores below the analyst; the same fixes score in full", () => {
    const truth = analystRows();
    const start = agreement(analysisRows(truth), truth);
    expect(start.points).toEqual({ yours: 2, analyst: 3 });
    expect(start.missed).toBe(1);
    expect(start.winners.agree).toBe(1);

    let mine = analysisRows(truth);
    mine = mine.map((p) =>
      p.id === "a" ? applyLabelPointPatch(p, { winner: "p1" }) : p,
    );
    mine = ok(splitRows(mine, "b", "c-s1", "mine-new"));
    const done = agreement(mine, truth);
    expect(done.missed).toBe(0);
    expect(done.winners).toEqual({ agree: 3, of: 3 });
    expect(done.rallies).toEqual({ agree: 3, of: 3 });
    expect(done.differences).toEqual([]);
  });
});
