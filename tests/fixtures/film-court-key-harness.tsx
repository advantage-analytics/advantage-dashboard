import { createRoot } from "react-dom/client";

import { MatchDataProvider } from "@/components/dashboard/matches/match-data-provider";
import {
  FilmCourt,
  type FilmCourtProps,
} from "@/components/dashboard/matches/match-detail/film/film-court-card";

import { LET_ROW_MATCH, LET_ROW_POINTS } from "./let-row-points";

/** The film room's court card in each thing its last line can say. */
const noop = () => {};
const base = {
  mode: "point",
  title: "This point",
  caption: "9 shots",
  marks: [],
  youName: "Reid",
  opponentName: "Alvarez",
  controls: true,
  onHide: noop,
  onSelectMark: noop,
  seekKey: 0,
} satisfies FilmCourtProps;

const CARDS: Record<string, Partial<FilmCourtProps>> = {
  point: {},
  long: { caption: "24 shots" },
  between: { mode: "none" },
  match: { mode: "match", title: "Whole match", caption: "114 points" },
  names: {
    mode: "match",
    title: "Whole match",
    caption: "114 points",
    youName: "Fernandez-Lopez",
    opponentName: "Konstantinidis",
  },
};

createRoot(document.getElementById("root")!).render(
  <MatchDataProvider
    match={LET_ROW_MATCH}
    statsResult={null}
    points={LET_ROW_POINTS}
  >
    {Object.entries(CARDS).map(([id, over]) => (
      <div key={id} data-testid={id} className="mb-4 inline-block">
        <FilmCourt {...base} {...over} />
      </div>
    ))}
  </MatchDataProvider>,
);
