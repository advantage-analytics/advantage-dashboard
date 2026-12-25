"use client";

import {
  useState,
  useTransition,
  type ComponentProps,
  type ReactNode,
} from "react";
import { ChevronDown } from "lucide-react";
import {
  CAMERA,
  Choice,
  ENDS,
  farSideOf,
  FirstFrame,
  FORMATS,
  LETS,
  NEXT_ANALYSIS,
  PlayedEditor,
  ReadValue,
  ScoreEditor,
  scoreText,
  SCORING,
  StartEditor,
  switchDescription,
  TextValue,
  typePatch,
  UploadEditorContainer,
  WindowEditor,
} from "@/components/admin/labels/label-upload-card";
import { COURT_OPTIONS } from "@/components/dashboard/matches/new-match-wizard/court-options";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { FloatMenu, FloatMenuItem } from "@/components/ui/float-menu";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import type { LabelMatch } from "@/lib/data/label-match-server";
import type { LabelUploadInfo } from "@/lib/data/label-overview-server";
import { formatMatchDayMedium, matchDay } from "@/lib/data/match-day";
import { BACKHAND_OPTIONS, HAND_OPTIONS } from "@/lib/matches/hand-options";
import { MATCH_TYPE_OPTIONS } from "@/lib/matches/match-type";
import {
  normalizeRound,
  roundKindFor,
  roundOptionsFor,
} from "@/lib/matches/round-options";
import type { LabelSessionFieldsPatch } from "@/lib/services/labels/session-fields";
import type { LabelSide } from "@/lib/services/labels/session";
import { formatClock } from "@/lib/services/labels/upload-edits";
import { actionRejected } from "@/lib/ui/action-rejected";
import { cn } from "@/lib/utils";

/**
 * "Match details" in the match dialog: one line for each kind of thing entered
 * at upload, drawn like the lines of what is left. A line with an arrow opens
 * what it holds, and a change there saves on its own.
 *
 * The editors and every rule about who may change what are the overview
 * card's (`label-upload-card.tsx`): the match record and the next analysis are
 * an admin's, a scheduled line decides its own event, date and court, and a
 * verified match keeps its score. A published match only reads.
 */

export interface MatchDetailsOperations {
  saveFields: (
    sessionId: string,
    patch: LabelSessionFieldsPatch,
  ) => Promise<object>;
  saveEdits: (
    sessionId: string,
    patch: Record<string, unknown>,
  ) => Promise<object>;
  switchPlayers: (sessionId: string, to: boolean) => Promise<object>;
  /** The match record: an admin's only. */
  saveMatch?: (
    sessionId: string,
    patch: Record<string, unknown>,
  ) => Promise<object>;
}

const NOT_ENTERED = "Not entered";

const ROW =
  "flex h-10 w-full items-center gap-3 rounded-[var(--radius-button)] px-3 text-left text-[13px]";

const LINK =
  "cursor-pointer rounded-[var(--radius-cell)] text-[13px] font-medium text-[var(--blue)] transition-colors outline-none hover:text-[var(--blue-hover)] focus-visible:shadow-[var(--focus-ring)] disabled:cursor-default disabled:opacity-60";

const labelOf = (
  options: readonly { value: string; label: string }[],
  value: string | null,
) =>
  value === null
    ? null
    : (options.find((option) => option.value === value)?.label ?? value);

/** What a line says: its name, and its value at the right edge. */
function LineText({ what, value }: { what: ReactNode; value: string }) {
  return (
    <>
      <span className="max-w-[60%] shrink-0 truncate text-[var(--ink-900)]">
        {what}
      </span>
      <span className="min-w-0 flex-1 truncate text-right text-[var(--ink-600)] tabular-nums">
        {value}
      </span>
    </>
  );
}

