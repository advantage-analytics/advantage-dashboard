"use client";

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useTransition,
  type ReactElement,
  type ReactNode,
} from "react";
import {
  ArrowUpDown,
  Check,
  ChevronDown,
  Minus,
  Plus,
  VideoOff,
} from "lucide-react";
import { COURT_OPTIONS } from "@/components/dashboard/matches/new-match-wizard/court-options";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { DateField } from "@/components/ui/date-field";
import { MenuSelect, type MenuOption } from "@/components/ui/menu-select";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { LabelUploadInfo } from "@/lib/data/label-overview-server";
import { formatMatchDayMedium, matchDay } from "@/lib/data/match-day";
import { BACKHAND_OPTIONS, HAND_OPTIONS } from "@/lib/matches/hand-options";
import { MATCH_TYPE_OPTIONS } from "@/lib/matches/match-type";
import { decidedWinner } from "@/lib/matches/patch-match";
import {
  normalizeRound,
  roundFits,
  roundKindFor,
  roundOptionsFor,
} from "@/lib/matches/round-options";
import type { LabelSessionFieldsPatch } from "@/lib/services/labels/session-fields";
import type {
  LabelGameType,
  LabelSide,
  LabelStartScore,
  LabelVideo,
} from "@/lib/services/labels/session";
import { formatClock, parseClock } from "@/lib/services/labels/upload-edits";
import type { LabelUploadWriteResult } from "@/lib/services/labels/upload-edits-session";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";
import {
  formatStartScore,
  startScoreError,
  zeroStartScore,
} from "./label-start-score";

/**
 * "Entered at upload", the overview's second card, and the one place a wrong
 * answer from the upload wizard is put right.
 *
 * The players sit where they stand: the first frame of the analysed window,
 * then who the upload says is far and near in it. Who started on the far side
 * is the one answer that credits every point and stroke to the other player
 * when it is wrong, so the switch is the card's only button.
 *
 * Every field is a value with a control behind it, all in one row grammar.
 * Where a change goes:
 *
 *   - the labels: scoring, let serves, hands, where the video starts and ends
 *     (`label_sessions`), and the switch (every row, one database call);
 *   - the match record: score, event, round, date, type, court and format,
 *     through Edit match's own rules;
 *   - the next analysis: the camera and the analysed window. The results these
 *     labels are timed against were cut from the window that was sent.
 *
 * The last two are an admin's. A labeller is an outside vendor: they read them
 * as text, see the sides as Player 1 and Player 2, and never see the event,
 * round, date or uploader, which do not reach their page at all
 * (`labellerUploadInfo`).
 */

export interface LabelUploadCardProps {
  upload: LabelUploadInfo | null;
  names: Record<LabelSide, string>;
  audience: "admin" | "labeller";
  video?: LabelVideo | null;
  /** Live points, for the switch's confirm. */
  pointCount: number;
  adScoring: boolean;
  startScore: LabelStartScore | null;
  /** The first game's type: a tiebreak counts its points. */
  firstGameType?: LabelGameType;
  videoEndsEarly: boolean | null;
  /** The session's own fields. Absent: the card only reads. */
  onSessionFields?: (patch: LabelSessionFieldsPatch) => void;
  onSwitchPlayers?: (to: boolean) => Promise<LabelUploadWriteResult>;
  onSaveEdits?: (
    patch: Record<string, unknown>,
  ) => Promise<LabelUploadWriteResult>;
  onSaveMatch?: (
    patch: Record<string, unknown>,
  ) => Promise<LabelUploadWriteResult>;
}

/**
 * Where this file's menus and editors mount. The match dialog
 * (`components/label/match-details.tsx`) draws the same editors inside itself
 * and passes its own element: a menu mounted on the page would sit outside the
 * dialog's scroll lock, which swallows every wheel over it.
 */
export const UploadEditorContainer = createContext<HTMLElement | null>(null);

const INK_600 = { color: "var(--ink-600)" } as const;
const INK_900 = { color: "var(--ink-900)" } as const;

// ── Reading ──────────────────────────────────────────────────────────────────

/** "8–7 (11–9)", "6–3, 4–6": the entered score with its tiebreaks. */
export function scoreText(score: LabelUploadInfo["score"]): string | null {
  if (!score || score.player1.length === 0) return null;
  return score.player1
    .map((games, i) => {
      const a = score.player1_tiebreaks?.[i];
      const b = score.player2_tiebreaks?.[i];
      const breaker =
        typeof a === "number" && typeof b === "number" ? ` (${a}–${b})` : "";
      return `${games}–${score.player2[i] ?? 0}${breaker}`;
    })
    .join(", ");
}

/**
 * What the entered score says about who won, in the labeller's words. With no
 * names to go by it is how they can tell the players are the wrong way round:
 * if the one it names loses on the film, they are. Null when the score is
 * level or was not entered.
 */
export function scoreLeader(
  upload: LabelUploadInfo,
  names: Record<LabelSide, string>,
): string | null {
  const { score } = upload;
  const text = scoreText(score);
  if (!score || !text) return null;
  const decided = decidedWinner(
    score.player1,
    score.player2,
    Math.max(upload.bestOf ?? 3, 1),
    upload.gamesTo ?? 6,
  );
  const sets = score.player1.reduce(
    (n, games, i) => n + Math.sign(games - (score.player2[i] ?? 0)),
    0,
  );
  const side: LabelSide | null =
    decided !== null
      ? decided === "player1"
        ? "p1"
        : "p2"
      : sets > 0
        ? "p1"
        : sets < 0
          ? "p2"
          : null;
  if (side === null) return null;
  return `${names[side]} ${decided !== null ? "won" : "is ahead"} ${text}`;
}

