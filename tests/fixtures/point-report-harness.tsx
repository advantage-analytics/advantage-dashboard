import { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";

import {
  PointReportProvider,
  useOptionalPointReport,
} from "@/components/dashboard/matches/match-detail/point-report-context";

/**
 * The wire between a point's flag and the Verified fact's report dialog
 * (`point-report-context.tsx`), with the two facts a match page can hold:
 * the title row's, always there, and the one inside Edit match, which comes
 * and goes with its dialog.
 */
function Fact({ name }: { name: string }) {
  const register = useOptionalPointReport()?.register;
  useEffect(() => {
    if (!register) return;
    return register((point) => {
      document.getElementById("opened")!.textContent = `${name}:${point.where}`;
    });
  }, [register, name]);
  return null;
}

function Flag() {
  const report = useOptionalPointReport();
  if (!report?.available) return <p id="no-flag">no flag</p>;
  return (
    <button
      id="flag"
      type="button"
      onClick={() =>
        report.ask({
          id: "p1",
          number: 4,
          where: "30-15",
          reading: "Forehand winner",
        })
      }
    >
      Flag
    </button>
  );
}

function Page() {
  const [title, setTitle] = useState(true);
  const [editing, setEditing] = useState(false);
  return (
    <PointReportProvider>
      {title ? <Fact name="title" /> : null}
      {editing ? <Fact name="edit" /> : null}
      <button
        id="toggle-edit"
        type="button"
        onClick={() => setEditing((v) => !v)}
      >
        Edit match
      </button>
      <button
        id="toggle-title"
        type="button"
        onClick={() => setTitle((v) => !v)}
      >
        Title fact
      </button>
      <Flag />
      <p id="opened" />
    </PointReportProvider>
  );
}

createRoot(document.getElementById("root")!).render(<Page />);
