"use client";

/**
 * TrimStepContent — step 3: the video check.
 *
 * The one screen where the file is the interface. A 16:9 player on ink-900
 * with a row of 28px controls in a bottom gradient — the jumps and frame steps
 * ranged longest-outward around play, then mute — and the playhead time in a
 * mono capsule; beneath it the filmstrip, trimmed-out ends washed in page
 * tone, the kept window one 2px Signal Blue bracket whose ends are the
 * handles; under it the two cut fields — each the cut's own timecode joined to
 * the button that moves that cut to the playhead — and one line of key chips;
 * then the two camera questions the vendor refuses a job without.
 * Design: Upload Wizard v5, frame 3c; the joined field is canvas variation D.
 *
 * Everything runs against the LOCAL file through an object URL, so trimming
 * is instant and nothing leaves the browser.
 *
 * ── What the rail does, and what it doesn't ─────────────────────────────────
 * A press anywhere on it plays from there — the rail is the only place that
 * says "show me this part of the match", and watching is how you tell whether
 * the first serve sits inside the window. The bracket is a MARK, not a
 * control: it cannot be dragged as a whole, so there is no gesture that moves
 * both cuts at once and no way to shift a placed window by accident. Only the
 * two handles drag.
 *
 * The rail once zoomed ~14x around a handle you held still for 200ms, and
 * panned when you dragged near an edge. It rescaled the coordinate system
 * mid-gesture — slow down to be precise and the whole rail jumped, which read
 * as a bug rather than as help, and the animation ran setState every frame on
 * top of the drag's own. Precision lives in the keyboard now: a focused handle
 * arrows one frame at a time (a second with Shift), and each cut field's button
 * — the I and O keys — puts that cut exactly where the playhead is after you
 * have scrubbed to the frame you want.
 *
 * ── Why a drag is local until you let go ────────────────────────────────────
 * A drag used to write every pointer sample into the wizard's form state and
 * seek the video on each one. That re-rendered the whole flow per pixel and
 * queued a decode per pixel on a multi-gigabyte file — the handle lagged the
 * pointer and the frame arrived late. Now the handle follows the pointer from
 * a ref at frame cadence, the video seeks to the LATEST position only once
 * the previous seek has landed, and the form learns the cut on release.
 *
 * ── Why the gesture captures the pointer ────────────────────────────────────
 * Every gesture — a handle drag, a rail scrub, and the click that is a scrub of
 * zero distance — runs on handlers bound to the element that was pressed, with
 * `setPointerCapture` routing the rest of the gesture there. It used to
 * subscribe window listeners from an effect keyed on the drag state, and React
 * runs a passive effect AFTER the render that state schedules: a `pointerup`
 * delivered before that — a click while the thread is decoding a large file —
 * was never observed, so the step latched in scrub, the video never played and
 * every later mouse move seeked with no button held. Capture removes the
 * subscription, and so removes its timing.
 *
 * ── Attribution ─────────────────────────────────────────────────────────────
 * `initialTopPlayerIsPlayer1` is camera-relative and about the START OF THE
 * SELECTED WINDOW only — ends change every odd game. The browser cuts the file
 * to this window before upload, so the window's first frame is the vendor's
 * frame zero; an answer about the recording's first frame is wrong whenever
 * the window starts after an odd number of games. It is what maps the vendor's
 * per-player predictions back onto the right person, so it is asked here
 * beside the frame it describes, never defaulted, and Continue sleeps until
 * both answers are given (`docs/ui-revamp-guardrails.md` §3.1).
 */

