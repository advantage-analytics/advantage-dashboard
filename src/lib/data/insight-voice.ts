import { surnameLabels } from "@/lib/data/match-utils";

/**
 * Which wording of an Advantage Intelligence summary a page shows.
 *
 * `generate-insights` writes every player's summary twice. `summary` speaks
 * TO the player ("You won 67% of second-serve points…"). `observer_summary`
 * says the same thing ABOUT them, for anyone else, with `[PLAYER]` and
 * `[OPPONENT]` where the names go — the model never writes a name, so the
 * prompt stays name-free and a renamed player is never stale in prose.
 *
 * Who reads which:
 *
 * | Reader                                             | Voice    |
 * | -------------------------------------------------- | -------- |
 * | The player the report is turned to (either seat)   | player   |
 * | A coach, staff or third teammate on a team match   | observer |
 * | An admin on `/admin/matches/[matchId]`             | observer |
 * | Anyone on a share link, the sharer included        | observer |
 * | The sample match                                   | player   |
 *
 * A practice set between two teammates is two summaries, one per seat. Each
 * teammate opens the report turned to their own seat and is spoken to; their
 * coach gets seat one's summary in the observer voice, where `[OPPONENT]` is
 * the teammate's name, not "your opponent".
 *
 * The share link is observer even for the player who made it: the page is
 * one URL read signed out, and it has to read the same for everyone.
 */
export type InsightVoice = "player" | "observer";

/** One seat's `matches.insights` entry, as far as the summary goes. */
export interface InsightSummaryFields {
  summary?: string | null;
  observer_summary?: string | null;
}

/**
 * The tokens `generate-insights` writes where the names go. The function
 * deploys without `src/`, so it holds its own copy;
 * `tests/insight-voice.spec.ts` keeps the two the same.
 */
export const PLAYER_TOKEN = "[PLAYER]";
export const OPPONENT_TOKEN = "[OPPONENT]";

/**
 * A name in place of every `token`, with its first letter raised where it
 * opens a sentence. Names are typed by users and some arrive lowercase; the
 * report card splits a summary where a capital follows a full stop
 * (`splitInsight`), so a lowercase name there would glue the claim to its
 * evidence.
 */
function fill(text: string, token: string, name: string): string {
  const raised = name.charAt(0).toUpperCase() + name.slice(1);
  return text.replaceAll(token, (_match, at: number) =>
    /(?:^|[.!?]\s+)$/.test(text.slice(0, at)) ? raised : name,
  );
}

/**
 * The observer summary with the match's names in it, or null when the match
 * has none (it was summarised before the observer voice existed) or a name
 * is blank. Names are the labels the report's cards already print
 * (`surnameLabels`): surnames, told apart when two players share one.
 */
export function observerSummary(
  insight: InsightSummaryFields | null | undefined,
  names: { you: string; opp: string },
): string | null {
  const text = insight?.observer_summary?.trim();
  if (!text) return null;
  const [you, opp] = surnameLabels(names.you, names.opp);
  if (!you.trim()) return null;
  if (text.includes(OPPONENT_TOKEN) && !opp.trim()) return null;
  return fill(fill(text, PLAYER_TOKEN, you.trim()), OPPONENT_TOKEN, opp.trim());
}

/**
 * The summary a page shows for `voice`, or null for no card text.
 *
 * `observerFallback` is what an observer gets from a match that has no
 * observer text yet. `"player"` keeps the old wording rather than taking the
 * summary away from a coach who has always had it; `"none"` is for the share
 * link, where "you" spoken to a stranger is the thing being fixed.
 */
export function insightSummaryFor(
  insight: InsightSummaryFields | null | undefined,
  voice: InsightVoice,
  names: { you: string; opp: string },
  observerFallback: "player" | "none" = "player",
): string | null {
  const own = insight?.summary?.trim() || null;
  if (voice === "player") return own;
  return (
    observerSummary(insight, names) ??
    (observerFallback === "player" ? own : null)
  );
}

/**
 * Who a SEASON Advantage Intelligence card (`/api/player-insight`, the
 * Statistics tab's card) is about: the reader's own season in their personal
 * workspace, a player on the active team's roster, one of that team's
 * opponents, or the active team itself (the team Statistics page: the program
 * by name against its opponents).
 */
export type SeasonInsightSubject = "self" | "player" | "opponent" | "team";

/**
 * The voice a season card is written in. Unlike a match summary there is one
 * text, not two to choose between: the voice is decided before the model is
 * asked, and `buildPlayerInsightPrompt` writes its prompt from this answer.
 *
 * | Subject    | Reader                                  | Voice    |
 * | ---------- | --------------------------------------- | -------- |
 * | `self`     | The player, on their own Statistics tab | player   |
 * | `player`   | A roster player, their coaches, mates   | observer |
 * | `opponent` | The team preparing to play them         | observer |
 * | `team`     | Everybody in the program                | observer |
 *
 * A roster player reading their OWN team profile still gets the observer
 * voice: that card is one text per roster id, shared by everybody who opens
 * the page. Only `self` — a route that reads no id and answers for the
 * signed-in viewer alone — can say "you" and be right about who is reading.
 * `team` reads no id either, but its card is one text about a whole program,
 * opened by its coaches, staff and players alike: it names the program and
 * never says "you" to any of them.
 */
export function seasonInsightVoice(
  subject: SeasonInsightSubject = "player",
): InsightVoice {
  return subject === "self" ? "player" : "observer";
}