/**
 * A type change, with the round it leaves behind: one that belonged to the old
 * type's list and not to the new one's goes, as it does in Edit match. A round
 * on neither list (an older spelling) is left for someone to read.
 */
export function typePatch(
  next: string,
  upload: Pick<LabelUploadInfo, "matchType" | "round">,
): Record<string, unknown> {
  const round = normalizeRound(upload.round);
  const gone =
    round !== null &&
    roundFits(round, roundKindFor(upload.matchType)) &&
    !roundFits(round, roundKindFor(next));
  return { match_type: next, ...(gone ? { round: null } : {}) };
}

/** Who is on the far side in the first frame; null when it was not answered. */
export function farSideOf(upload: LabelUploadInfo): LabelSide | null {
  if (upload.topPlayerIsPlayer1 === null) return null;
  return upload.topPlayerIsPlayer1 !== upload.playersSwitched ? "p1" : "p2";
}

// ── The card ─────────────────────────────────────────────────────────────────

export function LabelUploadCard(props: LabelUploadCardProps) {
  const { upload } = props;
  return (
    <section
      data-dashboard-card="Entered at upload"
      className="flex min-w-0 flex-col gap-4 rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] p-5 shadow-[var(--shadow-card)]"
    >
      {upload ? (
        <UploadBody {...props} upload={upload} />
      ) : (
        <>
          <h2 className="text-title" style={INK_900}>
            Entered at upload
          </h2>
          <p className="text-body" style={INK_600}>
            The upload’s inputs could not be read.
          </p>
        </>
      )}
    </section>
  );
}

