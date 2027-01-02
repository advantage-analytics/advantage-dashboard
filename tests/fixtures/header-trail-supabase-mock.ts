/** `@/lib/supabase/client` for the header harness: one match, two long names. */
const row = {
  tournament_name:
    "University of Somewhere, North Campus vs University of Elsewhere, South Campus",
  player1_name: "A Player With a Rather Long Name",
  player2_name: "An Opponent With a Longer Name",
};
const query = {
  select: () => query,
  eq: () => query,
  maybeSingle: () => Promise.resolve({ data: row, error: null }),
};

export function createClient() {
  return { from: () => query } as never;
}