import {
  memo,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import {
  ArrowLeftToLine,
  ArrowRightToLine,
  Check,
  Info,
  Pause,
  Play,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  XCircle,
} from "lucide-react";
import { useVideoFilmstrip } from "@/hooks/use-video-filmstrip";
import type { VideoProbeSummary } from "./types";
import {
  errorStripCls,
  focusRingCls,
  noteIconCls,
  noteStripCls,
} from "./styles";
import { Kbd } from "@/components/ui/kbd";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { isFormControl } from "./useWizardKeys";
import { formatClipLength, formatClock, formatTimecode } from "./utils";
import { FieldCaption } from "./FieldCaption";
import {
  courtEndHint,
  courtEndQuestion,
  type ScoutingSeatNames,
} from "./court-end-question";
import {
  EMPTY_TRIM_HISTORY,
  recordTrim,
  redoTrim,
  trimHistoryKey,
  undoTrim,
  type TrimHistory,
  type TrimWindow,
} from "./trim-history";
import { readIsMac } from "@/components/dashboard/ask/ask-shortcut";
import { effectiveFps } from "@/lib/services/upload/validators/splitstep-validator";

/** The platform never changes under a page, so its store never notifies. */
const subscribeNever = () => () => {};

/** The two camera answers, by their FormData field. */
export type CameraAnswer = "fixedCamera" | "initialTopPlayerIsPlayer1";

export interface TrimStepContentProps {
  videoFile: File | null;
  probe: VideoProbeSummary | null;
  startSeconds: number | undefined;
  endSeconds: number | undefined;
  /** Provider-supplied floor, so this component never names a vendor. */
  minTrimSeconds: number;
  /**
   * What Continue refused with — today, that the window costs more than is
   * left this month. Raised on the click rather than by disabling Continue, so
   * it has to be said HERE: the wizard's shared `error` is otherwise rendered
   * only on the details step, and a refusal nobody can read is a dead button.
   */
  refusal?: string | null;
  /** "Marcus" when the match is a roster player's; null when it is the uploader's. */
  subjectFirstName: string | null;
  /**
   * A scouting match's two typed seats, and only for a scouting match. The
   * court-end question then asks about seat one by name and never says
   * "You" — neither player is the uploader (`court-end-question.ts`). Absent
   * or null for every other match.
   */
  scoutingSeats?: ScoutingSeatNames | null;
  fixedCamera: boolean | undefined;
  initialTopPlayerIsPlayer1: boolean | undefined;
  /**
   * The top-player answer was dropped because the window start travelled far
   * enough that it stopped describing the frame it was given for. Only the
   * question's hint changes — it says why the answer went blank rather than
   * leaving the player to find an emptied question on their own.
   */
  topPlayerAnswerStale?: boolean;
  /**
   * The viewer has never created a match. Adds one caption under the
   * top-player question saying what "top of frame" means — and nothing else:
   * the question, its answers and its state are the same either way.
   */
  firstUpload?: boolean;
  onTrimChange: (startSeconds: number, endSeconds: number) => void;
  onAnswer: (field: CameraAnswer, value: boolean) => void;
}

type Handle = "start" | "end";

const HANDLES: readonly Handle[] = ["start", "end"];

/** Rail height in CSS pixels. Also sets the thumbnail size. */
const RAIL_HEIGHT_PX = 52;

/**
 * How often the playhead is mirrored into React state.
 *
 * The marker and the clock are written imperatively (see `applyPlayhead`) and
 * cost no render. The two Set buttons cannot be: `disabled` is a rendered
 * attribute, so their side of the playhead has to go through state. The timer
 * reads the ref when it fires rather than closing over a stale sample, and
 * republishes ONLY when the new time would flip one of those two buttons — a
 * playing video otherwise re-rendered the whole step five times a second to
 * move a number that nothing reads.
 */
const PLAYHEAD_PUBLISH_MS = 200;

/** Floating frame preview. Height follows the video's own aspect ratio. */
const PREVIEW_WIDTH_PX = 132;

const FALLBACK_ASPECT = 16 / 9;

/**
 * The player's ceiling. 720 × 405 in the design's column — 16:9 fills the
 * width and shares its edges with the rail beneath it, so player and scrubber
 * read as one instrument. Squarer or portrait clips hit the cap and centre.
 */
const PLAYER_MAX_HEIGHT = "405px";

/**
 * The two coarse in-frame jumps, in seconds. The gap in the old scale sat
 * between one frame (~0.03s) and ten seconds — nothing nudged by a second,
 * which is what landing a cut on a serve needs, so a dedicated 1s hop fills
 * it; 10s remains the step's own short hop across a rally.
 */
const SHORT_JUMP_SECONDS = 1;
const LONG_JUMP_SECONDS = 10;

/**
 * A cut, and the two things you do to it, as one control.
 *
 * The number is the way BACK to the cut (it seeks the playhead there, moving
 * nothing); the button beside it is the way the cut comes to YOU — scrub to the
 * first serve, press it, and the window starts there. They were a readout and a
 * separate button on a row of its own; joining them costs the step a whole tier
 * and leaves no doubt which cut a press moves.
 *
 * The keycap the button used to carry goes back to the hint line: an icon-only
 * control has nowhere to put it, and a lone glyph cannot teach `I` on its own.
 *
 * No `overflow-hidden` on the group, deliberately: `focusRingCls` is a
 * box-shadow, and clipping it would leave a keyboard user with no visible
 * focus. The children carry the inner radii instead.
 */
function CutField({
  side,
  label,
  time,
  onJump,
  onSet,
  setDisabled,
  rule,
}: {
  side: Handle;
  label: string;
  time: number;
  onJump: () => void;
  onSet: () => void;
  setDisabled: boolean;
  /** Where this cut belongs, printed under the field it applies to. */
  rule: string;
}) {
  const isStart = side === "start";
  const ruleId = useId();
  const Glyph = isStart ? ArrowLeftToLine : ArrowRightToLine;

  const readout = (
    <ChromeTooltip label={`Go to the ${isStart ? "start" : "end"}`}>
      <button
        type="button"
        onClick={onJump}
        aria-label={`Jump to the trim ${isStart ? "start" : "end"}`}
        // `items-center`, not `items-baseline`: the field is `items-stretch`, so
        // a baseline-aligned label sits at the TOP of the stretched box while the
        // glyph beside it centres, and the two read as misaligned. Centring also
        // suits the pairing — a 9px letter-spaced label against a 12px mono
        // number looks dropped on a shared baseline. `min-w` + `justify-center`
        // give Start and End one width with the pair centred in it. Centring
        // line boxes is not centring letters: `text-box` trims each span to its
        // cap height, so the 9px capitals and the 12px digits centre on the
        // ink, and the label's negative margin takes back the trailing 2.5px of
        // letter-spacing that pushed the pair off-centre.
        className={`inline-flex min-w-[112px] cursor-pointer items-center justify-center gap-1.5 px-2.5 py-2 leading-none transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] ${
          isStart
            ? "rounded-l-[var(--radius-cell)]"
            : "rounded-r-[var(--radius-cell)]"
        } ${focusRingCls}`}
      >
        <span
          className="eyebrow-sm mr-[-2.5px] [text-box:trim-both_cap_alphabetic]"
          style={{ color: "var(--ink-600)" }}
        >
          {label}
        </span>
        <span className="mono tabular text-[12px] font-medium text-[var(--ink-900)] [text-box:trim-both_cap_alphabetic]">
          {formatTimecode(time)}
        </span>
      </button>
    </ChromeTooltip>
  );

  const action = (
    <ChromeTooltip
      label={`Set the ${isStart ? "start" : "end"} here`}
      shortcut={isStart ? "I" : "O"}
    >
      <button
        type="button"
        onClick={onSet}
        disabled={setDisabled}
        aria-label={`Set the trim ${isStart ? "start" : "end"} to the current position`}
        aria-describedby={ruleId}
        className={`inline-flex w-8 cursor-pointer items-center justify-center text-[var(--ink-700)] transition-colors duration-[var(--duration-hover)] hover:bg-[var(--surface-subtle)] disabled:pointer-events-none disabled:opacity-50 touch:hit-area ${
          isStart
            ? "rounded-r-[var(--radius-cell)] border-l border-[var(--border-field)]"
            : "rounded-l-[var(--radius-cell)] border-r border-[var(--border-field)]"
        } ${focusRingCls}`}
      >
        <Glyph className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
      </button>
    </ChromeTooltip>
  );

  return (
    <div
      className={`flex flex-col gap-1.5 ${isStart ? "items-start" : "items-end"}`}
    >
      <div className="inline-flex items-stretch rounded-[var(--radius-button)] border border-[var(--border-field)] bg-[var(--surface-card)]">
        {isStart ? readout : action}
        {isStart ? action : readout}
      </div>
      <span
        id={ruleId}
        className="px-0.5 text-[11px] leading-[1.4] text-[var(--ink-600)]"
      >
        {rule}
      </span>
    </div>
  );
}

/** `touch:hit-area`: a 44px tap area on touch round the unchanged 28px button. */
const controlCls = `inline-flex size-7 items-center justify-center rounded-[var(--radius-element)] text-white transition-colors duration-[var(--duration-fast)] hover:bg-white/10 touch:hit-area ${focusRingCls}`;

/** A coarse jump in the in-frame control row: a mono caption where the frame
 *  steps carry an icon, the spoken name on the button. */
function JumpButton({
  label,
  onClick,
  children,
}: {
  label: string;
  onClick: () => void;
  children: string;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={`${controlCls} mono tabular text-[10px] font-medium`}
      aria-label={label}
    >
      <span aria-hidden="true">{children}</span>
    </button>
  );
}

/**
 * One of a pair of title-only check-dot cards, 40px tall. The dot is the
 * state; the border and wash confirm it.
 */
function OptionCard({
  label,
  selected,
  onSelect,
}: {
  label: string;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      onClick={onSelect}
      className={`flex h-10 cursor-pointer items-center gap-2.5 rounded-[var(--radius-element)] border px-3 text-[12px] font-medium whitespace-nowrap text-[var(--ink-900)] transition-colors duration-[var(--duration-fast)] ${
        selected
          ? "border-[var(--blue)] bg-[var(--blue-tint-08)]"
          : "border-[var(--border-field)] hover:bg-[var(--surface-subtle)]"
      } ${focusRingCls}`}
    >
      {selected ? (
        <span className="inline-flex size-3.5 shrink-0 items-center justify-center rounded-full bg-[var(--blue)]">
          <Check
            className="size-[9px] text-white"
            strokeWidth={2.5}
            aria-hidden="true"
          />
        </span>
      ) : (
        <span className="inline-flex size-3.5 shrink-0 rounded-full border border-[var(--ink-300)]" />
      )}
      {label}
    </button>
  );
}

/**
 * One required question: the field caption with the form's red asterisk, a pair of
 * cards, and the contract sentence under them as text-micro.
 */
export function Question({
  label,
  subject,
  hint,
  value,
  options,
  onChange,
}: {
  label: string;
  /** A name leading the caption — see `FieldCaption`. */
  subject?: string;
  hint: string;
  value: boolean | undefined;
  options: readonly [
    { value: boolean; label: string },
    { value: boolean; label: string },
  ];
  onChange: (value: boolean) => void;
}) {
  return (
    <div className="flex flex-col gap-2.5">
      <FieldCaption subject={subject} label={label} required />
      <div
        role="radiogroup"
        aria-label={subject ? `${subject} ${label}` : label}
        className="grid grid-cols-2 gap-2"
      >
        {options.map((option) => (
          <OptionCard
            key={option.label}
            label={option.label}
            selected={value === option.value}
            onSelect={() => onChange(option.value)}
          />
        ))}
      </div>
      <span className="text-micro">{hint}</span>
    </div>
  );
}

function TrimStepContentImpl({
  videoFile,
  probe,
  startSeconds,
  endSeconds,
  minTrimSeconds,
  refusal = null,
  subjectFirstName,
  scoutingSeats = null,
  fixedCamera,
  initialTopPlayerIsPlayer1,
  topPlayerAnswerStale = false,
  firstUpload = false,
  onTrimChange: onTrimChangeProp,
  onAnswer,
}: TrimStepContentProps) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const previewCanvasRef = useRef<HTMLCanvasElement>(null);

  /**
   * The gesture in progress: a cut being moved, or the playhead being scrubbed
   * along the rail. `"scrub"` touches no cut — it only says where to watch.
   */
  const [dragging, setDragging] = useState<Handle | "scrub" | null>(null);
  // Where the drag has taken the cuts so far — shown live, committed to the
  // form on release. Null while nothing is being dragged.
  const [live, setLive] = useState<{ start: number; end: number } | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isMuted, setIsMuted] = useState(false);
  const [railWidth, setRailWidth] = useState(0);

  const duration = probe?.durationSeconds ?? 0;
  // Mirrored for the imperative playhead and the pointer handlers, which must
  // not be rebuilt when a new file changes the length.
  const durationRef = useRef(duration);
  useEffect(() => {
    durationRef.current = duration;
  }, [duration]);
  const committedStart = startSeconds ?? 0;
  const committedEnd = endSeconds ?? duration;
  // What the rail draws: the drag in progress, else the form's cuts.
  const start = live?.start ?? committedStart;
  const end = live?.end ?? committedEnd;
  const selectedDuration = Math.max(0, end - start);

  /**
   * ⌘Z / ⌘⇧Z over the committed window (`trim-history.ts`).
   *
   * `committedRef` is the window as last committed, written synchronously by
   * every commit so two changes inside one render still record the right
   * "from"; the effect re-syncs it when the form changes on its own. History
   * belongs to one recording, so a new file starts it empty.
   */
  const committedRef = useRef<TrimWindow>({
    start: committedStart,
    end: committedEnd,
  });
  useEffect(() => {
    committedRef.current = { start: committedStart, end: committedEnd };
  }, [committedStart, committedEnd]);
  const historyRef = useRef<TrimHistory>(EMPTY_TRIM_HISTORY);
  useEffect(() => {
    historyRef.current = EMPTY_TRIM_HISTORY;
  }, [videoFile]);
  /** Every committed cut change goes through here, and so is undoable. */
  const onTrimChange = useCallback(
    (nextStart: number, nextEnd: number) => {
      const next = { start: nextStart, end: nextEnd };
      historyRef.current = recordTrim(
        historyRef.current,
        committedRef.current,
        next,
      );
      committedRef.current = next;
      onTrimChangeProp(nextStart, nextEnd);
    },
    [onTrimChangeProp],
  );
  const mac = useSyncExternalStore(subscribeNever, readIsMac, () => true);
  const tooShort = duration > 0 && selectedDuration < minTrimSeconds;

  /**
   * One frame, when we know the rate — the sampled rate, or the container
   * average where the browser could not sample (Firefox), snapped the same
   * way the validator judges it. Falls back to a reasonable nudge.
   */
  const frameRate = probe ? effectiveFps(probe) : null;
  const frameStep = frameRate ? 1 / frameRate : 0.1;
  // The cuts as the playhead publisher sees them, so the trailing timer can
  // ask "would this flip a Set button?" without closing over a render's
  // values. Mirrored, never read for paint — `start`/`end`/`frameStep`
  // themselves are what the buttons render from.
  const gateRef = useRef({ start, end, frameStep });
  useEffect(() => {
    gateRef.current = { start, end, frameStep };
  }, [start, end, frameStep]);

  const filmstrip = useVideoFilmstrip(videoFile, duration);

  // Playhead and its clock are written imperatively rather than held in state.
  // They update ~4x a second during playback and twice per pointermove while
  // dragging, and nothing else on this step depends on them. Re-rendering the
  // filmstrip and both questions to move one 2px line is waste on the one
  // thread that is busy decoding video.
  const playheadRef = useRef(0);
  const playheadElRef = useRef<HTMLDivElement>(null);
  const clockElRef = useRef<HTMLSpanElement>(null);
  // The gesture in progress, written SYNCHRONOUSLY in `onPointerDown` and
  // cleared synchronously on release. It is the authority, not `dragging`:
  // a `pointerup` that arrives before React has re-rendered — a click while
  // the main thread is decoding a large file — must still end the gesture,
  // so nothing about ending it may wait on a render or an effect. `dragging`
  // remains for what only paint needs (the handle's pressed tone, the drag
  // readout). Declared before the callbacks that read it.
  const draggingRef = useRef<Handle | "scrub" | null>(null);
  // The same playhead React can read — see PLAYHEAD_PUBLISH_MS.
  const [playheadTime, setPlayheadTime] = useState(0);
  const publishTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const publishPlayhead = useCallback(() => {
    if (publishTimerRef.current !== null) return;
    publishTimerRef.current = setTimeout(() => {
      publishTimerRef.current = null;
      setPlayheadTime((prev) => {
        const next = playheadRef.current;
        const { start, end, frameStep } = gateRef.current;
        // Same answer to both buttons means the render would be identical:
        // return `prev` and React bails out. `gateRef` may lag the cuts by a
        // render, which can only ever DELAY a flip to the next tick — and a
        // cut moving is itself a render that recomputes both booleans from
        // the live values below.
        const unchanged =
          prev < end - frameStep === next < end - frameStep &&
          prev > start + frameStep === next > start + frameStep;
        return unchanged ? prev : next;
      });
    }, PLAYHEAD_PUBLISH_MS);
  }, []);
  useEffect(
    () => () => {
      if (publishTimerRef.current !== null) {
        clearTimeout(publishTimerRef.current);
      }
    },
    [],
  );
  // One object URL per file, created AND revoked inside the effect, and the
  // element's src set from there rather than rendered. Leaking these pins the
  // file handle for the life of the page — but revoking a memoised URL from a
  // cleanup is worse: React runs every effect twice on mount in development,
  // and the second run found the URL already dead and the src already
  // stripped, so the player sat black. Owning both ends here means each run
  // gets a live URL of its own.
  useEffect(() => {
    const el = videoRef.current;
    if (!el || !videoFile) return;
    const url = URL.createObjectURL(videoFile);
    el.src = url;
    return () => {
      // Detach from the element before revoking. Safari otherwise keeps a
      // handle on the source alive — the same teardown order probe.ts uses.
      el.pause();
      el.removeAttribute("src");
      el.load();
      URL.revokeObjectURL(url);
    };
  }, [videoFile]);

  const applyPlayhead = useCallback(() => {
    const clock = clockElRef.current;
    if (clock) clock.textContent = formatTimecode(playheadRef.current);
    const el = playheadElRef.current;
    if (!el) return;
    const total = durationRef.current;
    const pct = total > 0 ? (playheadRef.current / total) * 100 : 0;
    el.style.left = `${pct}%`;
    // Hidden while a CUT is being dragged: the handle and its frame preview
    // are the reference then, and a second marker chasing them a decode
    // behind reads as jitter rather than as information. A scrub is the
    // opposite case — the playhead is the thing the gesture moves.
    const hidden =
      pct < 0 ||
      pct > 100 ||
      (draggingRef.current !== null && draggingRef.current !== "scrub");
    el.style.opacity = hidden ? "0" : "1";
    publishPlayhead();
  }, [publishPlayhead]);

  // A new source rewinds the playhead. Republished through the same trailing
  // timer the rest of the step uses, rather than a synchronous setState in an
  // effect body — it reads the ref when it fires, which is zero either way.
  useEffect(() => {
    playheadRef.current = 0;
    publishPlayhead();
  }, [videoFile, publishPlayhead]);

  // Rail width drives how many thumbnails tile across it.
  useEffect(() => {
    const el = railRef.current;
    if (!el) return;
    setRailWidth(el.getBoundingClientRect().width);
    const observer = new ResizeObserver((entries) => {
      setRailWidth(entries[0].contentRect.width);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [videoFile]);

  const seekTo = useCallback(
    (time: number) => {
      const el = videoRef.current;
      if (!el) return;
      el.currentTime = Math.max(0, Math.min(duration, time));
    },
    [duration],
  );

  // The position a drag most recently asked the video for. Seeks are
  // expensive on a large file and the element services one at a time, so
  // while one is in flight the newest request waits here and is issued from
  // handleSeeked — the frame shown is always the latest, never a backlog.
  const wantedSeekRef = useRef<number | null>(null);
  const seekLatest = useCallback(
    (time: number) => {
      const el = videoRef.current;
      if (!el) return;
      // Clamped BEFORE it is parked: `seekBy` and the I/O keys read the parked
      // value as the truthful position, and a raw overshoot (+10s near the end)
      // would have the next −1s measured from beyond the file.
      const clamped = Math.max(0, Math.min(duration, time));
      wantedSeekRef.current = clamped;
      if (el.seeking) return;
      wantedSeekRef.current = null;
      el.currentTime = clamped;
    },
    [duration],
  );

  const getRailRect = useCallback(
    () => railRef.current?.getBoundingClientRect() ?? null,
    [],
  );

  // The rail's box, measured once per gesture. `getBoundingClientRect()` forces
  // layout, and the whole rail is now a pointer surface — a trackpad sweep
  // asks 120+ times a second while the page is decoding a multi-gigabyte
  // video. The rail cannot move or resize mid-gesture (a resize re-renders and
  // the gesture is over by then), so one measurement at the press is enough.
  const gestureRectRef = useRef<DOMRect | null>(null);
  const positionFromEvent = useCallback(
    (clientX: number): number => {
      const rect = gestureRectRef.current ?? getRailRect();
      if (!rect) return 0;
      const ratio = Math.max(
        0,
        Math.min(1, (clientX - rect.left) / rect.width),
      );
      return ratio * durationRef.current;
    },
    [getRailRect],
  );

  /** Single clamp for both cuts. */
  const clampCut = useCallback(
    (handle: Handle, time: number, other: number): number =>
      handle === "start"
        ? Math.max(0, Math.min(time, other - frameStep))
        : Math.min(duration, Math.max(time, other + frameStep)),
    [duration, frameStep],
  );

  /** A keyboard nudge commits at once — one step, one write. */
  const moveHandle = useCallback(
    (handle: Handle, time: number) => {
      // `seekLatest`, not `seekTo`: a jump still decoding leaves its target
      // parked in `wantedSeekRef`, and a bare `currentTime` write here would be
      // undone the moment that seek lands and `handleSeeked` flushes the stale
      // value — the cut would be right and the frame on screen would not.
      // `seekLatest` REPLACES what is parked, so the cut's own position wins.
      // (The drag path reaches `seekTo` directly, but nulls the ref first.)
      if (handle === "start") {
        const next = clampCut("start", time, end);
        onTrimChange(next, end);
        seekLatest(next);
      } else {
        const next = clampCut("end", time, start);
        onTrimChange(start, next);
        seekLatest(next);
      }
    },
    [start, end, clampCut, onTrimChange, seekLatest],
  );

  /**
   * Undo or redo one committed change. Straight to the prop, not through
   * `onTrimChange`, so stepping through history records none of its own. The
   * video follows the cut that moved, as a nudge does. Refused mid-drag: the
   * gesture's release would overwrite whatever this restored.
   */
  const stepHistory = useCallback(
    (direction: "undo" | "redo"): boolean => {
      if (draggingRef.current) return false;
      const step = (direction === "undo" ? undoTrim : redoTrim)(
        historyRef.current,
        committedRef.current,
      );
      if (!step) return false;
      const previous = committedRef.current;
      historyRef.current = step.history;
      committedRef.current = step.window;
      onTrimChangeProp(step.window.start, step.window.end);
      seekLatest(
        step.window.start !== previous.start
          ? step.window.start
          : step.window.end,
      );
      return true;
    },
    [onTrimChangeProp, seekLatest],
  );

  // On `window`, unlike the step's other keys: after a click on the rail
  // focus may sit on the page body, outside this subtree, and ⌘Z must still
  // reach the trim. A text field keeps its own undo, and an open dialog
  // (Start over, Add hours) owns the keyboard: moving the cuts behind a modal
  // would hand Continue a window nobody saw change. Dialogs trap focus, so the
  // target is inside one whenever one is open. Judged from the target only —
  // never a document-wide `[aria-modal]` query: `MobileGate` is an
  // `aria-modal` alertdialog mounted on every dashboard page and merely
  // hidden at desktop widths, so such a query would switch ⌘Z off for good.
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const action = trimHistoryKey(e);
      if (!action || e.defaultPrevented || isFormControl(e.target)) return;
      if (
        (e.target as HTMLElement | null)?.closest?.(
          '[role="dialog"], [role="alertdialog"]',
        )
      ) {
        return;
      }
      if (stepHistory(action)) e.preventDefault();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [stepHistory]);

  // The drag itself. The pointer's position lands in a ref; one frame later
  // the rail redraws from it and the video is asked for that frame. Nothing
  // reaches the form until release.
  const liveRef = useRef<{ start: number; end: number } | null>(null);
  const liveRafRef = useRef<number | null>(null);
  const applyDrag = useCallback(
    (grab: Handle, time: number) => {
      const current = liveRef.current ?? {
        start: committedStart,
        end: committedEnd,
      };
      liveRef.current =
        grab === "start"
          ? { start: clampCut("start", time, current.end), end: current.end }
          : { start: current.start, end: clampCut("end", time, current.start) };
      if (liveRafRef.current === null) {
        liveRafRef.current = requestAnimationFrame(() => {
          liveRafRef.current = null;
          const value = liveRef.current;
          if (!value) return;
          setLive(value);
          seekLatest(grab === "end" ? value.end : value.start);
        });
      }
    },
    [committedStart, committedEnd, clampCut, seekLatest],
  );

  /** Play, without the toggle — what letting go of the rail does. */
  const play = useCallback(() => {
    const el = videoRef.current;
    if (el?.paused) void el.play().catch(() => undefined);
  }, []);

  // Drag inputs go through a ref so the pointer handlers can be built once and
  // never depend on a render having happened. Written in an effect, not during
  // render.
  const dragCtx = useRef({
    applyDrag,
    positionFromEvent,
    onTrimChange,
    seekTo,
    seekLatest,
    play,
  });
  useEffect(() => {
    dragCtx.current = {
      applyDrag,
      positionFromEvent,
      onTrimChange,
      seekTo,
      seekLatest,
      play,
    };
  });

  // What `document.body.style.cursor` was before the gesture took it. Set and
  // restored by the two functions below, never by an effect — a release that
  // beats the render must be able to hand the cursor back on its own.
  const previousCursorRef = useRef("");

  /**
   * Take the gesture, synchronously.
   *
   * The ref, the body cursor and the pointer capture are all in place before
   * this returns, so every later pointer event for this `pointerId` is routed
   * to the element that was pressed and is understood the moment it lands.
   */
  const beginGesture = useCallback(
    (grab: Handle | "scrub", e: ReactPointerEvent<HTMLElement>) => {
      draggingRef.current = grab;
      gestureRectRef.current = getRailRect();
      // The cursor stays the gesture's own for its whole length, even when the
      // pointer leaves the 24px handle — otherwise it flickers to an arrow the
      // moment you move faster than the handle can follow.
      previousCursorRef.current = document.body.style.cursor;
      document.body.style.cursor = grab === "scrub" ? "grabbing" : "ew-resize";
      try {
        e.currentTarget.setPointerCapture(e.pointerId);
      } catch {
        // A synthetic PointerEvent carries no active pointer id, so this
        // throws NotFoundError under a test harness. The handlers still sit
        // on the element the press landed on, so the gesture works without it.
      }
      setDragging(grab);
    },
    [getRailRect],
  );

  const onGesturePointerMove = useCallback((e: ReactPointerEvent) => {
    const grab = draggingRef.current;
    // No gesture in progress: a plain hover across the rail moves nothing.
    if (!grab) return;
    const ctx = dragCtx.current;
    const time = ctx.positionFromEvent(e.clientX);
    // A scrub writes nothing: it walks the playhead, and the player is the
    // output. Seeks coalesce, so a fast sweep across a multi-gigabyte file
    // decodes the frames it can keep up with rather than queueing all of them.
    if (grab === "scrub") ctx.seekLatest(time);
    else ctx.applyDrag(grab, time);
  }, []);

  /**
   * End it. The release, a cancel and a lost capture are the same event here,
   * and the ref makes the second one a no-op.
   */
  const endGesture = useCallback(() => {
    const grab = draggingRef.current;
    if (!grab) return;
    draggingRef.current = null;
    gestureRectRef.current = null;
    document.body.style.cursor = previousCursorRef.current;
    if (liveRafRef.current !== null) {
      cancelAnimationFrame(liveRafRef.current);
      liveRafRef.current = null;
    }
    // Let go of a scrub and it plays from where you landed — the same thing
    // a press on the rail does, a click being a scrub that never moved.
    if (grab === "scrub") {
      setDragging(null);
      dragCtx.current.play();
      return;
    }
    // Release is the one write: the form learns the cuts, and the video is
    // asked for the frame the cut actually landed on.
    const value = liveRef.current;
    liveRef.current = null;
    wantedSeekRef.current = null;
    if (value) {
      dragCtx.current.onTrimChange(value.start, value.end);
      dragCtx.current.seekTo(grab === "end" ? value.end : value.start);
    }
    setLive(null);
    setDragging(null);
  }, []);

  // The handle's own copies. A handle captures the pointer, so these fire for
  // the whole drag wherever it goes — and they stop AT the handle, because the
  // rail below carries the same events and a captured event still bubbles to
  // it. One pair rather than a handler per event: the stop-propagation half of
  // the contract is then stated once, and a fourth way for a gesture to end
  // cannot forget it.
  const endGestureOnHandle = useCallback(
    (e: ReactPointerEvent) => {
      e.stopPropagation();
      endGesture();
    },
    [endGesture],
  );
  const moveGestureOnHandle = useCallback(
    (e: ReactPointerEvent) => {
      e.stopPropagation();
      onGesturePointerMove(e);
    },
    [onGesturePointerMove],
  );

  const startDrag = useCallback(
    (grab: Handle, e: ReactPointerEvent<HTMLElement>) => {
      liveRef.current = { start: committedStart, end: committedEnd };
      setLive(liveRef.current);
      beginGesture(grab, e);
    },
    [committedStart, committedEnd, beginGesture],
  );

  const nudge = useCallback(
    (handle: Handle, direction: -1 | 1, coarse = false) => {
      const from = handle === "start" ? start : end;
      moveHandle(handle, from + (coarse ? 1 : frameStep) * direction);
    },
    [start, end, frameStep, moveHandle],
  );

  /**
   * Jump relative to where the video is *going*, not where it is.
   *
   * `el.currentTime` lags while a seek is in flight, so five quick taps on
   * +10s all measured from the same stale frame and moved ten seconds in
   * total. The pending request is the truthful origin when there is one.
   */
  const seekBy = useCallback(
    (delta: number) => {
      const el = videoRef.current;
      if (!el) return;
      seekLatest((wantedSeekRef.current ?? el.currentTime) + delta);
    },
    [seekLatest],
  );

  const togglePlay = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => undefined);
    else el.pause();
  }, []);

  const toggleMute = useCallback(() => {
    const el = videoRef.current;
    if (!el) return;
    el.muted = !el.muted;
    setIsMuted(el.muted);
  }, []);

  /**
   * Put a cut where the video already is — scrub to the first serve, press I,
   * and the window starts there. `moveHandle` owns the clamp and the
   * write; this only decides *which* time is meant.
   */
  const setHandleToPlayhead = useCallback(
    (handle: Handle) => {
      const el = videoRef.current;
      if (!el) return;
      // A pending seek is the truthful position, for the same reason `seekBy`
      // reads it: `currentTime` lags while one is in flight, so pressing this
      // straight after a jump would otherwise cut at the frame you left.
      const time = wantedSeekRef.current ?? el.currentTime;
      // Refused rather than clamped on the wrong side of the other cut: a
      // clamp would land one frame off that cut, which reads as the key
      // having picked a time of its own.
      if (
        handle === "start" ? time >= end - frameStep : time <= start + frameStep
      ) {
        return;
      }
      moveHandle(handle, time);
    },
    [start, end, frameStep, moveHandle],
  );

  // The two Set buttons' `disabled`. `playheadTime` rather than the ref,
  // because only a render can change an attribute — and the same rule is
  // re-applied against the LIVE value inside `setHandleToPlayhead`, so the
  // keys cannot slip through the ~200ms the mirror lags by. The mirror is
  // only republished when one of these two answers changes; it is a gate
  // sample, not a clock (the clock is written imperatively).
  const canSetStart = playheadTime < end - frameStep;
  const canSetEnd = playheadTime > start + frameStep;

  /**
   * The step's own keyboard, scoped to this subtree.
   *
   * A React handler on the step root rather than a listener on `window`: the
   * trim handles own their arrows (one frame, or a second with Shift) and stop
   * the event here, which a native document listener would never see because
   * React delegates at the root. Everything the wizard itself reads is left
   * alone — `Enter` is Continue and `Escape` is Back (`useWizardKeys`), and a
   * ctrl/meta/alt chord is somebody else's shortcut.
   */
  const onStepKeyDown = useCallback(
    (e: React.KeyboardEvent<HTMLDivElement>) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      if (isFormControl(e.target)) return;
      // The camera questions are radio cards, and a radiogroup's arrows belong
      // to it — seeking the video (or moving a cut on I/O) from inside a
      // question would be this step answering a key meant for that one.
      if ((e.target as HTMLElement | null)?.closest?.('[role="radiogroup"]')) {
        return;
      }
      switch (e.key) {
        case " ":
        case "Spacebar": {
          // Space on a focused <button> is that button's own activation.
          // Handling it here would toggle playback AND press the button.
          const node = e.target as HTMLElement | null;
          if (node?.closest?.("button")) return;
          e.preventDefault();
          togglePlay();
          return;
        }
        case "ArrowLeft":
          e.preventDefault();
          seekBy(e.shiftKey ? -LONG_JUMP_SECONDS : -SHORT_JUMP_SECONDS);
          return;
        case "ArrowRight":
          e.preventDefault();
          seekBy(e.shiftKey ? LONG_JUMP_SECONDS : SHORT_JUMP_SECONDS);
          return;
        case "i":
        case "I":
          e.preventDefault();
          setHandleToPlayhead("start");
          return;
        case "o":
        case "O":
          e.preventDefault();
          setHandleToPlayhead("end");
          return;
        default:
          return;
      }
    },
    [togglePlay, seekBy, setHandleToPlayhead],
  );

  /**
   * Keep the playhead marker in step, and paint the floating preview from the
   * main player — the drag already seeks it, so the frame it just landed on
   * costs a canvas blit instead of a whole extra decode.
   */
  const handleSeeked = useCallback(
    (e: React.SyntheticEvent<HTMLVideoElement>) => {
      const el = e.currentTarget;
      playheadRef.current = el.currentTime;
      applyPlayhead();

      // A drag — or a jump button — asked for a newer frame while this one
      // was decoding. Flushing it is what makes `seekLatest` a coalescer
      // rather than a dropper; gating it on a drag stranded the last tap.
      const wanted = wantedSeekRef.current;
      if (wanted !== null) {
        wantedSeekRef.current = null;
        el.currentTime = Math.max(0, Math.min(el.duration || wanted, wanted));
      }

      if (!draggingRef.current || draggingRef.current === "scrub") return;
      const canvas = previewCanvasRef.current;
      const ctx = canvas?.getContext("2d");
      if (!canvas || !ctx) return;
      try {
        ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
      } catch {
        // A codec the browser will decode but not paint. The clocks and the
        // rail still work; only the thumbnail is missing.
      }
    },
    [applyPlayhead],
  );

  /**
   * Force the first frame to paint. With `preload="metadata"` the element
   * knows its dimensions but has not decoded a frame, so the player sits black
   * until something seeks it.
   */
  const paintFirstFrame = useCallback(
    (e: React.SyntheticEvent<HTMLVideoElement>) => {
      const el = e.currentTarget;
      if (el.currentTime === 0) el.currentTime = 0.001;
    },
    [],
  );

  const handleTimeUpdate = useCallback(
    (e: React.SyntheticEvent<HTMLVideoElement>) => {
      playheadRef.current = e.currentTarget.currentTime;
      applyPlayhead();
    },
    [applyPlayhead],
  );

  // ---- Derived geometry ----

  const pct = useCallback(
    (time: number) => (duration > 0 ? (time / duration) * 100 : 0),
    [duration],
  );

  const startPct = pct(start);
  const endPct = pct(end);
  const draggedPct =
    dragging === "start" ? pct(start) : dragging === "end" ? pct(end) : 0;

  // Zoomed, a handle routinely sits outside the window. The bracket that spans
  // the selection is clipped to the rail; the handles themselves are hidden
  // rather than pinned to an edge, since a marker parked at 0% reads as "the
  // cut is here", which is exactly wrong.
  const visibleStartPct = Math.max(0, Math.min(100, startPct));
  const visibleEndPct = Math.max(0, Math.min(100, endPct));
  const selectionWidthPct = Math.max(0, visibleEndPct - visibleStartPct);

  const aspect =
    probe && probe.width > 0 && probe.height > 0
      ? probe.width / probe.height
      : FALLBACK_ASPECT;
  const previewHeightPx = Math.round(PREVIEW_WIDTH_PX / aspect);

  /**
   * Thumbnails tile at their natural aspect and are looked up by time. Zoomed
   * in, neighbouring slots resolve to the same sample and the strip visibly
   * repeats — which is honest: twenty frames is what was decoded.
   */
  const slots = useMemo(() => {
    const thumbWidth = Math.max(24, Math.round(RAIL_HEIGHT_PX * aspect));
    const count = railWidth > 0 ? Math.ceil(railWidth / thumbWidth) : 0;
    const frames = filmstrip.frames;
    if (count === 0 || frames.length === 0 || duration <= 0) return [];

    return Array.from({ length: count }, (_, i) => {
      const time = ((i + 0.5) / count) * duration;
      const index = Math.round((time / duration) * frames.length - 0.5);
      return {
        key: i,
        src: frames[Math.max(0, Math.min(frames.length - 1, index))],
      };
    });
  }, [aspect, railWidth, filmstrip.frames, duration]);

  // Who the court-end question is about, and what each answer says. For a
  // scouting match that is seat one's typed name and never "You"; its meaning —
  // `true` is player 1 at the top of the first frame — is the same either way.
  const courtEnd = courtEndQuestion({
    subjectFirstName,
    scouting: scoutingSeats,
  });

  // A saved draft keeps the trim window and the answers but cannot keep the
  // File, so there is nothing to check against. The footer's Continue sleeps
  // on the same fact.
  if (!videoFile) {
    return (
      <div className={noteStripCls}>
        <Info
          className={`${noteIconCls} text-[var(--ink-400)]`}
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <span>
          A saved draft keeps everything but the video. Go back a step and pick
          the file again to check it here.
        </span>
      </div>
    );
  }

  return (
    // `tabIndex={-1}` so a click on the player or the rail — neither of which
    // is focusable — lands focus on this root instead of the body, and the
    // keys below work without first tabbing to a control. It stays out of the
    // tab order, and out of the wizard chord's field walk, which skips
    // `tabindex="-1"` on purpose.
    <div
      tabIndex={-1}
      onKeyDown={onStepKeyDown}
      className="flex flex-col gap-5 outline-none"
    >
      {/* Player — local playback, no network. Native controls are omitted
          because the rail below is the scrub surface; a second timeline inside
          the frame would compete with it. */}
      <div
        className="focus-on-dark relative mx-auto w-full overflow-hidden rounded-[var(--radius-element)] bg-[var(--ink-900)]"
        style={{
          aspectRatio: aspect,
          maxHeight: PLAYER_MAX_HEIGHT,
          maxWidth: `calc(${PLAYER_MAX_HEIGHT} * ${aspect})`,
        }}
      >
        {/* No src here — the effect above sets it from the file. */}
        <video
          ref={videoRef}
          playsInline
          preload="metadata"
          onLoadedMetadata={paintFirstFrame}
          onSeeked={handleSeeked}
          onTimeUpdate={handleTimeUpdate}
          onPlay={() => setIsPlaying(true)}
          onPause={() => setIsPlaying(false)}
          onClick={togglePlay}
          className="block size-full cursor-pointer bg-black object-contain"
        />

        <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-center gap-2 bg-gradient-to-t from-black/55 to-transparent pt-8 pb-2.5">
          <div className="pointer-events-auto flex items-center gap-2">
            {/* Coarse jumps flank the frame steps, longest on the outside, so
                the row reads as one scale from ten seconds down to a frame. */}
            <JumpButton
              label="Back ten seconds"
              onClick={() => seekBy(-LONG_JUMP_SECONDS)}
            >
              −10s
            </JumpButton>
            <JumpButton
              label="Back one second"
              onClick={() => seekBy(-SHORT_JUMP_SECONDS)}
            >
              −1s
            </JumpButton>
            <ChromeTooltip label="Back one frame" side="top">
              <button
                type="button"
                onClick={() => seekBy(-frameStep)}
                className={controlCls}
                aria-label="Back one frame"
              >
                <SkipBack
                  className="size-3.5"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
            </ChromeTooltip>
            <ChromeTooltip label={isPlaying ? "Pause" : "Play"} side="top">
              <button
                type="button"
                onClick={togglePlay}
                aria-label={isPlaying ? "Pause" : "Play"}
                className={controlCls}
              >
                {isPlaying ? (
                  <Pause
                    className="size-4"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                ) : (
                  <Play
                    className="size-4"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                )}
              </button>
            </ChromeTooltip>
            <ChromeTooltip label="Forward one frame" side="top">
              <button
                type="button"
                onClick={() => seekBy(frameStep)}
                className={controlCls}
                aria-label="Forward one frame"
              >
                <SkipForward
                  className="size-3.5"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
            </ChromeTooltip>
            <JumpButton
              label="Forward one second"
              onClick={() => seekBy(SHORT_JUMP_SECONDS)}
            >
              +1s
            </JumpButton>
            <JumpButton
              label="Forward ten seconds"
              onClick={() => seekBy(LONG_JUMP_SECONDS)}
            >
              +10s
            </JumpButton>
            <span className="mx-1 h-3 w-px bg-white/35" aria-hidden="true" />
            <ChromeTooltip label={isMuted ? "Unmute" : "Mute"} side="top">
              <button
                type="button"
                onClick={toggleMute}
                aria-label={isMuted ? "Unmute" : "Mute"}
                className={controlCls}
              >
                {isMuted ? (
                  <VolumeX
                    className="size-3.5"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                ) : (
                  <Volume2
                    className="size-3.5"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                )}
              </button>
            </ChromeTooltip>
          </div>
        </div>

        {/* Playhead time — text written imperatively, see applyPlayhead. */}
        <span
          ref={clockElRef}
          className="mono tabular pointer-events-none absolute top-2.5 right-2.5 rounded-[var(--radius-cell)] bg-black/55 px-1.5 py-0.5 text-[10px] text-[var(--on-dark-strong)]"
        >
          {formatTimecode(0)}
        </span>
      </div>

      {/* Trim */}
      <div className="flex flex-col gap-2">
        <div className="flex items-baseline gap-2.5">
          <span className="eyebrow whitespace-nowrap">Window</span>
          <span className="flex-1" />
          {/* The window against the file. */}
          <span className="mono tabular text-[11px] text-[var(--ink-600)]">
            {formatTimecode(selectedDuration)} of {formatTimecode(duration)}
          </span>
        </div>

        <div className="relative py-0.5">
          {/* Live frame at the handle being dragged. Sits above the rail on its
              own layer so showing it never reflows the strip. */}
          {dragging && dragging !== "scrub" ? (
            <div
              className="pointer-events-none absolute bottom-[calc(100%+8px)] z-10 overflow-hidden rounded-[var(--radius-element)] border border-[var(--border-hairline)] bg-white shadow-[var(--shadow-dropdown)]"
              style={{
                width: PREVIEW_WIDTH_PX,
                left: `clamp(0px, calc(${draggedPct}% - ${PREVIEW_WIDTH_PX / 2}px), calc(100% - ${PREVIEW_WIDTH_PX}px))`,
              }}
            >
              <canvas
                ref={previewCanvasRef}
                width={PREVIEW_WIDTH_PX * 2}
                height={previewHeightPx * 2}
                className="block w-full bg-[var(--ink-900)]"
                style={{ height: previewHeightPx }}
              />
              <div className="mono tabular bg-white py-1 text-center text-[10px] text-[var(--ink-700)]">
                {formatClock(dragging === "start" ? start : end, {
                  tenths: true,
                })}
              </div>
            </div>
          ) : null}

          {/* Rail. Press and sweep to look through the match; let go and it
              plays from there. Only the two handles move a cut. */}
          <div
            ref={railRef}
            onPointerDown={(e) => {
              // Press, and keep the pointer: the rail CAPTURES it, so the
              // playhead follows it for as long as you hold no matter where it
              // wanders, and a sweep along the rail is a look through the
              // match. Let go and it plays from where you stopped.
              e.preventDefault();
              seekLatest(positionFromEvent(e.clientX));
              beginGesture("scrub", e);
            }}
            onPointerMove={onGesturePointerMove}
            onPointerUp={endGesture}
            onPointerCancel={endGesture}
            onLostPointerCapture={endGesture}
            className="relative cursor-pointer touch-none rounded-[var(--radius-element)] bg-[var(--ink-900)] select-none"
            style={{ height: RAIL_HEIGHT_PX }}
          >
            {duration > 0 ? (
              <>
                {/* Filmstrip */}
                <div className="absolute inset-0 flex overflow-hidden rounded-[var(--radius-element)]">
                  {slots.map((slot) => (
                    <div key={slot.key} className="h-full min-w-0 flex-1">
                      {slot.src ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img
                          src={slot.src}
                          alt=""
                          draggable={false}
                          className="size-full object-cover"
                        />
                      ) : null}
                    </div>
                  ))}
                </div>
                <span className="pointer-events-none absolute inset-0 rounded-[var(--radius-element)] bg-[rgba(13,13,13,0.22)]" />

                {filmstrip.isExtracting ? (
                  <span className="eyebrow-sm pointer-events-none absolute top-2 right-2 rounded-[var(--radius-cell)] bg-black/55 px-1.5 py-0.5 text-[var(--on-dark)]">
                    Reading frames
                  </span>
                ) : null}

                {/* Trimmed-out ends, washed in page tone */}
                <div
                  className="pointer-events-none absolute inset-y-0 left-0 rounded-l-[var(--radius-element)] bg-[rgba(250,250,250,0.86)]"
                  style={{ width: `${visibleStartPct}%` }}
                />
                <div
                  className="pointer-events-none absolute inset-y-0 right-0 rounded-r-[var(--radius-element)] bg-[rgba(250,250,250,0.86)]"
                  style={{ width: `${100 - visibleEndPct}%` }}
                />

                {/* The kept window: one 2px Signal Blue bracket. A mark, not
                    a control — a press inside it reaches the rail and plays
                    from there, and only the two handles move a cut. */}
                <div
                  role="presentation"
                  className="pointer-events-none absolute -top-0.5 -bottom-0.5 z-[1] rounded-[var(--radius-cell)] border-2 border-[var(--blue)]"
                  style={{
                    left: `${visibleStartPct}%`,
                    width: `${selectionWidthPct}%`,
                  }}
                />

                {/* Playhead — a single quiet hairline the rail's own height,
                    position written imperatively (see applyPlayhead). */}
                <div
                  ref={playheadElRef}
                  className="pointer-events-none absolute inset-y-0 z-[2] w-px bg-white/75"
                  style={{ left: 0 }}
                />

                {/* Handles — the bracket's ends, 10px with a white grip line.
                    The hit area is wider than the mark: 24px, and 44px to a
                    finger (`touch:hit-area`, centred on the same grab). */}
                {HANDLES.map((handle) => {
                  const value = handle === "start" ? start : end;
                  const handlePct = pct(value);
                  if (handlePct < 0 || handlePct > 100) return null;
                  return (
                    <div
                      key={handle}
                      role="slider"
                      tabIndex={0}
                      aria-label={
                        handle === "start" ? "Trim start" : "Trim end"
                      }
                      aria-valuemin={0}
                      aria-valuemax={duration}
                      aria-valuenow={value}
                      aria-valuetext={formatClock(value, { tenths: true })}
                      onPointerDown={(e) => {
                        e.stopPropagation();
                        e.preventDefault();
                        startDrag(handle, e);
                      }}
                      onPointerMove={moveGestureOnHandle}
                      onPointerUp={endGestureOnHandle}
                      onPointerCancel={endGestureOnHandle}
                      onLostPointerCapture={endGestureOnHandle}
                      onKeyDown={(e) => {
                        if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") {
                          return;
                        }
                        // A focused handle owns its arrows: one frame, or a
                        // second with Shift. Stopping here keeps the step's
                        // ±1s / ±10s seek from firing as well — it is a React
                        // handler on the step root for exactly this reason.
                        e.preventDefault();
                        e.stopPropagation();
                        nudge(
                          handle,
                          e.key === "ArrowLeft" ? -1 : 1,
                          e.shiftKey,
                        );
                      }}
                      className={`group/handle absolute -top-0.5 -bottom-0.5 z-[3] w-6 cursor-ew-resize touch:hit-area ${focusRingCls}`}
                      style={{ left: `calc(${handlePct}% - 13px)` }}
                    >
                      {/* 10px of Signal Blue on a 24px grab; hover and the
                          drag itself darken it so the hand knows it has it. */}
                      <span
                        className={`absolute inset-y-0 left-[7px] w-[10px] transition-colors duration-[var(--duration-hover)] group-hover/handle:bg-[var(--blue-hover)] ${
                          dragging === handle
                            ? "bg-[var(--blue-hover)]"
                            : "bg-[var(--blue)]"
                        } ${handle === "start" ? "rounded-l-[var(--radius-cell)]" : "rounded-r-[var(--radius-cell)]"}`}
                      >
                        <span className="absolute top-1/2 left-1 -mt-[7px] h-3.5 w-0.5 rounded-[1px] bg-white/90" />
                      </span>
                    </div>
                  );
                })}
              </>
            ) : null}
          </div>
        </div>

        {/* Each cut under its own end of the strip, the number and the thing
            that moves it in one field. The set half is disabled past the other
            cut: a start on or after the end is not a window, and the step
            refuses rather than clamping to a frame nobody chose. */}
        <div className="flex items-start justify-between gap-3 px-0.5 pt-0.5">
          <CutField
            side="start"
            label="Start"
            time={start}
            onJump={() => seekLatest(start)}
            onSet={() => setHandleToPlayhead("start")}
            setDisabled={!canSetStart}
            rule="Just before the first point"
          />
          <CutField
            side="end"
            label="End"
            time={end}
            onJump={() => seekLatest(end)}
            onSet={() => setHandleToPlayhead("end")}
            setDisabled={!canSetEnd}
            rule="Just after the last point"
          />
        </div>

        {/* The keys with no button of their own. `Kbd` is the product's
            one keyboard chip; `sm` is its inline-hint size, and a combo is
            adjacent chips, never one chip holding both keys. Lowercase for
            word-named keys, as the roster's hint and Help write them. */}
        <p className="mt-3 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-[11px] leading-[1.5] text-[var(--ink-600)]">
          <Kbd size="sm">space</Kbd>
          <span>play</span>
          <span aria-hidden="true" className="text-[var(--ink-300)]">
            ·
          </span>
          <Kbd size="sm">←</Kbd>
          <Kbd size="sm">→</Kbd>
          <span>1 s</span>
          <span aria-hidden="true" className="text-[var(--ink-300)]">
            ·
          </span>
          <Kbd size="sm">shift</Kbd>
          <Kbd size="sm">←</Kbd>
          <Kbd size="sm">→</Kbd>
          <span>10 s</span>
          <span aria-hidden="true" className="text-[var(--ink-300)]">
            ·
          </span>
          <Kbd size="sm">I</Kbd>
          <Kbd size="sm">O</Kbd>
          <span>set cuts</span>
          <span aria-hidden="true" className="text-[var(--ink-300)]">
            ·
          </span>
          <Kbd size="sm">{mac ? "⌘" : "ctrl"}</Kbd>
          <Kbd size="sm">Z</Kbd>
          <span>undo</span>
          <span aria-hidden="true" className="text-[var(--ink-300)]">
            ·
          </span>
          <Kbd size="sm">shift</Kbd>
          <Kbd size="sm">{mac ? "⌘" : "ctrl"}</Kbd>
          <Kbd size="sm">Z</Kbd>
          <span>redo</span>
        </p>

        {tooShort ? (
          <div className={errorStripCls}>
            <XCircle
              className={noteIconCls}
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <span>
              The window is under {formatClipLength(minTrimSeconds)} — widen it
              to cover every point.
            </span>
          </div>
        ) : null}

        {refusal ? (
          <div className={errorStripCls} role="alert">
            <XCircle
              className={noteIconCls}
              strokeWidth={1.5}
              aria-hidden="true"
            />
            <span>{refusal}</span>
          </div>
        ) : null}
      </div>

      {/* The two camera questions, under the strip. Both required — the
          analysis refuses a job without them, and the wrong answer to the
          second attributes every statistic to the wrong player. */}
      <div className="mt-2 grid grid-cols-2 gap-x-8 gap-y-2.5 border-t border-[var(--border-hairline)] pt-6">
        <Question
          label="Camera"
          hint="For the whole recording"
          value={fixedCamera}
          options={[
            { value: true, label: "Fixed" },
            { value: false, label: "Moved or panned" },
          ]}
          onChange={(v) => onAnswer("fixedCamera", v)}
        />
        <Question
          subject={courtEnd.subject}
          label={courtEnd.label}
          /* The answer is about one frame, so when that frame moves far enough
             the answer is dropped and the hint says so — an emptied question
             with its usual hint reads as a bug rather than a request.
             A window still starting at 0:00 has not been trimmed to the first
             point, so its first frame is likely the warm-up — where the
             players may not stand where they do for the first point. */
          hint={courtEndHint(
            topPlayerAnswerStale
              ? "Your window start moved — answer again for its new first frame"
              : committedStart === 0
                ? "Your window still starts at 0:00. Cut the warm-up first — then answer for the first frame you keep."
                : "At the start of your selected window — ends change every odd game",
            scoutingSeats,
          )}
          value={initialTopPlayerIsPlayer1}
          options={courtEnd.options}
          onChange={(v) => onAnswer("initialTopPlayerIsPlayer1", v)}
        />
        {/* First upload only: what "top of frame" means, in the guardrails'
            own terms (§4 — camera-relative, the window's first frame). Its
            own grid row, pinned to the question's column so it sits directly
            under it; the row gap matches the question's own 10px rhythm. */}
        {firstUpload ? (
          <p className="col-start-2 text-[11px] leading-[1.4] text-[var(--ink-600)]">
            Top of frame means the far end, away from the camera, in the first
            frame of your selected window.
          </p>
        ) : null}
      </div>
    </div>
  );
}

export const TrimStepContent = memo(TrimStepContentImpl);
