import { AskPage } from "@/components/dashboard/ask/ask-page";
import type { AskTagOptions } from "@/lib/data/ask-tags";
import type { AskQuota } from "@/lib/data/ask-server";
import { PERSONAL_ASK_SCOPE, type AskScope } from "@/lib/services/ask/scope";

const RESETS = "2026-12-01";
const TEAM: AskScope = {
  kind: "team",
  programId: "00000000-0000-4000-8000-000000000001",
  programName: "Westbrook University",
};

/** One match: with none, the page is its day zero, which has no meter. */
const TAG_OPTIONS: AskTagOptions = {
  players: [],
  opponents: [],
  matches: [
    {
      matchId: "00000000-0000-4000-8000-000000000002",
      opponentName: "Marcus Hale",
      playerName: null,
      playedOn: "2026-09-14",
      iWon: true,
      scoreText: "6-4, 3-6, 7-5",
      tournamentName: "Fall Open",
    },
  ],
};

type Fixture = { quota: AskQuota; scope: AskScope };

const personal = (
  used: number,
  cap: number | null,
  limitReached: boolean,
): Fixture => ({
  quota: { used, cap, payer: "personal", limitReached, resetsOn: RESETS },
  scope: PERSONAL_ASK_SCOPE,
});
const team = (used: number, cap: number): Fixture => ({
  quota: {
    used,
    cap,
    payer: "team",
    limitReached: used >= cap,
    resetsOn: RESETS,
  },
  scope: TEAM,
});

const STATES = {
  free: personal(6, 20, false),
  "free-spent": personal(20, 20, true),
  player: personal(42, null, false),
  "player-fair-use": personal(0, null, true),
  team: team(412, 1000),
  "team-spent": team(1000, 1000),
} as const satisfies Record<string, Fixture>;

export type AskLimitState = keyof typeof STATES;

export function isAskLimitState(value: unknown): value is AskLimitState {
  return typeof value === "string" && Object.hasOwn(STATES, value);
}

export function AskLimitsPreview({ state }: { state: AskLimitState }) {
  const { quota, scope } = STATES[state];
  return (
    <div className="flex h-dvh min-h-0 flex-col bg-white">
      <AskPage
        scope={scope}
        tagOptions={TAG_OPTIONS}
        starters={[]}
        quota={quota}
        conversations={[]}
        conversation={null}
      />
    </div>
  );
}
