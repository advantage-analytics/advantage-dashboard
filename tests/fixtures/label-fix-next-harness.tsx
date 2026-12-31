import { createRoot } from "react-dom/client";
import { LabelConsole } from "@/components/admin/labels/label-console";
import type { LabelPoint, LabelShot } from "@/lib/services/labels/session";
import { labelPoint, labelSessionFixture, labelShot } from "./label-session";

/**
 * The label console on one serve-and-volley point with a question on each of
 * its shots 1, 2 and 4: the serve has no landing (asked by the approach
 * rule), the return no hit and no spin (asked by the first-four rule), and shot 4 is a
 * groundstroke hit at the net. A clean point follows it. `?only=return` leaves
 * the return's question alone.
 */

const onlyReturn =
  new URLSearchParams(window.location.search).get("only") === "return";

function shot(
  id: string,
  pointId: string,
  eventId: number,
  fields: Partial<LabelShot>,
): LabelShot {
  const row = labelShot(id, pointId, {
    eventId,
    videoTime: 10 + eventId,
    stroke: "forehand",
    result: "in",
    spin: "topspin",
    ...fields,
  });
  return {
    ...row,
    seed: {
      hitter: row.hitter,
      stroke: row.stroke,
      result: row.result,
      spin: row.spin,
      contact_x: row.contactX,
      contact_y: row.contactY,
      landing_x: row.landingX,
      landing_y: row.landingY,
      video_time: row.videoTime,
    },
  };
}

const at = (contactX: number, contactY: number) => ({ contactX, contactY });
const lands = (landingX: number, landingY: number) => ({ landingX, landingY });

const serve = (id: string, pointId: string, eventId: number, placed: boolean) =>
  shot(id, pointId, eventId, {
    hitter: "p1",
    stroke: "first_serve",
    spin: "flat",
    ...at(1, 0),
    ...(placed ? lands(-2, 17) : {}),
  });

const points: LabelPoint[] = [
  labelPoint("point-1", 0, {
    winner: "p2",
    ending: "error",
    endedBy: "p1",
    shots: [
      serve("serve", "point-1", 1, onlyReturn),
      shot("return", "point-1", 2, { hitter: "p2", spin: null }),
      shot("volley", "point-1", 3, {
        hitter: "p1",
        stroke: "forehand_volley",
        ...at(1, 9),
        ...lands(1, 19),
      }),
      shot("fourth", "point-1", 4, {
        hitter: "p2",
        ...at(1, onlyReturn ? 23 : 14),
        ...lands(1, 4),
      }),
      shot("last", "point-1", 5, {
        hitter: "p1",
        result: "out",
        ...at(1, 0),
        ...lands(1, 25.5),
      }),
    ],
  }),
  labelPoint("point-2", 1, {
    winner: "p1",
    ending: "ace",
    endedBy: "p1",
    serveSide: "ad",
    shots: [serve("ace", "point-2", 30, true)],
  }),
];

const saved = async () => ({ ok: true, status: "edited" }) as const;

createRoot(document.getElementById("root")!).render(
  <LabelConsole
    // No recorded score, so no question about it comes before the point's own.
    session={{ ...labelSessionFixture(), points, matchScore: null }}
    marks={{ points: {}, shots: {}, suggestions: [], serveSides: {} }}
    video={null}
    viewerKind="labeller"
    exit={{ href: "/admin/labels", label: "Back to Labels" }}
    onSaveShot={saved}
    onSavePoint={saved}
    operations={
      {} as unknown as React.ComponentProps<typeof LabelConsole>["operations"]
    }
  />,
);
