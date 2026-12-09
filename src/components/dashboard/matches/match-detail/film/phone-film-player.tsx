"use client";

import {
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type Ref,
} from "react";
import { Play } from "lucide-react";

import { formatClock } from "../format-clock";
import { PROBLEM_TITLES, type FilmPlayerHandle } from "./film-player";
import { nextStop, prevStop, type FilmStop } from "./film-timeline";
import type {
  AttachmentPlaybackProblem,
  AttachmentResumeIntent,
} from "./use-attachment-playback";

/**
 * The film on the shared link's phone page, standing in for `FilmPlayer` so
 * the tab's state, and the room it opens, work unchanged.
 *
 * It never plays here. The phone's own player would take a press on the film
 * full screen in ITS interface (an iPhone does that to any `<video>` with
 * controls), so the page shows the still, the room's play mark and the
 * match's length (design board 12C), and a press opens OUR room, playing:
 * the score, the points, dead time skipped, sideways (`FilmFullscreen`'s
 * `phone`). The element stays, without controls, as the room's hand-off
 * point: the playhead it is handed back on exit is where the next press
 * picks up.
 */
export function PhoneFilmPlayer({
  ref,
  url,
  poster,
  duration,
  generation,
  resume,
  problem,
  stops,
  onLoadFailure,
  onEnterFullscreen,
  onPlayed,
}: {
  ref: Ref<FilmPlayerHandle>;
  url: string | null;
  poster: string | null;
  /** The film's measured length in seconds, for the still's label. */
  duration: number | null;
  generation: number;
  resume: AttachmentResumeIntent | null;
  /**
   * The hook's terminal refusal (removed, denied, unreachable, unplayable):
   * said in the film's place, with the desktop player's headings, rather
   * than the slot quietly emptying.
   */
  problem: AttachmentPlaybackProblem | null;
  /** The applied cut, film order: what a step walks. */
  stops: FilmStop[];
  onLoadFailure: () => void;
  /** Opens the room on this element's playhead. */
  onEnterFullscreen: () => void;
  /** Every press of play, with its position, for the page's count. */
  onPlayed?: (positionSec: number) => void;
}) {
  const videoRef = useRef<HTMLVideoElement>(null);
  // A press is a request to WATCH: the room opens playing, so the snapshot it
  // reads says playing, though this element itself never starts.
  const wantsPlay = useRef(false);
  const applied = useRef<number | null>(null);
  // The label's length: the server's measurement, or the file's own once its
  // metadata is in (a vendor-lineage film has no stored length).
  const [fileLength, setFileLength] = useState<number | null>(null);
  const length = duration ?? fileLength;

  const seekTo = (seconds: number) => {
    const el = videoRef.current;
    if (el) el.currentTime = Math.max(0, seconds);
  };

  useImperativeHandle(ref, () => ({
    seekTo,
    seekBy: (delta) => seekTo((videoRef.current?.currentTime ?? 0) + delta),
    togglePlay: () => open(),
    play: () => open(),
    step: (direction) => {
      const now = videoRef.current?.currentTime ?? 0;
      const to = direction === 1 ? nextStop(stops, now) : prevStop(stops, now);
      if (to) seekTo(to.start);
    },
    pause: () => {
      wantsPlay.current = false;
      videoRef.current?.pause();
    },
    toggleSkipDead: () => {},
    toggleLoop: () => {},
    toggleMute: () => {},
    cycleRate: () => {},
    snapshot: () => ({
      time: videoRef.current?.currentTime ?? 0,
      playing: wantsPlay.current,
    }),
    frameRect: () => {
      const r = videoRef.current?.getBoundingClientRect();
      return r
        ? { left: r.left, top: r.top, width: r.width, height: r.height }
        : null;
    },
    // Never playing, so never a picture worth mirroring: the room loads its
    // own element from this playhead.
    videoElement: () => null,
  }));

  // A renewed URL lands the playhead the hook asks for.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !resume || applied.current === generation) return;
    applied.current = generation;
    el.currentTime = resume.filmTime;
  }, [resume, generation]);

  function open() {
    wantsPlay.current = true;
    onPlayed?.(Math.round(videoRef.current?.currentTime ?? 0));
    onEnterFullscreen();
    wantsPlay.current = false;
  }

  if (problem) {
    return (
      <div
        role="status"
        className="flex aspect-video w-full items-center justify-center rounded-[var(--radius-card)] bg-[var(--ink-900)] px-6 text-center"
      >
        <p className="text-body" style={{ color: "var(--on-dark)" }}>
          {PROBLEM_TITLES[problem.reason]}
        </p>
      </div>
    );
  }
  if (!url) return null;

  return (
    <div className="relative">
      <video
        ref={videoRef}
        src={url}
        poster={poster ?? undefined}
        playsInline
        disablePictureInPicture
        // Metadata only: the length for the label, a few kilobytes.
        preload="metadata"
        aria-hidden="true"
        tabIndex={-1}
        onError={onLoadFailure}
        onLoadedMetadata={(event) => {
          const seconds = event.currentTarget.duration;
          if (Number.isFinite(seconds) && seconds > 0) setFileLength(seconds);
        }}
        className="block aspect-video w-full rounded-[var(--radius-card)] bg-[var(--ink-900)] object-cover"
      />
      {poster && (
        // The still over the element, not only its `poster`: Safari drops a
        // poster once the room hands a playhead back, leaving a black frame.
        // eslint-disable-next-line @next/next/no-img-element -- a signed still
        <img
          src={poster}
          alt=""
          className="absolute inset-0 size-full rounded-[var(--radius-card)] object-cover"
        />
      )}
      <button
        type="button"
        onClick={open}
        aria-label={
          length ? `Play the match, ${formatClock(length)}` : "Play the match"
        }
        data-testid="shared-phone-film"
        className="focus-on-dark absolute inset-0 flex cursor-pointer items-center justify-center rounded-[var(--radius-card)]"
      >
        <span className="flex size-12 items-center justify-center rounded-[var(--radius-pill)] bg-[var(--ink-900)]/80">
          <Play
            className="ml-0.5 size-[17px] fill-white text-white"
            strokeWidth={0}
            aria-hidden="true"
          />
        </span>
        {length ? (
          <span className="mono tabular absolute right-2.5 bottom-2.5 rounded-[var(--radius-cell)] bg-[var(--ink-900)]/80 px-1.5 py-0.5 text-[11px] text-white">
            {formatClock(length)}
          </span>
        ) : null}
      </button>
    </div>
  );
}