/** The line as the button that opens it. Radix hands it the rest. */
function LineButton({
  what,
  value,
  ...props
}: { what: ReactNode; value: string } & Omit<
  ComponentProps<"button">,
  "value"
>) {
  return (
    <button
      type="button"
      {...props}
      className={cn(
        ROW,
        "cursor-pointer transition-colors duration-100 outline-none hover:bg-[var(--surface-subtle)] focus-visible:shadow-[var(--focus-ring)] aria-expanded:bg-[var(--surface-subtle)]",
      )}
    >
      <LineText what={what} value={value} />
      <ChevronDown
        className="size-3.5 shrink-0 text-[var(--ink-400)]"
        strokeWidth={1.8}
        aria-hidden="true"
      />
    </button>
  );
}

/** A line that only reads. The empty slot keeps its value in the column. */
function ReadLine({
  what,
  value,
  slot,
}: {
  what: ReactNode;
  value: string;
  slot: boolean;
}) {
  return (
    <div className={ROW}>
      <LineText what={what} value={value} />
      {slot ? <span aria-hidden="true" className="size-3.5 shrink-0" /> : null}
    </div>
  );
}

/** A line that opens a small sheet of its values. */
function OpenLine({
  label,
  what,
  value,
  container,
  children,
}: {
  label: string;
  what: ReactNode;
  value: string;
  container: HTMLElement | null;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <LineButton what={what} value={value} />
      </PopoverTrigger>
      <PopoverContent
        aria-label={label}
        align="end"
        sideOffset={4}
        collisionPadding={16}
        container={container}
        // A typed value saves when its field is left, so leave the field
        // before the sheet goes: an unmounted input never blurs. Escape is
        // not a press outside, and still puts the old value back.
        onPointerDownOutside={() => {
          if (document.activeElement instanceof HTMLInputElement) {
            document.activeElement.blur();
          }
        }}
        className="flex w-[300px] flex-col gap-1 rounded-[var(--radius-dropdown)] border-[var(--border-card)] bg-[var(--surface-card)] p-3 shadow-[var(--shadow-dropdown)]"
      >
        {children}
      </PopoverContent>
    </Popover>
  );
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-h-8 items-center justify-between gap-3 text-[13px]">
      <span className="shrink-0 text-[var(--ink-600)]">{label}</span>
      {/* A picker's own outdent would otherwise squeeze its text. */}
      <span className="flex min-w-0 justify-end [&>button]:max-w-none [&>button]:shrink-0">
        {children}
      </span>
    </div>
  );
}

const handsText = (player: LabelUploadInfo["player1"]) =>
  [
    labelOf(HAND_OPTIONS, player.hand),
    labelOf(BACKHAND_OPTIONS, player.backhand)?.toLowerCase(),
  ]
    .filter(Boolean)
    .join(", ") || NOT_ENTERED;

