import { createRoot } from "react-dom/client";

import { PublicReportHeader } from "@/components/public/public-report-header";

/** The bar over a shared report. `?crumb=` names the match; without it, the
 *  bar over a link that is not valid. */
const crumb = new URLSearchParams(window.location.search).get("crumb");

createRoot(document.getElementById("root")!).render(
  <PublicReportHeader crumb={crumb} />,
);
