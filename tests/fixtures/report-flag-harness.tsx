import { createRoot } from "react-dom/client";
import { MatchReportCleanFlag } from "@/components/dashboard/matches/match-detail/report-title-row";

/** The report's flag alone, for `tests/report-flag-count.spec.ts`. */
const stored = new URLSearchParams(location.search).get("stored");
const page = window as unknown as {
  flagMatch: unknown;
  asked: string[];
};
page.asked = [];
page.flagMatch = {
  id: "m-1",
  toCheck: stored === null ? null : Number(stored),
};
const countLeft = async (id: string) => {
  page.asked.push(id);
  return 14;
};
createRoot(document.getElementById("root") as HTMLElement).render(
  <MatchReportCleanFlag countLeft={countLeft} />,
);
