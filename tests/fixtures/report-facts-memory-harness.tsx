import { useState } from "react";
import { createRoot } from "react-dom/client";
import { MatchReportPending } from "@/components/dashboard/loading/match-report-pending";
import { MatchReportFacts } from "@/components/dashboard/matches/match-detail/report-facts";
import {
  RememberReportFacts,
  useRecalledFacts,
} from "@/components/dashboard/matches/match-detail/report-facts-memory";

/** The loaded facts line, then the skeleton it leaves behind. */
function Skeleton({ id }: { id: string }) {
  return (
    <MatchReportPending
      view="statistics"
      facts={useRecalledFacts("ws-1", id)}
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

createRoot(document.getElementById("root") as HTMLElement).render(<Page />);
