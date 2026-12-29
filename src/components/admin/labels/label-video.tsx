"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type RefObject,
} from "react";
import { Play, VideoOff } from "lucide-react";
import { FilmFramePending } from "@/components/dashboard/loading/film-frame-pending";
import { useFilmClockVars } from "@/components/dashboard/matches/match-detail/film/film-clock";
import { FILM_REFUSAL_COPY } from "@/components/dashboard/matches/match-detail/film/film-refusal-copy";
import {
  playbackFailure,
  type PlaybackFailure,
} from "@/components/dashboard/matches/match-detail/film/playback-failure";
import {
  REACHED_EPSILON_SECONDS,
  activeStopAt,
  deadTimeJump,
  nextStop,
  prevStop,
  setSegments,
} from "@/components/dashboard/matches/match-detail/film/film-timeline";
import {
  FilmTransport,
  PLAYBACK_RATES,
  type FilmTransportControl,
} from "@/components/dashboard/matches/match-detail/film/film-transport";
import { useSeekSettling } from "@/components/dashboard/matches/match-detail/film/use-seek-settling";
import { TooltipProvider } from "@/components/ui/tooltip";
import { track } from "@/lib/analytics";
import type { LabelPoint, LabelVideo } from "@/lib/services/labels/session";
import { advButton } from "@/lib/ui/adv-button";
import { controlName } from "@/lib/ui/control-name";
import { cn } from "@/lib/utils";
import {
  labelFilmStops,
  readAheadTarget,
  type LabelFilmStop,
} from "./label-film-stops";
import { KEY_OWNER_SELECTOR } from "./label-layout";
import { useLabelVideoProblemReport } from "./use-label-video-problem-report";

/**
 * The console's video: the labelled job's own file, with the Video tab's
 * full-screen transport (`FilmTransport`) over its foot.
 *
 * It owns its `<video>` rather than mounting `FilmPlayer`, whose own control
 * bar and rate/loop/skip state would leave the transport nothing to read.
 * Playback rules are the tab's (`film-timeline.ts`).
 *
 * - Credential: the signed URL from `loadJobVideo`; a media error shows
 *   "Reload", which re-signs.
 * - Buffering: `preload="auto"`, so the element keeps reading ahead while the
 *   labeller is paused on a point (the link to the container measured 1–17
 *   Mbps against a 2 Mbps film, 2026-10-19). A second, hidden element on the
 *   same URL sits at the next point's start whenever the first one has not
 *   buffered it (`readAheadTarget`); Chromium shares one media cache per URL,
 *   so the click to that row lands on bytes already fetched.
 * - Stops: label points on the console's playing rule (`label-film-stops.ts`),
 *   so Previous/Next, Loop and Skip dead time walk the spans the rail lights.
 * - Left off the bar (`HIDDEN`): bookmarks, scoreboard, layout exit, "More".
 * - Loading: `FilmFramePending` over the element and an `inert` transport until
 *   `canplay`; the frame stays clickable so a browser that waits for play can
 *   be asked.
 * - Clocks: see video-clock.ts; `startTimeSeconds` is subtracted in `seekTo`
 *   and added back in `onTime`, here only.
 * - `useFilmClockVars` writes `--film-t` / `--film-d`; `clockTargetRef` names a
 *   second element (the console root) so the rail shares the clock. `square`
 *   flushes the frame to a black stage.
 */
export interface LabelVideoHandle {
  /** Seek to a label's `videoTime` (analysis clock), converted to this file. */
  seekTo: (videoTime: number) => void;
  /**
   * The frame the element stands on, on the FILE's clock (no offset added),
   * or null with no element — T's "time = frame" adds `fileOffset` itself.
   */
  currentTime: () => number | null;
  togglePlay: () => void;
  /** Whether the film is running — read before a remount that would stop it. */
  isPlaying: () => boolean;
  /** Start the film; a no-op while it plays. */
  play: () => void;
  /** Stop the film where it is; a no-op while it is paused. */
  pause: () => void;
  /** The previous (-1) or next (1) point, as the transport's glyphs step. */
  step: (direction: -1 | 1) => void;
}

/** What the transport's title row says about the playing point. */
export interface LabelVideoReadout {
  title: string;
  subtitle: string | null;
  position: { index: number; total: number } | null;
}

const HIDDEN: readonly FilmTransportControl[] = [
  "saved",
  "court",
  "exit",
  "more",
];