function UploadBody({
  upload,
  names,
  audience,
  video = null,
  pointCount,
  adScoring,
  startScore,
  firstGameType = "game",
  videoEndsEarly,
  onSessionFields,
  onSwitchPlayers,
  onSaveEdits,
  onSaveMatch,
}: LabelUploadCardProps & { upload: LabelUploadInfo }) {
  const labeller = audience === "labeller";
  const [saving, startSaving] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);

  /** Run a write and show why it was refused. True once it landed. */
  function save(
    run: () => Promise<LabelUploadWriteResult>,
    after?: () => void,
  ) {
    setError(null);
    startSaving(async () => {
      try {
        const result = await run();
        if ("error" in result) setError(result.error);
        else after?.();
      } catch {
        setError("Could not save. Check your connection and try again.");
      }
    });
  }
  const saveEdits = onSaveEdits
    ? (patch: Record<string, unknown>) => save(() => onSaveEdits(patch))
    : undefined;
  const saveMatch = onSaveMatch
    ? (patch: Record<string, unknown>) => save(() => onSaveMatch(patch))
    : undefined;
  // The next analysis is an admin's, as the match record is.
  const saveNext =
    saveEdits && !labeller
      ? (patch: Record<string, unknown>) => saveEdits({ nextAnalysis: patch })
      : undefined;
  // A scheduled line decides its own event, date, type, court and format.
  const saveLine = upload.onScheduledLine ? undefined : saveMatch;
  const saveScore = upload.verified ? undefined : saveMatch;

  const far = farSideOf(upload);
  const near: LabelSide | null =
    far === null ? null : far === "p1" ? "p2" : "p1";
  const switched = upload.playersSwitched;
  const note = saving
    ? "Saving…"
    : switched
      ? upload.switchedBy === "labeller" && !labeller
        ? "Switched by the labeler"
        : "Players switched"
      : labeller
        ? scoreLeader(upload, names)
        : null;
  const kind = roundKindFor(upload.matchType);
  const round = normalizeRound(upload.round);
  const rounds = roundOptionsFor(kind);
  const roundOptions: MenuOption<string>[] =
    round && !rounds.some((option) => option.value === round)
      ? [{ value: round, label: round }, ...rounds]
      : [...rounds];
  const window_ = {
    start: upload.nextAnalysis.start ?? upload.trim.start,
    end: upload.nextAnalysis.end ?? upload.trim.end,
  };
  const windowText =
    window_.start === null && window_.end === null
      ? null
      : `${formatClock(window_.start ?? 0)} to ${window_.end === null ? "end" : formatClock(window_.end)}`;

  const score = (
    <Field key="score" label="Score">
      <ScoreEditor
        key={scoreText(upload.score) ?? "none"}
        upload={upload}
        names={names}
        disabled={saving}
        onSave={saveScore && ((next) => saveMatch?.({ score: next }))}
      />
    </Field>
  );
  const court = (
    <Field key="court" label="Court">
      <Choice
        label="Court"
        value={upload.courtType}
        options={COURT_OPTIONS}
        disabled={saving}
        onChange={saveLine && ((next) => saveLine({ court_type: next }))}
      />
    </Field>
  );
  const format = (
    <Field key="format" label="Format">
      <Choice
        label="Format"
        value={upload.bestOf === null ? null : String(upload.bestOf)}
        options={FORMATS}
        disabled={saving}
        onChange={
          saveLine && saveScore
            ? (next) => saveLine({ format: { best_of: Number(next) } })
            : undefined
        }
      />
    </Field>
  );
  const scoring = (
    <Field key="scoring" label="Scoring">
      <Choice
        label="Scoring"
        value={adScoring ? "ad" : "no-ad"}
        options={SCORING}
        onChange={
          onSessionFields &&
          ((next) => onSessionFields({ ad_scoring: next === "ad" }))
        }
      />
    </Field>
  );
  const rest = [
    <Field key="lets" label="Let serves">
      <Choice
        label="Let serves"
        value={
          upload.playOnLets === null
            ? null
            : upload.playOnLets
              ? "play-on"
              : "replay"
        }
        options={LETS}
        disabled={saving}
        onChange={
          saveEdits && ((next) => saveEdits({ playOnLets: next === "play-on" }))
        }
      />
    </Field>,
    <Field key="starts" label="Video starts">
      <StartEditor
        start={startScore}
        gameType={firstGameType}
        names={names}
        onSave={
          onSessionFields && ((next) => onSessionFields({ start_score: next }))
        }
      />
    </Field>,
    <Field key="ends" label="Video ends">
      <Choice
        label="Video ends"
        value={videoEndsEarly === true ? "early" : "last"}
        options={ENDS}
        width={300}
        onChange={
          onSessionFields &&
          ((next) => onSessionFields({ video_ends_early: next === "early" }))
        }
      />
    </Field>,
    <Field key="camera" label="Camera">
      <Choice
        label="Camera"
        value={
          (upload.nextAnalysis.fixedCamera ?? upload.fixedCamera) === null
            ? null
            : (upload.nextAnalysis.fixedCamera ?? upload.fixedCamera)
              ? "fixed"
              : "moved"
        }
        options={CAMERA}
        note={NEXT_ANALYSIS}
        disabled={saving}
        onChange={
          saveNext && ((next) => saveNext({ fixedCamera: next === "fixed" }))
        }
      />
    </Field>,
    <Field key="window" label="Analysed">
      <WindowEditor
        key={windowText ?? "none"}
        text={windowText}
        start={window_.start}
        end={window_.end}
        disabled={saving}
        onSave={saveNext}
      />
    </Field>,
  ];
  const left = labeller
    ? [score, court, format, scoring]
    : [
        score,
        <Field key="event" label="Event">
          <TextValue
            key={upload.event ?? ""}
            label="Event"
            value={upload.event}
            disabled={saving}
            onSave={saveLine && ((next) => saveLine({ tournament_name: next }))}
          />
        </Field>,
        <Field key="round" label="Round">
          {saveLine && kind === null ? (
            <ReadValue note="Set the type first">{upload.round}</ReadValue>
          ) : (
            <Choice
              label="Round"
              value={round}
              options={roundOptions}
              scroll
              disabled={saving}
              onChange={saveLine && ((next) => saveLine({ round: next }))}
            />
          )}
        </Field>,
        <Field key="played" label="Played">
          <PlayedEditor
            key={matchDay(upload.playedAt) ?? "none"}
            day={matchDay(upload.playedAt)}
            disabled={saving}
            onSave={saveLine && ((next) => saveLine({ date: next }))}
          />
        </Field>,
        <Field key="type" label="Type">
          <Choice
            label="Type"
            value={upload.matchType}
            options={MATCH_TYPE_OPTIONS}
            disabled={saving}
            onChange={saveLine && ((next) => saveLine(typePatch(next, upload)))}
          />
        </Field>,
        court,
        format,
      ];
  const right = labeller ? rest : [scoring, ...rest];

  return (
    <>
      <div className="flex min-h-8 items-center justify-between gap-6">
        <h2 className="text-title" style={INK_900}>
          Entered at upload
        </h2>
        <div className="flex min-w-0 items-center gap-4">
          {note ? (
            <span
              role="status"
              data-upload-note=""
              className="text-body-sm flex min-w-0 items-center gap-1.5"
              style={INK_600}
            >
              {switched && !saving ? (
                <Check
                  className="size-3.5 shrink-0 text-[var(--success)]"
                  strokeWidth={2}
                  aria-hidden="true"
                />
              ) : null}
              <span className="truncate">{note}</span>
            </span>
          ) : null}
          {onSwitchPlayers ? (
            <button
              type="button"
              data-switch-session-players={switched ? "back" : "switch"}
              className={advButton("outline", "sm")}
              disabled={saving}
              onClick={() => {
                setError(null);
                setAsking(true);
              }}
            >
              <ArrowUpDown
                className="size-3.5"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              {switched ? "Switch back" : "Switch players"}
            </button>
          ) : null}
        </div>
      </div>

      <div className="grid grid-cols-[440px_minmax(0,1fr)] items-start gap-x-12 gap-y-6 max-[1100px]:grid-cols-1">
        <div className="flex max-w-[440px] min-w-0 flex-col">
          <FirstFrame video={video} at={upload.trim.start ?? 0} />
          {far === null || near === null ? (
            <>
              <Player
                side="p1"
                end=""
                upload={upload}
                names={names}
                disabled={saving}
                onSave={saveEdits}
              />
              <Player
                side="p2"
                end=""
                upload={upload}
                names={names}
                disabled={saving}
                onSave={saveEdits}
              />
            </>
          ) : (
            <>
              <Player
                side={far}
                end="Far"
                upload={upload}
                names={names}
                disabled={saving}
                onSave={saveEdits}
              />
              <Player
                side={near}
                end="Near"
                upload={upload}
                names={names}
                disabled={saving}
                onSave={saveEdits}
              />
            </>
          )}
        </div>
        <div className="grid grid-cols-2 gap-x-10">
          <dl className="flex min-w-0 flex-col">{left}</dl>
          <dl className="flex min-w-0 flex-col">{right}</dl>
        </div>
      </div>

      {error && !asking ? (
        <p role="alert" className="text-[12px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}

      {onSwitchPlayers ? (
        <ConfirmDialog
          open={asking}
          onOpenChange={setAsking}
          title={
            switched
              ? "Switch the players back?"
              : "Switch players in the whole match?"
          }
          description={switchDescription({
            upload,
            names,
            far,
            labeller,
            pointCount,
          })}
          confirmLabel={switched ? "Switch back" : "Switch players"}
          pendingLabel="Switching…"
          pending={saving}
          error={error}
          onConfirm={() =>
            save(
              () => onSwitchPlayers(!switched),
              () => setAsking(false),
            )
          }
        />
      ) : null}
    </>
  );
}

/** The confirm's contract, with what each reader can check it against. */
export function switchDescription({
  upload,
  names,
  far,
  labeller,
  pointCount,
}: {
  upload: LabelUploadInfo;
  names: Record<LabelSide, string>;
  far: LabelSide | null;
  labeller: boolean;
  pointCount: number;
}): string {
  const leader = labeller ? scoreLeader(upload, names) : null;
  const lead =
    labeller && !upload.playersSwitched && leader
      ? `${leader} on the entered score, so switch only if they lose on the video. `
      : far
        ? `${names[far]} moves to the near side. `
        : "";
  const score = scoreText(upload.score);
  const points =
    pointCount === 1
      ? "The 1 point changes"
      : `All ${pointCount} points change`;
  return `${lead}${points} hands: who served, who hit each shot and who won.${score ? ` The entered score stays ${score}.` : ""} This clears Undo; switching back puts the players right again.`;
}

// ── The first frame ──────────────────────────────────────────────────────────

/** The analysed window's first frame, from the session's own signed file. */
export function FirstFrame({
  video,
  at,
}: {
  video: LabelVideo | null;
  at: number;
}) {
  const ref = useRef<HTMLVideoElement | null>(null);
  // The file's own clock: a trimmed copy starts where the window does.
  const time = Math.max(0, at - (video?.startTimeSeconds ?? 0));
  // A seek is what makes every browser paint a frame at rest; the small step
  // keeps 0 from being a no-op. Asked for on mount as well as on the event:
  // the server sends the element, and its metadata can land before React does.
  const seek = useCallback(() => {
    const element = ref.current;
    if (element && element.readyState >= 1) element.currentTime = time + 0.01;
  }, [time]);
  useEffect(seek, [seek]);
  return (
    <div className="mb-2 aspect-video w-full overflow-hidden rounded-[var(--radius-element)] bg-[#1A1A1C]">
      {video?.url ? (
        <video
          ref={ref}
          data-upload-first-frame=""
          aria-label="First frame of the analysed video"
          className="size-full object-contain"
          src={video.url}
          preload="metadata"
          muted
          playsInline
          onLoadedMetadata={seek}
        />
      ) : (
        // The console's own words for it (`label-video.tsx`).
        <div className="flex size-full flex-col items-center justify-center gap-3 text-center">
          <VideoOff
            className="size-8 text-white/50"
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span className="text-[13px] text-white/70">
            No video for this job
          </span>
        </div>
      )}
    </div>
  );
}

// ── Rows and values ──────────────────────────────────────────────────────────

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div
      data-upload-field={label}
      className="grid min-h-10 grid-cols-[96px_minmax(0,1fr)] items-center"
    >
      <dt className="text-[13px]" style={INK_600}>
        {label}
      </dt>
      <dd className="min-w-0 text-[13px]">{children}</dd>
    </div>
  );
}

