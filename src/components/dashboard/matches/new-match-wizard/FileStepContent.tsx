"use client";

/**
 * FileStepContent — step 2: the file.
 *
 * One drop zone, three facts about what the file has to be, and — once a file
 * passes — the same 40px row anatomy step 1 uses: lead, name, mono facts ending
 * in the one word that matters ("checked" for a video, "read" for an export).
 * Both provider kinds render here; only the nouns, the glyph and the three
 * requirements change. Design: Upload Wizard v5, frames 3a · 3b · 5a · 5b.
 *
 * Nothing leaves the browser on this step. A video is probed locally for its
 * resolution, duration and frame rate; an export is read for the names and the
 * score so the details step opens filled. The upload itself starts when the
 * match is saved — the note strip says so in as many words, because "checked"
 * beside a 7 GB file otherwise reads as "sent".
 */

import { memo, useId } from "react";
import {
  FileSpreadsheet,
  Film,
  Hash,
  Info,
  Loader2,
  Swords,
  TriangleAlert,
  Users,
  VideoOff,
  X,
  XCircle,
} from "lucide-react";
import type { ProviderId, ProviderKind } from "@/lib/services/upload";
import type {
  FormData,
  ParsingState,
  UploadedFile,
  VideoProbeSummary,
} from "./types";
import {
  errorStripCls,
  noteIconCls,
  noteStripCls,
  warningStripCls,
} from "./styles";
import {
  CheckedFileRow,
  VideoFileLead,
  videoFileFacts,
} from "./CheckedFileRow";
import { NoticeText } from "./NoticeText";
import { FieldCaption } from "./FieldCaption";
import { noteSuggestion } from "./validation";
import { formatResolution, formatTimecode, getNumberOfSets } from "./utils";
import { VideoRequirements } from "./VideoRequirements";
import { controlName } from "@/lib/ui/control-name";
import { formatProbeFps } from "@/lib/services/upload/validators/splitstep-validator";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { NoticeSlot } from "@/components/ui/notice-slot";

export interface FileStepContentProps {
  kind: ProviderKind;
  selectedProvider: ProviderId | null;
  /**
   * Whose match this is, when it is not the uploader's own — "Marcus" on a
   * team upload for a roster player. Null makes the zone say "your".
   */
  subjectFirstName: string | null;
  uploadedFile: UploadedFile | null;
  /** Processing providers only: what the local probe read off the video. */
  probe: VideoProbeSummary | null;
  /** Probe warnings — the file passed, with a caution. Drawn yellow. */
  warnings: string[];
  /** Facts about the file that are not cautions. They join row 1's line. */
  notes?: string[];
  /**
   * What this tab will do to the file before it uploads: one note at most
   * (`evaluateVideoProbe`). Grey, under the file, in place of the hours note
   * and "Nothing is uploading yet" — it says when, too.
   */
  notices?: string[];
  /**
   * The step's one-line hours note (`FileHoursNote`), or null when hours are
   * not the news. It takes the grey strip's slot under the drop zone / file
   * row, in place of "Nothing is uploading yet", and gives way to `notices`
   * and to a caution — one grey strip per place.
   */
  hoursNote?: React.ReactNode;
  /** Probing a video, validating or reading an export. */
  busy: boolean;
  /** Why the file was refused. */
  error: string | null;
  parsingState: ParsingState;
  /** For the "Found in the export" row — the parser has already written here. */
  formData: FormData;
  /** From the provider strategy, so the picker and the validator agree. */
  acceptString: string;
  isOver: boolean;
  onDragOver: (e: React.DragEvent<HTMLDivElement>) => void;
  onDragLeave: () => void;
  onDrop: React.DragEventHandler<HTMLDivElement>;
  onFileChange: React.ChangeEventHandler<HTMLInputElement>;
  onRemove: () => void;
}

interface Requirement {
  icon: React.ComponentType<{ className?: string; strokeWidth?: number }>;
  lead: string;
  rest: string;
}

/**
 * What the export needs, in the note register — 13px glyph, bold lead, one
 * consequence each — rather than behind a help icon, because the person most
 * likely to get them wrong is the one who wouldn't click. The video path's
 * equivalent panel is `VideoRequirements` — it grew past a bullet list, so
 * it lives in its own file.
 */