const NO_READOUT: LabelVideoReadout = {
  title: "Video",
  subtitle: null,
  position: null,
};

const noop = () => {};

/** No second clock target: `useFilmClockVars` writes nothing through it. */
const NULL_REF: RefObject<HTMLElement | null> = { current: null };

export const LabelVideoPlayer = forwardRef<
  LabelVideoHandle,
  {
    video: LabelVideo | null;
    /** The session's rows, for the player's point stops. */
    points: readonly LabelPoint[];
    readout?: LabelVideoReadout;
    /** The file's position on the analysis clock, on every report. */
    onTime?: (videoTime: number) => void;
    /** The element paused, by whoever asked: the transport, a click, a seek's end. */
    onPause?: () => void;
    /**
     * The transport's Previous / Next, handed to the caller instead (which
     * steps through the handle's `step`): the console follows the film again.
     */
    onStep?: (direction: -1 | 1) => void;
    /** Playable on first render — for specs. A real element starts pending. */
    initialReady?: boolean;
    /** A media error on first render — for specs. */
    initialFailure?: PlaybackFailure | null;
    /**
     * A second element to carry `--film-t` / `--film-d` (the console root).
     */
    clockTargetRef?: RefObject<HTMLElement | null>;
    /** Square corners throughout, for a frame flush to the black stage. */
    square?: boolean;
  }