export function ReadValue({
  children,
  note,
}: {
  children: ReactNode;
  /** Why it cannot change here, in a few words beside the value. */
  note?: string;
}) {
  return (
    <span className="flex min-w-0 items-baseline gap-2">
      <span className="truncate" style={children ? INK_900 : INK_600}>
        {children || "Not entered"}
      </span>
      {note ? (
        <span className="shrink-0 text-[11px]" style={INK_600}>
          {note}
        </span>
      ) : null}
    </span>
  );
}

export const FORMATS = [
  { value: "1", label: "Best of 1" },
  { value: "3", label: "Best of 3" },
  { value: "5", label: "Best of 5" },
] as const;
export const SCORING = [
  { value: "ad", label: "Ad" },
  { value: "no-ad", label: "No-ad" },
] as const;
export const LETS = [
  { value: "replay", label: "Replay" },
  { value: "play-on", label: "Play on" },
] as const;
export const ENDS = [
  {
    value: "last",
    label: "At the last point",
    description: "The points are held to the entered score",
  },
  {
    value: "early",
    label: "Early",
    description: "The points stop before the match did; the score stands",
  },
] as const;
export const CAMERA = [
  { value: "fixed", label: "Fixed" },
  { value: "moved", label: "Moved or panned" },
] as const;
export const NEXT_ANALYSIS = "Used the next time the video is analysed.";

