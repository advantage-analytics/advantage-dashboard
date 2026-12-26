import { createRoot } from "react-dom/client";

import { MatchReportMoreMenu } from "@/components/dashboard/matches/match-detail/report-more-menu";

/** The report's ⋯ menu alone, for `tests/report-menu.spec.ts`. */
const page = window as unknown as { asked: string[] };
page.asked = [];
const left = Number(new URLSearchParams(location.search).get("now") ?? 14);
const countLeft = async (id: string) => {
  page.asked.push(id);
  return left;
};
createRoot(document.getElementById("root") as HTMLElement).render(
  <MatchReportMoreMenu countLeft={countLeft} />,
);