>(function LabelVideoPlayer(
  {
    video,
    points,
    readout = NO_READOUT,
    onTime,
    onPause,
    onStep,
    initialReady = false,
    initialFailure = null,
    clockTargetRef,
    square = false,
  },
  ref,
) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const readAheadRef = useRef<HTMLVideoElement>(null);
  const frameRef = useRef<HTMLDivElement>(null);
  /** The point the film was last inside, for Loop (see `film-player.tsx`). */
  const loopStopRef = useRef<LabelFilmStop | null>(null);

  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [rate, setRate] = useState<number>(1);
  const [looping, setLooping] = useState(false);
  const [skipDead, setSkipDead] = useState(false);
  const [failed, setFailed] = useState<PlaybackFailure | null>(initialFailure);
  const [ready, setReady] = useState(initialReady);
  const reportVideoError = useLabelVideoProblemReport(
    video?.url ?? null,
    ready,
  );
  // The paused frame, painted onto a canvas that stands in for the element:
  // Safari puts its Live Text button on a paused <video> with text in the
  // frame (signage, a scoreboard), over the court and the controls, and no
  // attribute turns it off. A canvas is not read, so while paused the element
  // is hidden under its own still. Drawing a frame from another origin taints
  // the canvas, which only stops it being read back — it still shows.
  const stillRef = useRef<HTMLCanvasElement>(null);
  const [still, setStill] = useState(false);
  const paintStill = useCallback(() => {
    const el = videoRef.current;
    const canvas = stillRef.current;
    if (!el || !canvas || !el.paused || el.videoWidth === 0) return;
    canvas.width = el.videoWidth;
    canvas.height = el.videoHeight;
    try {
      canvas.getContext("2d")?.drawImage(el, 0, 0);
      setStill(true);
    } catch {
      setStill(false);
    }
  }, []);

  const settling = useSeekSettling({ graceMs: 120, generation: 0 });
  const syncFrameClock = useFilmClockVars(videoRef, frameRef, playing);
  const syncTargetClock = useFilmClockVars(
    videoRef,
    clockTargetRef ?? NULL_REF,
    playing,
  );
  const syncClock = useCallback(() => {
    syncFrameClock();
    syncTargetClock();
  }, [syncFrameClock, syncTargetClock]);

  const offset = video?.startTimeSeconds ?? 0;
  const stops = useMemo(() => labelFilmStops(points, offset), [points, offset]);
  const segments = useMemo(
    () => setSegments(stops, duration),
    [stops, duration],
  );

  /** One place that moves the playhead everywhere it is read. */
  const pushTime = useCallback(
    (seconds: number) => {
      setCurrentTime(seconds);
      onTime?.(seconds + offset);
      syncClock();
    },
    [onTime, offset, syncClock],
  );

  const seek = useCallback(
    (seconds: number) => {
      const el = videoRef.current;
      if (!el) return;
      const max =
        Number.isFinite(el.duration) && el.duration > 0
          ? el.duration
          : undefined;
      const target = Math.max(0, max ? Math.min(seconds, max) : seconds);
      el.currentTime = target;
      // Loop follows the viewer: every seek is someone asking to be somewhere,
      // so the point being repeated moves with them (`film-player.tsx`).
      loopStopRef.current = activeStopAt(stops, target)?.stop ?? null;
      pushTime(target);
    },
    [stops, pushTime],
  );

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    // A refused `play()` is autoplay policy or a load the next seek
    // interrupted — never a broken file — so nothing is raised for it.
    if (el.paused) void el.play().catch(noop);
    else el.pause();
  }, []);

  const onFrameClick = useCallback(() => {
    const el = videoRef.current;
    if (el) {
      track("label_video_frame_clicked", {
        action: el.paused ? "play" : "pause",
        ready,
      });
    }
    togglePlay();
  }, [ready, togglePlay]);

  const step = useCallback(
    (direction: -1 | 1) => {
      const now = videoRef.current?.currentTime ?? 0;
      const stop =
        direction === 1 ? nextStop(stops, now) : prevStop(stops, now);
      if (stop) seek(stop.start);
    },
    [stops, seek],
  );

  const cycleRate = useCallback(() => {
    setRate((current) => {
      const i = PLAYBACK_RATES.indexOf(
        current as (typeof PLAYBACK_RATES)[number],
      );
      return PLAYBACK_RATES[(i + 1) % PLAYBACK_RATES.length];
    });
  }, []);
  const toggleLoop = useCallback(() => setLooping((v) => !v), []);
  const toggleMute = useCallback(() => setMuted((v) => !v), []);
  const toggleSkipDeadTime = useCallback(() => setSkipDead((v) => !v), []);

  // Element state React does not carry, written in one place.
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    el.playbackRate = rate;
    el.muted = muted;
  }, [rate, muted]);

  /** A playhead report, plus what Loop and Skip dead time do with it. */
  const onPlayhead = useCallback(
    (t: number) => {
      pushTime(t);
      const previous = loopStopRef.current;
      if (
        looping &&
        previous &&
        t >= previous.end - REACHED_EPSILON_SECONDS &&
        t < previous.end + 1
      ) {
        seek(previous.start);
        return;
      }
      loopStopRef.current = activeStopAt(stops, t)?.stop ?? null;
      if (skipDead) {
        const jump = deadTimeJump(stops, t);
        if (jump !== null) seek(jump);
      }
    },
    [stops, looping, skipDead, seek, pushTime],
  );

  // Read-ahead: move the hidden element to the next point when the playing
  // one has not got it. Only once playable, so it never races the first load,
  // and only on a new target, so a playhead report is not a fetch.
  const readAheadAt = useRef<number | null>(null);
  // A re-signed URL (Reload) is a fresh element: its read-ahead starts over.
  useEffect(() => {
    readAheadAt.current = null;
  }, [video?.url]);
  useEffect(() => {
    const el = videoRef.current;
    const ahead = readAheadRef.current;
    if (!ready || !el || !ahead) return;
    const buffered: { start: number; end: number }[] = [];
    for (let i = 0; i < el.buffered.length; i += 1) {
      buffered.push({ start: el.buffered.start(i), end: el.buffered.end(i) });
    }
    const target = readAheadTarget(stops, currentTime, buffered);
    if (target === null || target === readAheadAt.current) return;
    readAheadAt.current = target;
    ahead.currentTime = target;
  }, [ready, stops, currentTime]);

  /** Metadata is in: take the duration and paint the first frame. */
  const settle = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    setDuration(el.duration || 0);
    // With `preload="metadata"` nothing is decoded yet, so the frame sits
    // black until something seeks it; a hair past zero draws one frame.
    if (el.currentTime === 0) el.currentTime = 0.001;
    syncClock();
  }, [syncClock]);

  /** Playable: `canplay`, or any later event that finds `readyState` ≥ 3. */
  const checkReady = useCallback(() => {
    const el = videoRef.current;
    if (el && el.readyState >= 3) setReady(true);
  }, []);

  // An element the browser had cached can be past both events before React
  // attaches a listener; asking it is the reading that is true either way.
  useEffect(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.readyState >= 1) settle();
    checkReady();
  }, [settle, checkReady]);

  // ⇧D, ⇧L and M — the keys the transport's tooltips name. Space and ← / →
  // are the console's (it owns the handle); these three are the player's own
  // state. Loop and Skip dead time take ⇧: plain L and D are the console's. On the
  // console's terms: never from inside a control or an editor.
  useEffect(() => {
    if (!video) return;
    function onKeyDown(event: KeyboardEvent) {
      if (
        event.defaultPrevented ||
        event.metaKey ||
        event.ctrlKey ||
        event.altKey
      ) {
        return;
      }
      const key = event.key.toLowerCase();
      // ⇧L loops and ⇧D skips dead time; plain L and D are the console's
      // (let or lob, drop shot). M takes no ⇧.
      if (event.shiftKey !== (key === "l" || key === "d")) return;
      if (key !== "d" && key !== "l" && key !== "m") return;
      const target = event.target as Element | null;
      if (target?.closest?.(KEY_OWNER_SELECTOR)) return;
      event.preventDefault();
      if (key === "d") toggleSkipDeadTime();
      else if (key === "l") toggleLoop();
      else toggleMute();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [video, toggleSkipDeadTime, toggleLoop, toggleMute]);

  useImperativeHandle(
    ref,
    () => ({
      seekTo(videoTime) {
        seek(Math.max(0, videoTime - offset));
      },
      currentTime() {
        return videoRef.current?.currentTime ?? null;
      },
      togglePlay,
      isPlaying() {
        const el = videoRef.current;
        return el !== null && !el.paused && !el.ended;
      },
      play() {
        const el = videoRef.current;
        if (el?.paused) void el.play().catch(noop);
      },
      pause() {
        const el = videoRef.current;
        if (el && !el.paused) el.pause();
      },
      step,
    }),
    [offset, seek, togglePlay, step],
  );

  if (!video) {
    return (
      <div className="relative aspect-video w-full overflow-hidden rounded-[var(--radius-card)] bg-[#1A1A1C]">
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-center">
          <VideoOff
            className="size-8 text-white/50"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span className="text-[13px] text-white/70">
            No video for this job
          </span>
        </div>
      </div>
    );
  }

  // The link is still good, so it is most likely the file this browser
  // refused. Reload stays: a storage hiccup at load raises the same code.
  if (failed === "format") {
    return (
      <div
        role="alert"
        data-testid="film-format-panel"
        className="flex aspect-video w-full flex-col items-center justify-center gap-3 bg-[var(--surface-card)] px-6 text-center"
      >
        <span className="text-title" style={{ fontSize: "16px" }}>
          {FILM_REFUSAL_COPY.unsupportedFormat.heading}
        </span>
        <span
          className="text-body-sm max-w-[380px]"
          style={{ color: "var(--ink-600)" }}
        >
          {FILM_REFUSAL_COPY.unsupportedFormat.body}
        </span>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className={advButton("primary", "md")}
        >
          Reload
        </button>
      </div>
    );
  }

  // No endpoint re-signs this URL, so reloading the page is the only repair.
  if (failed) {
    return (
      <div
        role="alert"
        data-testid="film-reload-panel"
        className="flex aspect-video w-full flex-col items-center justify-center gap-3 bg-[var(--surface-card)] px-6 text-center"
      >
        <span className="text-title" style={{ fontSize: "16px" }}>
          The film stopped loading
        </span>
        <span
          className="text-body-sm max-w-[380px]"
          style={{ color: "var(--ink-600)" }}
        >
          Playback links are signed for a short window and this one has run out.
          Reloading the page signs a fresh one.
        </span>
        <button
          type="button"
          onClick={() => window.location.reload()}
          className={advButton("primary", "md")}
        >
          Reload
        </button>
      </div>
    );
  }

  return (
    <TooltipProvider>
      <div
        ref={frameRef}
        data-label-video-frame=""
        data-video-ready={ready ? "true" : "false"}
        className="relative aspect-video w-full overflow-hidden bg-[#1A1A1C]"
      >
        <video
          ref={videoRef}
          src={video.url}
          preload="auto"
          playsInline
          data-testid="label-video"
          data-film-seeking={settling.seeking ? "true" : undefined}
          // Hidden under its still while paused (`paintStill`); a click
          // lands on the layer below it.
          className={cn(
            "pointer-events-none absolute inset-0 h-full w-full object-contain transition-opacity duration-200",
            settling.seeking ? "opacity-60" : "opacity-100",
            still && "invisible",
          )}
          onPlay={() => {
            setStill(false);
            setPlaying(true);
          }}
          onPause={() => {
            setPlaying(false);
            paintStill();
            onPause?.();
          }}
          onLoadedMetadata={settle}
          onLoadedData={() => {
            settling.onLoadedData();
            checkReady();
            paintStill();
          }}
          onCanPlay={() => setReady(true)}
          onPlaying={() => setReady(true)}
          onDurationChange={(e) => {
            setDuration(e.currentTarget.duration || 0);
            syncClock();
          }}
          onTimeUpdate={(e) => onPlayhead(e.currentTarget.currentTime)}
          onSeeking={settling.onSeeking}
          onSeeked={(e) => {
            settling.onSeeked();
            checkReady();
            paintStill();
            onPlayhead(e.currentTarget.currentTime);
          }}
          onError={(e) => {
            reportVideoError(e.currentTarget.error?.code);
            setFailed(
              playbackFailure({
                code: e.currentTarget.error?.code,
                url: video.url,
                now: Date.now(),
              }),
            );
          }}
        >
          Your browser cannot play this video.
        </video>

        <canvas
          ref={stillRef}
          aria-hidden="true"
          data-label-video-still=""
          className={cn(
            "pointer-events-none absolute inset-0 h-full w-full object-contain",
            !still && "invisible",
          )}
        />

        {/* The element's click, on a layer over it: play or pause. Named for
            analytics, like the Play overlay below: autocapture masks text
            and attributes, so a click here was an anonymous div. Autocapture
            records buttons and links but never a plain div, so the click is
            sent as `label_video_frame_clicked` instead; make this layer a
            button or give it a pointer cursor and that call must go, or each
            click counts twice. */}
        <div
          aria-hidden="true"
          data-label-video-hit=""
          {...controlName("label_video_frame")}
          onClick={onFrameClick}
          className="absolute inset-0"
        />

        {/* The read-ahead: never shown, never played, same URL. No `src` until
            the film is playable: each element holds its own connection to
            storage and Safari allows about six per host. */}
        <video
          ref={readAheadRef}
          src={ready ? video.url : undefined}
          preload="auto"
          muted
          playsInline
          aria-hidden="true"
          tabIndex={-1}
          data-label-video-read-ahead=""
          className="hidden"
        />

        {/* Over the element and `pointer-events-none`: a click still
            reaches the layer under it, so a slow load never traps one. */}
        {!ready && (
          <div
            data-label-video-pending=""
            className="pointer-events-none absolute inset-0"
          >
            <FilmFramePending overlay tone="dark" />
          </div>
        )}

        {!playing && ready && (
          <button
            type="button"
            onClick={togglePlay}
            aria-label="Play"
            {...controlName("label_video_play_overlay")}
            className="absolute inset-0 flex cursor-pointer items-center justify-center"
          >
            <span className="flex h-10 w-10 items-center justify-center rounded-[var(--radius-pill)] bg-white/[0.14]">
              <Play
                className="ml-0.5 h-[15px] w-[15px] fill-white text-white"
                strokeWidth={0}
                aria-hidden="true"
              />
            </span>
          </button>
        )}

        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-[150px] bg-[linear-gradient(180deg,rgba(13,13,13,0)_0%,rgba(13,13,13,0.78)_70%,rgba(13,13,13,0.88)_100%)]"
        />

        <FilmTransport
          className="gap-[7px] px-4 pb-1.5"
          hide={HIDDEN}
          disabled={!ready}
          title={readout.title}
          subtitle={readout.subtitle}
          position={readout.position}
          segments={segments}
          duration={duration}
          currentTime={currentTime}
          playing={playing}
          muted={muted}
          rate={rate}
          looping={looping}
          skippingDeadTime={skipDead}
          saved={null}
          canStep={stops.length > 0}
          courtOn={false}
          previewSource={{ url: video.url, generation: 0 }}
          onSeek={seek}
          onTogglePlay={togglePlay}
          onStep={onStep ?? step}
          onToggleSaved={noop}
          onToggleSkipDeadTime={toggleSkipDeadTime}
          skipDeadShortcut="⇧D"
          onCycleRate={cycleRate}
          onToggleLoop={toggleLoop}
          loopShortcut="⇧L"
          onToggleMute={toggleMute}
          onToggleCourt={noop}
          onExit={noop}
        />
      </div>
    </TooltipProvider>
  );
});