/** A menu while it can change, else its label alone. */
export function Choice({
  label,
  value,
  options,
  onChange,
  note,
  scroll,
  width = 176,
  disabled,
  placeholder = "Not entered",
}: {
  label: string;
  value: string | null;
  options: readonly MenuOption<string>[];
  onChange?: (next: string) => void;
  note?: string;
  scroll?: boolean;
  width?: number;
  disabled?: boolean;
  placeholder?: string;
}) {
  const container = useContext(UploadEditorContainer);
  // A stored value the list does not hold still shows, and stays chosen.
  const known =
    value === null || options.some((option) => option.value === value);
  const shown = known ? options : [{ value, label: value }, ...options];
  if (!onChange) {
    return (
      <ReadValue>
        {shown.find((option) => option.value === value)?.label}
      </ReadValue>
    );
  }
  return (
    <MenuSelect
      label={label}
      variant="text"
      align="start"
      width={note ? 260 : width}
      className="h-8 text-[13px]"
      value={value ?? undefined}
      placeholder={placeholder}
      options={shown}
      note={note}
      scroll={scroll}
      disabled={disabled}
      container={container}
      onChange={onChange}
    />
  );
}

/** A line of text edited where it stands; saved on Enter or on leaving it. */
export function TextValue({
  label,
  value,
  disabled,
  onSave,
}: {
  label: string;
  value: string | null;
  disabled?: boolean;
  onSave?: (next: string) => void;
}) {
  const [draft, setDraft] = useState(value ?? "");
  if (!onSave) return <ReadValue>{value}</ReadValue>;
  const commit = () => {
    if (draft.trim() !== (value ?? "").trim()) onSave(draft.trim());
  };
  return (
    <input
      aria-label={label}
      value={draft}
      disabled={disabled}
      placeholder="Not entered"
      onChange={(event) => setDraft(event.target.value)}
      onBlur={commit}
      onKeyDown={(event) => {
        if (event.key === "Enter") event.currentTarget.blur();
        if (event.key === "Escape") setDraft(value ?? "");
      }}
      className="-mx-1.5 h-8 w-[calc(100%+12px)] rounded-[5px] bg-transparent px-1.5 text-[13px] text-[var(--ink-900)] transition-colors duration-150 placeholder:text-[var(--ink-500)] hover:bg-[var(--surface-subtle)] focus-visible:bg-[var(--surface-subtle)] focus-visible:outline-none disabled:opacity-60"
    />
  );
}