/** The export's requirements, not the camera's. Doubles is named as not-yet. */
const EXPORT_REQUIREMENTS: readonly Requirement[] = [
  {
    icon: Swords,
    lead: "A match session",
    rest: ", not a practice or ball-machine session — those have shots but no points.",
  },
  {
    icon: Hash,
    lead: "Scored in the app",
    rest: " — final set scores at least, or the stats can't split by set.",
  },
  {
    icon: Users,
    lead: "Singles",
    rest: ", both players tagged in the app so the file knows who's who. Doubles exports aren't read yet.",
  },
];

/** What the zone calls the file, per source. */
function sourceNoun(kind: ProviderKind, provider: ProviderId | null): string {
  if (kind === "processing") return "video";
  if (provider === "swing-vision") return "SwingVision export";
  return "export";
}

/** ".mp4,.mov,video/mp4" → "MP4 · MOV". */
function extensionList(acceptString: string): string {
  return acceptString
    .split(",")
    .map((s) => s.trim())
    .filter((s) => s.startsWith("."))
    .map((s) => s.slice(1).toUpperCase())
    .join(" · ");
}

/**
 * The superscript for a set, or null when the set had no tiebreak.
 *
 * Two conditions, both required: the games say the set went to one (7-6, or
 * a 1-0 match tiebreak in place of a set), and a recorded value above zero.
 * An export carries a tiebreak column for every set, and a 0 in it — or a
 * value left behind on a 6-3 — must not become a "⁰" or a "⁴" that claims a
 * tiebreak nobody played. The loser's points are the number people write;
 * when both are recorded that is the smaller one.
 */
function tiebreakFor(
  a: number,
  b: number,
  aTiebreak: number | null | undefined,
  bTiebreak: number | null | undefined,
): number | null {
  const high = Math.max(a, b);
  const low = Math.min(a, b);
  const wentToTiebreak =
    (high >= 7 && high - low === 1) || (high === 1 && low === 0);
  if (!wentToTiebreak) return null;
  const points = [aTiebreak, bTiebreak].filter(
    (n): n is number => typeof n === "number" && n > 0,
  );
  return points.length > 0 ? Math.min(...points) : null;
}

/** One set from the winner's side, tiebreak as a superscript. */
function SetScore({
  a,
  b,
  tiebreak,
}: {
  a: number;
  b: number;
  tiebreak: number | null;
}) {
  return (
    <span>
      {a}-{b}
      {tiebreak !== null && (
        <sup className="relative -top-[0.45em] ml-px text-[0.6em] leading-[0]">
          {tiebreak}
        </sup>
      )}
    </span>
  );
}

/**
 * The match as the system already draws it — one result row on a
 * surface-subtle wash. "def." and the score say who won; no outcome glyph.
 * Only what the file actually carries: names, sets, format, length. The date
 * is not in the export, so it is not claimed here.
 */
