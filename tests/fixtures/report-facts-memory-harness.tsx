import { useState } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";
import { renderToString } from "react-dom/server";
import { MatchReportPending } from "@/components/dashboard/loading/match-report-pending";
import { MatchReportFacts } from "@/components/dashboard/matches/match-detail/report-facts";
import {
  RememberReportFacts,
  useRecalledReport,
} from "@/components/dashboard/matches/match-detail/report-facts-memory";

/** The loaded facts line, then the skeleton it leaves behind. */
function Skeleton({ id }: { id: string }) {
  return (
    <MatchReportPending
      view="statistics"
      facts={useRecalledReport("ws-1", id)?.facts}
    />
  );
}

function Page() {
  const [show, setShow] = useState("loaded");
  return (
    <>
      {["loaded", "m-1", "m-2"].map((name) => (
        <button key={name} type="button" onClick={() => setShow(name)}>
          {name}
        </button>
      ))}
      {show === "loaded" ? (
        <>
          <MatchReportFacts />
          <RememberReportFacts />
        </>
      ) : (
        <Skeleton id={show} />
      )}
    </>
  );
}

const root = document.getElementById("root") as HTMLElement;
if (window.location.search === "?hard-load") {
  // The page as the server sent it, then React taking it over.
  root.innerHTML = renderToString(<Page />);
  hydrateRoot(root, <Page />);
} else {
  createRoot(root).render(<Page />);
}
