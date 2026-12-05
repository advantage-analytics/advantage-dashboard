import { createRoot } from "react-dom/client";

import { FilmPlayer } from "@/components/dashboard/matches/match-detail/film/film-player";
import { FilmReadOnlyContext } from "@/components/dashboard/matches/match-detail/film/film-read-only";
import type { AttachmentPlaybackProblem } from "@/components/dashboard/matches/match-detail/film/use-attachment-playback";

/**
 * The Video tab's player alone, on a URL that will not play, for
 * `film-playback-failed-analytics.spec.ts`. The address chooses the case:
 *
 *   `?src=`      the URL handed to the element (default: an HTML page, which
 *                every browser refuses as video)
 *   `?ro=1`      under `FilmReadOnlyContext`, as the share page mounts it
 *   `?problem=`  the renewal hook's terminal reason, instead of a passthrough
 */
const params = new URLSearchParams(window.location.search);
const problemReason = params.get("problem") as
  AttachmentPlaybackProblem["reason"] | null;
const problem: AttachmentPlaybackProblem | null = problemReason
  ? { reason: problemReason, message: "Stopped.", canRetry: false }
  : null;
const noop = () => {};

createRoot(document.getElementById("root")!).render(
  <FilmReadOnlyContext value={params.get("ro") === "1"}>
    <main className="w-[720px] p-6">
      <FilmPlayer
        url={problem ? null : (params.get("src") ?? "/not-a-video.mp4")}
        generation={0}
        resume={null}
        problem={problem}
        passthrough={!problem}
        background={false}
        stops={[]}
        allStops={[]}
        onTimeChange={noop}
        onPlaybackTime={noop}
        onPlaybackPlaying={noop}
        onLoadFailure={noop}
        onPlayRejected={noop}
        onRetry={noop}
        onEnterFullscreen={noop}
      />
    </main>
  </FilmReadOnlyContext>,
);