function FoundInExport({ formData }: { formData: FormData }) {
  const player = formData.playerName.trim();
  const opponent = formData.opponentName.trim();
  const playerWon = formData.result === `${player} Wins`;
  const opponentWon = formData.result === `${opponent} Wins`;
  const decided = playerWon || opponentWon;
  const first = opponentWon ? opponent : player;
  const second = opponentWon ? player : opponent;

  const sets: { a: number; b: number; tiebreak: number | null }[] = [];
  const count = getNumberOfSets(formData.bestOf, formData.numberOfSets);
  for (let i = 0; i < count; i++) {
    const p = formData.playerScores[i];
    const o = formData.opponentScores[i];
    if (p === null || p === undefined || o === null || o === undefined)
      continue;
    const tiebreak = tiebreakFor(
      p,
      o,
      formData.playerTiebreaks[i],
      formData.opponentTiebreaks[i],
    );
    sets.push(
      opponentWon ? { a: o, b: p, tiebreak } : { a: p, b: o, tiebreak },
    );
  }

  const facts = [
    `${sets.length} ${sets.length === 1 ? "set" : "sets"}`,
    `Best of ${formData.bestOf}`,
    formData.adScoring === undefined
      ? null
      : formData.adScoring
        ? "Ad Scoring"
        : "No-Ad Scoring",
  ].filter(Boolean);
  const durationSeconds = (formData.duration ?? 0) / 1000;

  return (
    <div className="flex flex-col gap-3.5">
      <div className="flex flex-col gap-[5px]">
        <span className="eyebrow">Found in the export</span>
        <span className="text-micro">
          Details opens with these filled — fix anything wrong there
        </span>
      </div>
      <div className="flex items-center gap-4 rounded-[var(--radius-element)] bg-[var(--surface-subtle)] px-4 py-3.5">
        <span className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="truncate text-[13px] leading-[18px] text-[var(--ink-900)]">
            <span className="font-medium">{first || "Player"}</span>{" "}
            <span className="text-[var(--ink-600)]">
              {decided ? "def." : "vs."}
            </span>{" "}
            <span className="font-medium">{second || "Opponent"}</span>
          </span>
          <span className="mono tabular text-micro leading-[14px]">
            {facts.join(" · ")}
          </span>
        </span>
        {sets.length > 0 && (
          <span className="tabular inline-flex shrink-0 gap-3 text-[16px] font-light text-[var(--ink-900)]">
            {sets.map((s, i) => (
              <SetScore key={i} a={s.a} b={s.b} tiebreak={s.tiebreak} />
            ))}
          </span>
        )}
        {durationSeconds > 0 && (
          <>
            <span
              className="mx-1 h-5 w-px bg-[var(--border-medium)]"
              aria-hidden="true"
            />
            <span className="mono tabular shrink-0 text-[11px] whitespace-nowrap text-[var(--ink-600)]">
              {formatTimecode(durationSeconds)}
            </span>
          </>
        )}
      </div>
    </div>
  );
}

/** The wizard's grey note strip with its Info glyph. */
function GreyNote({ children }: { children: React.ReactNode }) {
  return (
    <div className={noteStripCls}>
      <Info
        className={`${noteIconCls} text-[var(--ink-400)]`}
        strokeWidth={1.5}
        aria-hidden="true"
      />
      {children}
    </div>
  );
}

