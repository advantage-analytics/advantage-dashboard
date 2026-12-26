/** What the facts line reads (`report-facts-memory-harness.tsx`). */
const match = {
  id: "m-1",
  score: {
    sets: [
      { player1: 6, player2: 4 },
      { player1: 6, player2: 3 },
    ],
  },
  date: "2026-09-26T12:00:00+00:00",
  tournamentName: "Champaign Challenger 75 2026",
  courtType: "Hard",
  isScouting: true,
  isPractice: false,
  verification: null,
  verificationPending: false,
  cleanedBy: null,
  sourceProvider: "swingvision",
};
export const useMatchData = () => ({
  match,
  points: Array(141).fill({ cleaned: true }),
});
export const useMatchReport = () => ({
  meta: { savedViews: [], readOnly: false },
});
export const useWorkspace = () => ({ active: { id: "ws-1" } });
export const useMatchAskHref = () => null;
export const VerifiedFact = () => null;
export const PendingFact = () => null;
export const CleanedFact = () => null;
export const MatchReportMoreMenu = () => null;
