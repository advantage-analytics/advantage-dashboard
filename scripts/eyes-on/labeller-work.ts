/** Every Eyes-on seed match's marker prefix (`matches.tournament_name`). */
export const SEED_PREFIX = "Eyes-on seed · ";

/** A label session with the match it sits on, as the seed script reads it. */
export interface HeldSession {
  id: string;
  matches: { tournament_name: string | null } | null;
}

/**
 * The sessions that are real labelling work: anything on a match that is not
 * an Eyes-on seed, finished or not. An account with any is somebody's login.
 * Seeding it would leave them holding a match nobody asked them to label, and
 * a labeller holds one at a time, so they could not claim another.
 */
export function realLabellingWork(
  sessions: readonly HeldSession[],
): HeldSession[] {
  return sessions.filter(
    (session) => !session.matches?.tournament_name?.startsWith(SEED_PREFIX),
  );
}