function FileStepContentImpl({
  kind,
  selectedProvider,
  subjectFirstName,
  uploadedFile,
  probe,
  warnings,
  notes = [],
  notices = [],
  hoursNote = null,
  busy,
  error,
  parsingState,
  formData,
  acceptString,
  isOver,
  onDragOver,
  onDragLeave,
  onDrop,
  onFileChange,
  onRemove,
}: FileStepContentProps) {
  const inputId = useId();
  const isVideo = kind === "processing";
  const noun = sourceNoun(kind, selectedProvider);
  const whose = subjectFirstName ? `${subjectFirstName}'s` : "your";
  const Glyph = isVideo ? Film : FileSpreadsheet;

  const extension = uploadedFile?.name.includes(".")
    ? uploadedFile.name.split(".").pop()!.toUpperCase()
    : extensionList(acceptString);

  // The one word that matters, at the end of the facts.
  const exportStatus = parsingState.isParsing
    ? "reading"
    : parsingState.parseError
      ? "not read"
      : parsingState.parseSuccess
        ? "read"
        : "ready";

  const videoFacts = videoFileFacts(probe, uploadedFile?.size, "checked");

  // What row 1 of the requirements reports once a video has passed the check.
  // Nothing for a refused file: the wizard holds no probe for one, and the red
  // strip under the drop zone already says what was wrong.
  //
  // A note ("Recorded at 30 fps. 60 fps gives…") rides in the row too, not in a
  // strip of its own: its first sentence only restates the measured value the
  // row already shows, so what is left is one clause, and a second grey strip
  // under "Nothing is uploading yet" was two notices where one is the rule.
  const suggestion = notes.map(noteSuggestion).filter(Boolean).join(" · ");
  const videoResult =
    isVideo && Boolean(uploadedFile) && !busy && probe
      ? {
          status: warnings.length > 0 ? ("warn" as const) : ("pass" as const),
          suggestion: suggestion || undefined,
          label: [
            formatResolution(probe.width, probe.height),
            formatProbeFps(probe),
          ]
            .filter(Boolean)
            .join(" · "),
        }
      : undefined;

  const browse = () => document.getElementById(inputId)?.click();

  const input = (
    <input
      id={inputId}
      type="file"
      accept={acceptString}
      onChange={onFileChange}
      disabled={busy}
      className="hidden"
    />
  );

  const hasFile = Boolean(uploadedFile) && !busy;

  return (
    <div className="flex flex-col gap-9">
      {!hasFile ? (
        <div className="flex flex-col gap-3.5">
          {/* The column's width on the page tone with a 1px dashed hairline —
              the only dashed edge in the product besides the invited avatar,
              and it means the same thing: a place waiting for something real. */}
          <div
            role="button"
            tabIndex={0}
            {...controlName("wizard_choose_file")}
            onClick={busy ? undefined : browse}
            onKeyDown={(e) => {
              if (!busy && (e.key === "Enter" || e.key === " ")) {
                e.preventDefault();
                browse();
              }
            }}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
            aria-label={`Drop ${whose} ${noun} here, or browse`}
            className={`flex h-[280px] cursor-pointer flex-col items-center justify-center gap-3.5 rounded-[var(--radius-card)] border border-dashed transition-colors duration-[var(--duration-hover)] ease-[var(--ease-primary)] ${
              isOver
                ? "border-[var(--blue)] bg-[var(--blue-tint-08)]"
                : "border-[var(--border-medium)] bg-[var(--surface-page)] hover:border-[var(--ink-300)]"
            } ${busy ? "cursor-default" : ""}`}
          >
            {busy ? (
              <Loader2
                className="size-7 animate-spin text-[var(--ink-300)]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            ) : (
              <Glyph
                className="size-7 text-[var(--ink-300)]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            )}
            <span className="flex flex-col items-center gap-1.5">
              <span className="text-[13px] font-medium text-[var(--ink-900)]">
                {/* Each branch is its own keyed element, never bare text: a
                    page translator (Safari's, Chrome's) swaps the text nodes
                    React owns for its own, and React's removeChild on a text
                    node that is no longer here throws NotFoundError when the
                    zone flips to "checking". Removing a whole element still
                    works after a translation. */}
                {busy ? (
                  <span key="busy">
                    {isVideo ? "Checking the video…" : "Reading the export…"}
                  </span>
                ) : (
                  <span key="idle">
                    Drop {whose} {noun} here, or{" "}
                    <span className="text-[var(--blue)]">browse</span>
                  </span>
                )}
              </span>
              <span className="text-micro">
                {busy
                  ? "Nothing is uploading yet."
                  : isVideo
                    ? `One video per match · ${extensionList(acceptString)} · 1080p or better`
                    : `One export per match · ${extensionList(acceptString)} · From the app's Share → Export`}
              </span>
            </span>
            {input}
          </div>

          {/* A refused video names its own problem in its first sentence
              (the validator writes lead-first), so there is no fixed prefix
              here. An export's refusal is the parser's sentence and still
              needs one. */}
          {error && (
            <div className={errorStripCls} role="alert">
              {isVideo ? (
                <>
                  <VideoOff
                    className={noteIconCls}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <NoticeText>{error}</NoticeText>
                </>
              ) : (
                <>
                  <XCircle
                    className={noteIconCls}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                  <span>
                    <b className="font-medium">
                      This export couldn&apos;t be read
                    </b>
                    {" — "}
                    {error}
                  </span>
                </>
              )}
            </div>
          )}

          {hoursNote}
        </div>
      ) : (
        <div className="flex flex-col gap-3.5">
          <FieldCaption label={isVideo ? "Video" : "Export"} />

          {/* A checked file becomes a step-1 field: 40px lead, 14px name, mono
              facts in the subline. Replace is the quiet blue action; remove is
              a 28px icon square named by its label. */}
          <CheckedFileRow
            ruled
            lead={
              isVideo ? (
                <VideoFileLead
                  file={uploadedFile?.file}
                  durationSeconds={probe?.durationSeconds ?? 0}
                />
              ) : (
                <span className="inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-[var(--radius-button)]">
                  {selectedProvider === "swing-vision" ? (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      src="/providers/swingvision-icon.png"
                      alt=""
                      className="size-10"
                    />
                  ) : (
                    <FileSpreadsheet
                      className="size-5 text-[var(--ink-500)]"
                      strokeWidth={1.5}
                      aria-hidden="true"
                    />
                  )}
                </span>
              )
            }
            name={uploadedFile?.name}
            facts={
              isVideo
                ? (videoFacts ?? `${uploadedFile?.size} · Checked`)
                : `${extension} · ${uploadedFile?.size} · ${exportStatus}`
            }
          >
            <button
              type="button"
              onClick={browse}
              {...controlName("wizard_replace_file")}
              className={TEXT_ACTION_CLASS}
            >
              Replace
            </button>
            <ChromeTooltip label={isVideo ? "Remove video" : "Remove export"}>
              <button
                type="button"
                onClick={onRemove}
                aria-label={isVideo ? "Remove video" : "Remove export"}
                {...controlName("wizard_remove_file")}
                className="inline-flex size-7 cursor-pointer items-center justify-center rounded-[var(--radius-element)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--surface-subtle)] touch:hit-area"
              >
                <X
                  className="size-3.5 text-[var(--ink-500)]"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
            </ChromeTooltip>
            {input}
          </CheckedFileRow>

          {/* A caution takes the place of the note below rather than stacking
              on it: one strip under the file, and the yellow one is the one
              that must not be missed. */}
          {warnings.map((w) => (
            <div key={w} className={warningStripCls}>
              <TriangleAlert
                className={noteIconCls}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <NoticeText>{w}</NoticeText>
            </div>
          ))}

          {/* The step's one grey bar. What this tab will do to the file comes
              first: it asks for the tab to stay open. Hours give way to it and
              to a caution: the drop zone said them before the file was picked,
              and the footer's meter says when this video goes over. */}
          <NoticeSlot
            notes={[
              notices.length > 0 && (
                <GreyNote>
                  <NoticeText>{notices[0]}</NoticeText>
                </GreyNote>
              ),
              warnings.length === 0 && hoursNote,
              isVideo && warnings.length === 0 && (
                /* The honest thing about timing: nothing has left the machine. */
                <GreyNote>
                  <span>
                    Nothing is uploading yet. The upload starts when the match
                    is saved — trimming and details come first.
                  </span>
                </GreyNote>
              ),
            ]}
          />

          {parsingState.parseWarnings.map((w) => (
            <div key={w} className={warningStripCls}>
              <TriangleAlert
                className={noteIconCls}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span>{w}</span>
            </div>
          ))}

          {parsingState.parseError && (
            <div className={errorStripCls}>
              <XCircle
                className={noteIconCls}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span>
                <b className="font-medium">Couldn&apos;t read this export</b>
                {" — "}
                {parsingState.parseError} You can still enter the details by
                hand on the next step.
              </span>
            </div>
          )}
        </div>
      )}

      {/* The requirements stay under a checked video — the trim still has to
          honour them. Under a read export they have been met, and the block
          beneath says what was found instead. */}
      {hasFile && !isVideo && parsingState.parseSuccess ? (
        <FoundInExport formData={formData} />
      ) : isVideo ? (
        <VideoRequirements result={videoResult} />
      ) : (
        <div className="flex flex-col gap-3.5">
          <span className="eyebrow">What the export needs</span>
          <div className="flex flex-col gap-2.5">
            {EXPORT_REQUIREMENTS.map(({ icon: Icon, lead, rest }) => (
              <div key={lead} className="flex items-start gap-3">
                <Icon
                  className="mt-0.5 size-[13px] shrink-0 text-[var(--ink-400)]"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                <span className="text-[12px] leading-[1.5] text-[var(--ink-700)]">
                  <b className="font-medium text-[var(--ink-900)]">{lead}</b>
                  {rest}
                </span>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
}

export const FileStepContent = memo(FileStepContentImpl);
