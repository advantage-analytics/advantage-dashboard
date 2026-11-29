import { encodeSeason } from "@/lib/data/season-viz-wire";
import type { SeasonVizMatch } from "@/lib/data/player-season-viz";

/**
 * The season's points as a promise prop, packed on a timer so the answer that
 * carries it goes out first. One place for the roster and scouting profiles.
 */
export function streamSeason(
  perMatch: readonly SeasonVizMatch[],
): Promise<string> {
  return new Promise((resolve, reject) =>
    setTimeout(() => {
      try {
        resolve(encodeSeason(perMatch));
      } catch (error) {
        reject(error);
      }
    }, 0),
  );
}
