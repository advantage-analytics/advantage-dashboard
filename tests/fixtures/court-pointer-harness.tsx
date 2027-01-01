import { useState } from "react";
import { createRoot } from "react-dom/client";

import { startPlacement } from "@/components/admin/labels/court-placement";
import { LabelPlaceCourt } from "@/components/admin/labels/label-place-court";
import { liveShotsInOrder } from "@/lib/services/labels/session";

import { labelSessionFixture } from "./label-session";

/**
 * The analysts' placing court over the fixture's first point, saving nothing
 * but where each click landed, for `court-pointer-browser.spec.ts`.
 */
const session = labelSessionFixture();

function Court() {
  const [point, setPoint] = useState(session.points[0]);
  const shot = liveShotsInOrder(point, true)[0];
  return (
    <div className="flex bg-[#0b0e13] p-4" style={{ width: 420, height: 640 }}>
      <LabelPlaceCourt
        points={[point]}
        point={point}
        names={{ p1: "Lee", p2: "Vargas" }}
        placement={startPlacement(shot.id)}
        onNet={() => {}}
        onPlace={(end, at) =>
          setPoint((p) => ({
            ...p,
            shots: p.shots.map((s) =>
              s.id !== shot.id
                ? s
                : end === "contact"
                  ? { ...s, contactX: at.x, contactY: at.y }
                  : { ...s, landingX: at.x, landingY: at.y },
            ),
          }))
        }
      />
    </div>
  );
}

createRoot(document.getElementById("root")!).render(<Court />);