export function MatchDetails({
  match,
  audience,
  operations,
  container,
  onSaved,
  onSaving,
}: {
  match: LabelMatch;
  audience: "admin" | "labeller";
  operations: MatchDetailsOperations;
  /** The dialog's own element, where the menus mount. */
  container: HTMLElement | null;
  /** Reads the match again, so every line shows what was saved. */
  onSaved: () => Promise<void>;
  /** A save began, or it and the read after it ended: Publish waits. */
  onSaving: (running: boolean) => void;
}) {
  const { sessionId, names, upload } = match;
  const [saving, startSaving] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [courtOpen, setCourtOpen] = useState(false);
  const labeller = audience === "labeller";
  // As the console: a handed-in match is reopened before it is changed.
  const open = match.status === "labelling";

  if (!upload) {
    return (
      <p className="pb-3 text-[13px] text-[var(--ink-600)]">
        The upload’s inputs could not be read.
      </p>
    );
  }

  function save(run: () => Promise<object>, after?: () => void) {
    setError(null);
    onSaving(true);
    startSaving(async () => {
      try {
        const result = await run().catch(actionRejected);
        if ("error" in result && typeof result.error === "string") {
          setError(result.error);
          return;
        }
        await onSaved();
        after?.();
      } finally {
        onSaving(false);
      }
    });
  }
  const saveFields = (patch: LabelSessionFieldsPatch) =>
    save(() => operations.saveFields(sessionId, patch));
  const saveEdits = (patch: Record<string, unknown>) =>
    save(() => operations.saveEdits(sessionId, patch));
  const { saveMatch: writeMatch } = operations;
  const saveMatch =
    open && !labeller && writeMatch
      ? (patch: Record<string, unknown>) =>
          save(() => writeMatch(sessionId, patch))
      : undefined;
  const saveNext =
    open && !labeller
      ? (patch: Record<string, unknown>) => saveEdits({ nextAnalysis: patch })
      : undefined;
  const saveLine = upload.onScheduledLine ? undefined : saveMatch;
  const saveScore = upload.verified ? undefined : saveMatch;

  const far = farSideOf(upload);
  const sides: LabelSide[] = far === "p2" ? ["p2", "p1"] : ["p1", "p2"];
  const fixed = upload.nextAnalysis.fixedCamera ?? upload.fixedCamera;
  const from = upload.nextAnalysis.start ?? upload.trim.start;
  const to = upload.nextAnalysis.end ?? upload.trim.end;
  const windowText =
    from === null && to === null
      ? null
      : `${formatClock(from ?? 0)} to ${to === null ? "end" : formatClock(to)}`;
  const kind = roundKindFor(upload.matchType);
  const round = normalizeRound(upload.round);
  const rounds = roundOptionsFor(kind);
  const lets =
    upload.playOnLets === null
      ? null
      : upload.playOnLets
        ? "play-on"
        : "replay";

  const players = sides.map((side) => {
    const player = side === "p1" ? upload.player1 : upload.player2;
    const end = far === null ? null : side === far ? "far end" : "near end";
    const line = {
      what: (
        <>
          {names[side]}
          {end ? <span className="text-[var(--ink-600)]">, {end}</span> : null}
        </>
      ),
      value: handsText(player),
    };
    const set = (patch: Record<string, unknown>) =>
      saveEdits({ players: { [side]: patch } });
    return (
      <li key={side} data-match-detail={side}>
        {open ? (
          <OpenLine label={names[side]} container={container} {...line}>
            <FirstFrame video={match.video} at={upload.trim.start ?? 0} />
            <div className="flex min-h-8 items-center justify-between gap-3 text-[13px]">
              <span className="text-[var(--ink-600)]">
                {end ? `Starts at the ${end}` : "Court end not entered"}
              </span>
              <button
                type="button"
                className={LINK}
                disabled={saving}
                onClick={() => {
                  setError(null);
                  setAsking(true);
                }}
              >
                {upload.playersSwitched ? "Switch back" : "Switch players"}
              </button>
            </div>
            <Field label="Plays">
              <Choice
                label={`${names[side]}: hand`}
                value={player.hand}
                options={HAND_OPTIONS}
                disabled={saving}
                onChange={(next) => set({ hand: next })}
              />
            </Field>
            <Field label="Backhand">
              <Choice
                label={`${names[side]}: backhand`}
                value={player.backhand}
                options={BACKHAND_OPTIONS}
                disabled={saving}
                onChange={(next) => set({ backhand: next })}
              />
            </Field>
          </OpenLine>
        ) : (
          <ReadLine slot={open} {...line} />
        )}
      </li>
    );
  });

  const score = {
    what: "Score",
    value: scoreText(upload.score) ?? NOT_ENTERED,
  };
  const rules = {
    what: "Rules",
    value: [
      upload.bestOf === null ? null : labelOf(FORMATS, String(upload.bestOf)),
      match.adScoring ? "ad" : "no-ad",
      lets === null
        ? null
        : lets === "play-on"
          ? "lets play on"
          : "lets replayed",
    ]
      .filter(Boolean)
      .join(", "),
  };
  const court = {
    what: "Court",
    value: labelOf(COURT_OPTIONS, upload.courtType) ?? NOT_ENTERED,
  };
  const event = {
    what: "Event",
    value: upload.event
      ? [upload.event, upload.round].filter(Boolean).join(", ")
      : NOT_ENTERED,
  };
  const day = matchDay(upload.playedAt);
  const played = {
    what: "Played",
    value:
      [
        day ? formatMatchDayMedium(day) : null,
        labelOf(MATCH_TYPE_OPTIONS, upload.matchType)?.toLowerCase(),
      ]
        .filter(Boolean)
        .join(", ") || NOT_ENTERED,
  };
  const video = {
    what: "Video",
    value:
      [
        windowText,
        fixed === null ? null : fixed ? "fixed camera" : "moving camera",
      ]
        .filter(Boolean)
        .join(", ") || NOT_ENTERED,
  };
  const every = Boolean(saveLine && saveScore);

  return (
    <UploadEditorContainer.Provider value={container}>
      <div className="flex flex-col gap-1">
        <div className="flex items-baseline justify-between gap-4">
          <h3 className="text-title">Match details</h3>
          <span role="status" className="text-[12px] text-[var(--ink-600)]">
            {saving ? "Saving…" : null}
          </span>
        </div>
        <p className="text-[13px] text-[var(--ink-600)]">
          {!open
            ? "Reopen the match to change these."
            : every
              ? "Click a line to change it. It saves straight away."
              : "You can change the lines with an arrow. It saves straight away."}
        </p>
      </div>
      <ul data-match-details="" className="-mx-3 flex flex-col">
        {players}
        <li data-match-detail="score">
          {saveScore ? (
            <ScoreEditor
              key={score.value}
              upload={upload}
              names={names}
              disabled={saving}
              trigger={<LineButton {...score} />}
              onSave={(next) => saveScore({ score: next })}
            />
          ) : (
            <ReadLine slot={open} {...score} />
          )}
        </li>
        <li data-match-detail="rules">
          {open ? (
            <OpenLine label="Rules" container={container} {...rules}>
              <Field label="Format">
                <Choice
                  label="Format"
                  value={upload.bestOf === null ? null : String(upload.bestOf)}
                  options={FORMATS}
                  disabled={saving}
                  onChange={
                    saveLine && saveScore
                      ? (next) =>
                          saveLine({ format: { best_of: Number(next) } })
                      : undefined
                  }
                />
              </Field>
              <Field label="Scoring">
                <Choice
                  label="Scoring"
                  value={match.adScoring ? "ad" : "no-ad"}
                  options={SCORING}
                  disabled={saving}
                  onChange={(next) => saveFields({ ad_scoring: next === "ad" })}
                />
              </Field>
              <Field label="Let serves">
                <Choice
                  label="Let serves"
                  value={lets}
                  options={LETS}
                  disabled={saving}
                  onChange={(next) =>
                    saveEdits({ playOnLets: next === "play-on" })
                  }
                />
              </Field>
            </OpenLine>
          ) : (
            <ReadLine slot={open} {...rules} />
          )}
        </li>
        <li data-match-detail="court">
          {saveLine ? (
            <FloatMenu
              open={courtOpen}
              onOpenChange={setCourtOpen}
              label="Court"
              width={200}
              container={container}
              trigger={<LineButton {...court} />}
            >
              {COURT_OPTIONS.map((option) => (
                <FloatMenuItem
                  key={option.value}
                  label={option.label}
                  chosen={option.value === upload.courtType}
                  onSelect={() => {
                    setCourtOpen(false);
                    if (option.value !== upload.courtType) {
                      saveLine({ court_type: option.value });
                    }
                  }}
                />
              ))}
            </FloatMenu>
          ) : (
            <ReadLine slot={open} {...court} />
          )}
        </li>
        {labeller ? null : (
          <>
            <li data-match-detail="event">
              {saveLine ? (
                <OpenLine label="Event" container={container} {...event}>
                  <Field label="Event">
                    <TextValue
                      key={upload.event ?? ""}
                      label="Event"
                      value={upload.event}
                      disabled={saving}
                      onSave={(next) => saveLine({ tournament_name: next })}
                    />
                  </Field>
                  <Field label="Round">
                    {kind === null ? (
                      <ReadValue note="Set the type first">
                        {upload.round}
                      </ReadValue>
                    ) : (
                      <Choice
                        label="Round"
                        value={round}
                        options={rounds}
                        scroll
                        disabled={saving}
                        onChange={(next) => saveLine({ round: next })}
                      />
                    )}
                  </Field>
                </OpenLine>
              ) : (
                <ReadLine slot={open} {...event} />
              )}
            </li>
            <li data-match-detail="played">
              {saveLine ? (
                <OpenLine label="Played" container={container} {...played}>
                  <Field label="Date">
                    <PlayedEditor
                      key={day ?? "none"}
                      day={day}
                      disabled={saving}
                      onSave={(next) => saveLine({ date: next })}
                    />
                  </Field>
                  <Field label="Type">
                    <Choice
                      label="Type"
                      value={upload.matchType}
                      options={MATCH_TYPE_OPTIONS}
                      disabled={saving}
                      onChange={(next) => saveLine(typePatch(next, upload))}
                    />
                  </Field>
                </OpenLine>
              ) : (
                <ReadLine slot={open} {...played} />
              )}
            </li>
          </>
        )}
        <li data-match-detail="video">
          {open ? (
            <OpenLine label="Video" container={container} {...video}>
              <Field label="Starts">
                <StartEditor
                  start={match.startScore}
                  gameType={match.firstGameType}
                  names={names}
                  onSave={(next) => saveFields({ start_score: next })}
                />
              </Field>
              <Field label="Ends">
                <Choice
                  label="Video ends"
                  value={match.videoEndsEarly === true ? "early" : "last"}
                  options={ENDS}
                  width={300}
                  disabled={saving}
                  onChange={(next) =>
                    saveFields({ video_ends_early: next === "early" })
                  }
                />
              </Field>
              <Field label="Camera">
                <Choice
                  label="Camera"
                  value={fixed === null ? null : fixed ? "fixed" : "moved"}
                  options={CAMERA}
                  note={NEXT_ANALYSIS}
                  disabled={saving}
                  onChange={
                    saveNext &&
                    ((next) => saveNext({ fixedCamera: next === "fixed" }))
                  }
                />
              </Field>
              <Field label="Analysed">
                <WindowEditor
                  key={windowText ?? "none"}
                  text={windowText}
                  start={from}
                  end={to}
                  disabled={saving}
                  onSave={saveNext}
                />
              </Field>
            </OpenLine>
          ) : (
            <ReadLine slot={open} {...video} />
          )}
        </li>
      </ul>
      {error && !asking ? (
        <p role="alert" className="pb-2 text-[12px] text-[var(--danger)]">
          {error}
        </p>
      ) : null}
      <ConfirmDialog
        open={asking}
        onOpenChange={setAsking}
        title={
          upload.playersSwitched
            ? "Switch the players back?"
            : "Switch players in the whole match?"
        }
        description={switchDescription({
          upload,
          names,
          far,
          labeller,
          pointCount: match.summary.live.points,
        })}
        confirmLabel={upload.playersSwitched ? "Switch back" : "Switch players"}
        pendingLabel="Switching…"
        pending={saving}
        error={error}
        onConfirm={() =>
          save(
            () => operations.switchPlayers(sessionId, !upload.playersSwitched),
            () => setAsking(false),
          )
        }
      />
    </UploadEditorContainer.Provider>
  );
}
