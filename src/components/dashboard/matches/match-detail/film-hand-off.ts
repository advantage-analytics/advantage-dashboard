import { MATCH_FILTERS_PARAM } from "@/components/dashboard/matches/match-detail/match-filters/model";
import { stripLegacyFilmQuery } from "@/components/dashboard/matches/match-detail/film/film-list-filters";
import { pointSetQuery } from "@/lib/match-video/point-set";

/**
 * The query string of a hand-off from the report into the Video tab — a
 * statistic's cut, a chart's point, "Watch these N points" — with every layer
 * the Video list reads from the URL removed: the shared filters (`?f=`), a
 * point set (`?pn=`/`?pnl=`), a pending point (`?point=`) and the pre-T7
 * quick cut. Each action then adds only its own.
 *
 * The point set is the one that bites: the film tab re-applies `?pn=` on
 * mount, AFTER it lands a pending cut, so a set left in the URL by an earlier
 * hand-off came back on top of the statistic just clicked.
 *
 * Other parameters (the Visualizations keys) are carried through.
 */
export function filmHandOffQuery(
  current: URLSearchParams | string,
): URLSearchParams {
  const query = new URLSearchParams(
    stripLegacyFilmQuery(pointSetQuery(new URLSearchParams(current), null)),
  );
  query.set("tab", "film");
  query.delete(MATCH_FILTERS_PARAM);
  query.delete("point");
  query.delete("fullscreen");
  return query;
}