/** A value that opens an editor of its own, in `MenuSelect`'s text grammar. */
function EditorValue({
  label,
  text,
  open,
  onOpenChange,
  disabled,
  trigger,
  children,
}: {
  label: string;
  text: string | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  disabled?: boolean;
  /** Opens it in place of the value itself, for a row that is one control. */
  trigger?: ReactElement;
  children: ReactNode;
}) {
  const container = useContext(UploadEditorContainer);
  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>
        {trigger ?? (
          <button
            type="button"
            aria-label={`${label}: ${text ?? "not entered"}`}
            aria-haspopup="dialog"
            disabled={disabled}
            className={cn(
              "-mx-1.5 flex h-8 w-fit max-w-[calc(100%+12px)] cursor-pointer items-center gap-1 rounded-[5px] px-1.5 text-left text-[13px] text-[var(--ink-900)] transition-colors duration-150 hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:cursor-not-allowed disabled:opacity-60",
              open && "bg-[var(--surface-subtle)]",
            )}
          >
            <span
              className={cn(
                "tabular truncate",
                !text && "text-[var(--ink-600)]",
              )}
            >
              {text ?? "Not entered"}
            </span>
            <ChevronDown
              className="size-3 shrink-0 text-[var(--ink-500)]"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </button>
        )}
      </PopoverTrigger>
      <PopoverContent
        container={container}
        align={trigger ? "end" : "start"}
        aria-label={label}
        collisionPadding={16}
        className="rounded-[var(--radius-dropdown)] border-[var(--border-card)] bg-[var(--surface-card)] p-3.5 shadow-[var(--shadow-dropdown)]"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

function EditorFooter({
  note,
  disabled,
  onCancel,
  onSave,
}: {
  note?: ReactNode;
  disabled?: boolean;
  onCancel: () => void;
  onSave: () => void;
}) {
  return (
    <div className="mt-3 flex items-center justify-between gap-6 border-t border-[var(--border-card)] pt-3">
      <span className="text-[11px]" style={INK_600}>
        {note}
      </span>
      <span className="flex items-center gap-2">
        <button
          type="button"
          className={advButton("outline", "sm")}
          onClick={onCancel}
        >
          Cancel
        </button>
        <button
          type="button"
          className={advButton("primary", "sm")}
          disabled={disabled}
          onClick={onSave}
        >
          Save
        </button>
      </span>
    </div>
  );
}

// ── A player ─────────────────────────────────────────────────────────────────

function Player({
  side,
  end,
  upload,
  names,
  disabled,
  onSave,
}: {
  side: LabelSide;
  end: string;
  upload: LabelUploadInfo;
  names: Record<LabelSide, string>;
  disabled: boolean;
  onSave?: (patch: Record<string, unknown>) => void;
}) {
  const style = side === "p1" ? upload.player1 : upload.player2;
  const set = (patch: Record<string, unknown>) =>
    onSave?.({ players: { [side]: patch } });
  return (
    <div
      data-upload-player={side}
      data-upload-end={end.toLowerCase() || undefined}
      className="grid min-h-10 grid-cols-[40px_minmax(0,1fr)_72px_112px] items-center gap-x-4 text-[13px]"
    >
      <span style={INK_600}>
        {end || (
          <>
            <span aria-hidden="true">—</span>
            <span className="sr-only">Court end not answered</span>
          </>
        )}
      </span>
      <span className="truncate text-[14px] font-medium" style={INK_900}>
        {names[side]}
      </span>
      <Choice
        label={`${names[side]}: hand`}
        value={style.hand}
        options={HAND_OPTIONS}
        placeholder="Hand"
        width={140}
        disabled={disabled}
        onChange={onSave && ((next) => set({ hand: next }))}
      />
      <Choice
        label={`${names[side]}: backhand`}
        value={style.backhand}
        options={BACKHAND_OPTIONS}
        placeholder="Backhand"
        width={160}
        disabled={disabled}
        onChange={onSave && ((next) => set({ backhand: next }))}
      />
    </div>
  );
}

// ── When it was played ───────────────────────────────────────────────────────

/** Behind a Save: the field reports a date for every digit of a typed year. */
export function PlayedEditor({
  day,
  disabled,
  onSave,
}: {
  day: string | null;
  disabled: boolean;
  onSave?: (next: string) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(day ?? "");
  const [incomplete, setIncomplete] = useState(false);
  const text = day ? formatMatchDayMedium(day) : null;
  if (!onSave) return <ReadValue>{text}</ReadValue>;
  const ready = !incomplete && draft >= "1970-01-01";
  return (
    <EditorValue
      label="Played"
      text={text}
      open={open}
      disabled={disabled}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setDraft(day ?? "");
      }}
    >
      <DateField
        label="Played"
        variant="boxed"
        value={draft}
        onChange={setDraft}
        onIncompleteChange={setIncomplete}
      />
      <EditorFooter
        note={ready ? undefined : "Enter the whole date."}
        disabled={!ready}
        onCancel={() => setOpen(false)}
        onSave={() => {
          setOpen(false);
          if (draft !== day) onSave(draft);
        }}
      />
    </EditorValue>
  );
}

// ── Score ────────────────────────────────────────────────────────────────────

type Cells = { games: [string, string]; breaker: [string, string] }[];

function cellsOf(upload: LabelUploadInfo): Cells {
  const text = (n: number | null | undefined) =>
    typeof n === "number" ? String(n) : "";
  const sets = Math.max(upload.bestOf ?? 1, upload.score?.player1.length ?? 0);
  return Array.from({ length: sets }, (_, i) => ({
    games: [text(upload.score?.player1[i]), text(upload.score?.player2[i])],
    breaker: [
      text(upload.score?.player1_tiebreaks?.[i]),
      text(upload.score?.player2_tiebreaks?.[i]),
    ],
  }));
}

/** The score the cells hold, or why it cannot be saved. */
export function scoreFromCells(cells: Cells):
  | {
      ok: true;
      score: {
        player1: number[];
        player2: number[];
        player1_tiebreaks: (number | null)[];
        player2_tiebreaks: (number | null)[];
      };
    }
  | { ok: false; error: string } {
  const last = cells.findLastIndex((set) => set.games.some((g) => g !== ""));
  if (last < 0) return { ok: false, error: "Enter at least one set." };
  const used = cells.slice(0, last + 1);
  const half = used.findIndex((set) => set.games.some((g) => g === ""));
  if (half >= 0) {
    return { ok: false, error: `Set ${half + 1} needs both players' games.` };
  }
  const breaker = (text: string) => (text === "" ? null : Number(text));
  return {
    ok: true,
    score: {
      player1: used.map((set) => Number(set.games[0])),
      player2: used.map((set) => Number(set.games[1])),
      player1_tiebreaks: used.map((set) => breaker(set.breaker[0])),
      player2_tiebreaks: used.map((set) => breaker(set.breaker[1])),
    },
  };
}

