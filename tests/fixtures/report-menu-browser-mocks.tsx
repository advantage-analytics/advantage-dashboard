import { useState } from "react";

/** What the ⋯ menu reads of the report (`report-menu-harness.tsx`). */
const q = new URLSearchParams(location.search);
const verified = q.has("verified");
const stored = q.get("stored");

export const useMatchData = () => ({
  match: {
    id: "m-1",
    toCheck: stored === null ? null : Number(stored),
    verification: verified ? { verifiedAt: "2026-12-01T00:00:00Z" } : null,
  },
});
export const useMatchReport = () => {
  const [checkLeft, setCheckLeft] = useState<number | null>(null);
  return {
    state: { checkLeft },
    meta: {
      matchId: "m-1",
      readOnly: false,
      canManage: true,
      canClean: true,
      canCompare: q.has("admin"),
      verifyOffer: verified ? null : { seconds: 3600, plan: "free" },
    },
    actions: {
      openCleaning: () => {
        document.body.dataset.opened = "yes";
      },
      setCheckLeft,
    },
  };
};
export const useMatchSides = () => ({
  you: { name: "Ana" },
  opp: { name: "Bo" },
});

export const EditMatchDialog = ({
  onOpenChange,
}: {
  onOpenChange: (open: boolean) => void;
}) => <button onClick={() => onOpenChange(false)}>Save the edit</button>;
