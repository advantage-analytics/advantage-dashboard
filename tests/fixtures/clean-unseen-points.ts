import type { MatchPoint } from "@/lib/data/match-points-server";

import { pt } from "./film-point";

const SCORES = ["0-0", "15-0", "30-0", "40-0"];

/** Two games of four points: p1 serves and holds, then p2 does. */
export const UNSEEN_POINTS: MatchPoint[] = [1, 2].flatMap((game) =>
  [1, 2, 3, 4].map((n) => {
    const p1 = game === 1;
    const id = `g${game}p${n}`;
    const at = game * 1000 + n * 20;
    const shot = (k: number, hitter: boolean, shotType: string) => ({
      id: `${id}s${k}`,
      shotNumber: k,
      isPlayer1: hitter,
      shotType,
      spinType: "Topspin",
      zone: null,
      result: "In",
      videoTime: at + k * 2,
      bounceVideoTime: null,
      contactX: hitter ? 1 : -1,
      contactY: hitter ? 0.5 : 23,
      landingX: hitter ? -2 : 2,
      landingY: hitter ? (k === 1 ? 17 : 20) : k === 1 ? 7 : 4,
    });
    return pt({
      id,
      pointNumber: (game - 1) * 4 + n,
      gameNumber: game,
      videoTime: at,
      duration: 10,
      pointScore: SCORES[n - 1],
      pointScoreRaw: SCORES[n - 1],
      gameScore: p1 ? "0-0" : "1-0",
      gameScoreRaw: p1 ? "0-0" : "1-0",
      serverIsPlayer1: p1,
      wonByPlayer1: p1,
      player: p1 ? "player1" : "player2",
      rallyLength: 3,
      resultType: "Forehand Winner",
      shots: [
        shot(1, p1, "First Serve"),
        shot(2, !p1, "Backhand"),
        shot(3, p1, "Forehand"),
      ],
    });
  }),
);