export function ScoreEditor({
  upload,
  names,
  disabled,
  trigger,
  onSave,
}: {
  upload: LabelUploadInfo;
  names: Record<LabelSide, string>;
  disabled: boolean;
  /** Opens it in place of the score itself (`EditorValue`). */
  trigger?: ReactElement;
  onSave?: (score: Record<string, unknown>) => void;
}) {
  const [open, setOpen] = useState(false);
  const [cells, setCells] = useState(() => cellsOf(upload));
  const text = scoreText(upload.score);
  if (!onSave) {
    return (
      <ReadValue note={upload.verified ? "Verified" : undefined}>
        {text}
      </ReadValue>
    );
  }
  const read = scoreFromCells(cells);
  const set = (
    index: number,
    key: "games" | "breaker",
    side: 0 | 1,
    raw: string,
  ) => {
    const value = raw.replace(/\D/g, "").slice(0, 2);
    setCells((all) =>
      all.map((cell, i) => {
        if (i !== index) return cell;
        const pair: [string, string] = [...cell[key]];
        pair[side] = value;
        return { ...cell, [key]: pair };
      }),
    );
  };
  const box = (index: number, key: "games" | "breaker", side: 0 | 1) => (
    <input
      aria-label={`${names[side === 0 ? "p1" : "p2"]}, set ${index + 1} ${key === "games" ? "games" : "tiebreak"}`}
      inputMode="numeric"
      value={cells[index][key][side]}
      onChange={(event) => set(index, key, side, event.target.value)}
      className="tabular size-10 rounded-[var(--radius-cell)] border border-[var(--border-field)] text-center text-[16px] text-[var(--ink-900)] focus-visible:border-[var(--blue)] focus-visible:outline-none"
    />
  );
  return (
    <EditorValue
      label="Score"
      text={text}
      open={open}
      disabled={disabled}
      trigger={trigger}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setCells(cellsOf(upload));
      }}
    >
      <table className="border-separate border-spacing-x-2 border-spacing-y-2">
        <thead>
          <tr className="text-[12px]" style={INK_600}>
            <th />
            {cells.map((_, i) => [
              <th key={`s${i}`} className="font-normal">
                Set {i + 1}
              </th>,
              <th key={`t${i}`} className="font-normal">
                TB
              </th>,
            ])}
          </tr>
        </thead>
        <tbody>
          {([0, 1] as const).map((side) => (
            <tr key={side}>
              <th
                scope="row"
                className="max-w-40 truncate pr-2 text-left text-[12px] font-normal"
                style={INK_900}
              >
                {names[side === 0 ? "p1" : "p2"]}
              </th>
              {cells.map((_, i) => [
                <td key={`s${i}`}>{box(i, "games", side)}</td>,
                <td key={`t${i}`}>{box(i, "breaker", side)}</td>,
              ])}
            </tr>
          ))}
        </tbody>
      </table>
      <EditorFooter
        note={
          read.ok
            ? "Changes the match’s score everywhere it shows."
            : read.error
        }
        disabled={!read.ok}
        onCancel={() => setOpen(false)}
        onSave={() => {
          if (!read.ok) return;
          setOpen(false);
          onSave(read.score);
        }}
      />
    </EditorValue>
  );
}

// ── Where the video starts ───────────────────────────────────────────────────

const CALLS = ["0", "15", "30", "40"] as const;

function Segments({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly string[];
  value: number;
  onChange: (index: number) => void;
}) {
  return (
    <span
      role="group"
      aria-label={label}
      className="inline-flex min-w-0 gap-0.5 rounded-[8px] bg-[var(--surface-subtle)] p-0.5"
    >
      {options.map((option, i) => (
        <button
          key={i}
          type="button"
          aria-pressed={i === value}
          onClick={() => onChange(i)}
          className={cn(
            "h-[26px] min-w-[30px] cursor-pointer truncate rounded-[6px] px-2 text-[12px] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none",
            i === value
              ? "bg-[var(--surface-card)] text-[var(--ink-900)] shadow-[var(--shadow-card)]"
              : "text-[var(--ink-600)] hover:text-[var(--ink-900)]",
          )}
        >
          {option}
        </button>
      ))}
    </span>
  );
}

function Counter({
  label,
  value,
  max,
  onChange,
}: {
  label: string;
  value: number;
  max: number;
  onChange: (value: number) => void;
}) {
  const button =
    "grid size-[26px] cursor-pointer place-items-center rounded-[6px] bg-[var(--surface-subtle)] text-[var(--ink-700)] focus-visible:shadow-[var(--focus-ring)] focus-visible:outline-none disabled:cursor-default disabled:opacity-40";
  return (
    <span
      role="group"
      aria-label={label}
      className="inline-flex items-center gap-2"
    >
      <button
        type="button"
        aria-label={`${label}: one fewer`}
        disabled={value <= 0}
        onClick={() => onChange(value - 1)}
        className={button}
      >
        <Minus className="size-3" strokeWidth={1.8} aria-hidden="true" />
      </button>
      <span className="tabular min-w-4 text-center text-[13px]" style={INK_900}>
        {value}
      </span>
      <button
        type="button"
        aria-label={`${label}: one more`}
        disabled={value >= max}
        onClick={() => onChange(value + 1)}
        className={button}
      >
        <Plus className="size-3" strokeWidth={1.8} aria-hidden="true" />
      </button>
    </span>
  );
}

/** The beginning of the match, saved or not: "It starts at 0–0" saves one. */
function isZeroStart(start: LabelStartScore): boolean {
  return [...start.sets, ...start.games, ...start.points].every((n) => n === 0);
}

