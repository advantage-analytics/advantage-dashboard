/**
 * A derived transcript with its two players the other way round, for a session
 * whose players were switched (`label_sessions.players_switched`).
 *
 * The transcript names players by the upload's answer about who started on the
 * far side. A switch says that answer was wrong and flips every label row, so
 * the marks — which join the transcript onto those rows — have to read a
 * transcript flipped the same way, or every winner and hitter would be raised
 * as disputed. A flip of the built transcript rather than a rebuild under the
 * other answer: the rows were seeded from this one, and a rebuild could cut
 * the games differently. Pure.
 */

import type {
  SplitStepRally,
  Transcript,
} from "@/lib/services/splitstep/derivation";

/** The two vendor labels the rallies carry, in the order first met. */
function labelsOf(rallies: readonly SplitStepRally[]): string[] {
  const labels = new Set<string>();
  for (const rally of rallies) {
    for (const stroke of rally.strokes) labels.add(stroke.playerLabel);
    if (labels.size >= 2) break;
  }
  return [...labels];
}

const other = (side: "player1" | "player2") =>
  side === "player1" ? ("player2" as const) : ("player1" as const);

export function switchTranscript(
  transcript: Transcript,
  rallies: readonly SplitStepRally[],
): Transcript {
  const { player1Label } = transcript.reconciliation;
  return {
    ...transcript,
    reconciliation: {
      ...transcript.reconciliation,
      player1Label:
        player1Label === null
          ? null
          : (labelsOf(rallies).find((label) => label !== player1Label) ?? null),
    },
    points: transcript.points.map((point) => ({
      ...point,
      server_is_player1: !point.server_is_player1,
      won_by_player1: !point.won_by_player1,
      shots: point.shots.map((shot) => ({
        ...shot,
        is_player1: !shot.is_player1,
      })),
    })),
    segmentation: transcript.segmentation
      ? {
          ...transcript.segmentation,
          games: transcript.segmentation.games.map((game) => ({
            ...game,
            server: other(game.server),
            winner: other(game.winner),
          })),
        }
      : null,
  };
}