function StartEditor({
  start,
  gameType,
  names,
  onSave,
}: {
  start: LabelStartScore | null;
  gameType: LabelGameType;
  names: Record<LabelSide, string>;
  onSave?: (start: LabelStartScore | null) => void;
}) {
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState<LabelStartScore>(
    () => start ?? zeroStartScore("p1"),
  );
  const zero = isZeroStart(draft);
  const text =
    start && !isZeroStart(start)
      ? `At ${formatStartScore(start, gameType)}`
      : "At 0–0";
  if (!onSave) return <ReadValue>{text}</ReadValue>;
  const put = (key: "sets" | "games" | "points", index: 0 | 1, value: number) =>
    setDraft((d) => {
      const pair: [number, number] = [...d[key]];
      pair[index] = value;
      return { ...d, [key]: pair };
    });
  const row = (label: string, cell: (index: 0 | 1) => ReactNode) => (
    <div className="grid min-h-[34px] grid-cols-[56px_152px_auto] items-center gap-x-4">
      <span className="text-[12px]" style={INK_600}>
        {label}
      </span>
      <span>{cell(0)}</span>
      <span>{cell(1)}</span>
    </div>
  );
  const name = (i: 0 | 1) => names[i === 0 ? "p1" : "p2"];
  const problem = startScoreError(draft, gameType);
  return (
    <EditorValue
      label="Video starts"
      text={text}
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) setDraft(start ?? zeroStartScore("p1"));
      }}
    >
      <p className="pb-1 text-[13px]" style={INK_900}>
        Score before the first point on video
      </p>
      {row("", (i) => (
        <span
          className="block max-w-[152px] truncate text-[12px] font-medium"
          style={INK_900}
        >
          {name(i)}
        </span>
      ))}
      {row("Sets", (i) => (
        <Counter
          label={`${name(i)}: sets`}
          value={draft.sets[i]}
          max={4}
          onChange={(value) => put("sets", i, value)}
        />
      ))}
      {row("Games", (i) => (
        <Counter
          label={`${name(i)}: games`}
          value={draft.games[i]}
          max={12}
          onChange={(value) => put("games", i, value)}
        />
      ))}
      {row("Points", (i) =>
        gameType === "game" ? (
          <Segments
            label={`${name(i)}: points`}
            options={CALLS}
            value={Math.min(draft.points[i], 3)}
            onChange={(value) => put("points", i, value)}
          />
        ) : (
          <Counter
            label={`${name(i)}: points`}
            value={draft.points[i]}
            max={30}
            onChange={(value) => put("points", i, value)}
          />
        ),
      )}
      <div className="grid min-h-[34px] grid-cols-[56px_auto] items-center gap-x-4">
        <span className="text-[12px]" style={INK_600}>
          Serving
        </span>
        <span className="flex min-w-0">
          <Segments
            label="Serving"
            options={[names.p1, names.p2]}
            value={draft.server === "p1" ? 0 : 1}
            onChange={(i) =>
              setDraft((d) => ({ ...d, server: i === 0 ? "p1" : "p2" }))
            }
          />
        </span>
      </div>
      <EditorFooter
        note={
          problem ??
          `Starts at ${zero ? "0–0" : formatStartScore(draft, gameType)}`
        }
        disabled={problem !== null}
        onCancel={() => setOpen(false)}
        onSave={() => {
          setOpen(false);
          onSave(zero ? null : draft);
        }}
      />
    </EditorValue>
  );
}

// ── The analysed window ──────────────────────────────────────────────────────

export function WindowEditor({
  text,
  start,
  end,
  disabled,
  onSave,
}: {
  text: string | null;
  start: number | null;
  end: number | null;
  disabled: boolean;
  onSave?: (patch: Record<string, unknown>) => void;
}) {
  const id = useId();
  const [open, setOpen] = useState(false);
  const [from, setFrom] = useState(() => formatClock(start ?? 0));
  const [to, setTo] = useState(() => (end === null ? "" : formatClock(end)));
  if (!onSave) return <ReadValue>{text}</ReadValue>;
  const a = parseClock(from);
  const b = parseClock(to);
  const problem =
    a === null || b === null
      ? "Enter the times as h:mm:ss or m:ss."
      : b <= a
        ? "The end must come after the start."
        : null;
  const box = (
    label: string,
    value: string,
    onChange: (next: string) => void,
    key: string,
  ) => (
    <label
      htmlFor={`${id}-${key}`}
      className="flex flex-col gap-1 text-[11px]"
      style={INK_600}
    >
      {label}
      <input
        id={`${id}-${key}`}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className="tabular h-[34px] w-24 rounded-[6px] border border-[var(--border-field)] px-2 text-[13px] text-[var(--ink-900)] focus-visible:border-[var(--blue)] focus-visible:outline-none"
      />
    </label>
  );
  return (
    <EditorValue
      label="Analysed"
      text={text}
      open={open}
      disabled={disabled}
      onOpenChange={(next) => {
        setOpen(next);
        if (next) {
          setFrom(formatClock(start ?? 0));
          setTo(end === null ? "" : formatClock(end));
        }
      }}
    >
      <div className="flex gap-3">
        {box("From", from, setFrom, "from")}
        {box("To", to, setTo, "to")}
      </div>
      <EditorFooter
        note={problem ?? NEXT_ANALYSIS}
        disabled={problem !== null}
        onCancel={() => setOpen(false)}
        onSave={() => {
          if (problem !== null) return;
          setOpen(false);
          // The boxes show whole seconds: an untouched one keeps its fraction.
          const changed = {
            ...(from === formatClock(start ?? 0) ? {} : { start: a }),
            ...(end !== null && to === formatClock(end) ? {} : { end: b }),
          };
          if (Object.keys(changed).length > 0) onSave(changed);
        }}
      />
    </EditorValue>
  );
}

export { StartEditor };
