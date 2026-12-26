"use client";

/**
 * DetailsStepContent — the last step: score and context.
 *
 * Four things, top to bottom, in the step-1 register:
 *
 *   The schedule's OFFER — in a team workspace the file's date may match an
 *   open line for this player within two days, but a line is offered only
 *   when the opponent name or the score typed here also matches it
 *   (`rankLineOffers`: name, then score, then nearest date). Then the
 *   schedule offers, in the note-strip register: "Looks like #2 Singles ›
 *   Marcus Reid vs Jordan Alvarez", Attach and a quiet decline. Accept and six
 *   fields fill; Detach empties them again and touches nothing typed by hand.
 *
 *   The SCORE — 40px cells with the set numbers as eyebrows, the format read
 *   back at the right as a fact, no set control: a dashed column after the
 *   last set adds one, clearing a set's two cells removes it, a game digit
 *   advances focus, and tiebreak cells appear on their own.
 *
 *   The PLAYERS — who played and which way. The opponent is named here and
 *   nowhere else: an underline in the 200px column with everyone you've played
 *   offered as you type (or, in a dual, the opponent program's roster), a
 *   pencil marking the name as tappable once picked. Hand and backhand are two
 *   REQUIRED, always-editable `MenuSelect` fields per player — never behind an
 *   Add/Change toggle, never a guessed default: an unanswered one reads as
 *   "Hand"/"Backhand" in the empty-field ink, and `collectMatchCompletionRequirements`
 *   (`validation.ts`) blocks Save on it exactly like opponent, score and date.
 *
 *   The CONTEXT — a three-column grid on the underline vocabulary: Event (with
 *   your own past events offered as you type), Date (already taken from the
 *   file and labelled as such), Court, Format, Scoring, Lets, and Duration
 *   where an export measured it. Required fields carry the form's red
 *   asterisk; an unmarked label means optional.
 *
 * Design: Upload Wizard v5 — 3d · 5c · 6b · 7a · 7c · 11a · 11b · 11d.
 *
 * ── Attribution ─────────────────────────────────────────────────────────────
 * An opponent picked from a roster carries `opponentPlayerId` — the id
 * travels with the CLICK, never the text (`docs/ui-revamp-guardrails.md`).
 * The player's own name is never re-asked here: it was settled on step 1.
 */

import { useAdminWizardMode } from "./admin-mode";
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
import {
  Calendar,
  Check,
  ChevronDown,
  ChevronRight,
  MapPin,
  Pencil,
  Plus,
  XCircle,
} from "lucide-react";
import {
  Popover,
  PopoverAnchor,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { DateField } from "@/components/ui/date-field";
import { YouPill } from "@/components/ui/you-pill";
import { Checkbox } from "@/components/ui/checkbox";
import { MenuSelect } from "@/components/ui/menu-select";
import { ConfirmDialog } from "@/components/ui/confirm-dialog";
import { cn } from "@/lib/utils";
import { advField } from "@/lib/ui/adv-field";
import { normalizedPersonName } from "@/lib/data/person-name";
import { siteLabel, siteTitle, todayISO } from "@/lib/schedule/format";
import { saveOpponentPlayer } from "@/lib/schedule/actions";
import {
  findLineOffers,
  findUploadLines,
  opponentRosterForLine,
  opponentsPlayed,
  playerStyleFromMatches,
  saveMyStyle,
  yourEvents,
  type OpponentPlayed,
  type OpponentRosterRow,
  type UploadLine,
  type YourEvent,
} from "@/lib/wizard/actions";
import { AttachLinePicker } from "@/components/dashboard/matches/match-actions/attach-line-picker";
import { SCHEDULE_ENABLED } from "@/lib/schedule/availability";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { canManageTeamSchedule } from "@/lib/workspace/types";
import { rankLineOffers } from "./offer-match";
import type {
  EventPreset,
  FormData,
  LineOffer,
  OpponentTeamProgram,
  ValueSource,
  VideoProbeSummary,
} from "./types";
import { opponentTeamFromHistory, opponentTeamIsEmpty } from "./opponent-team";
import { OpponentTeamField } from "@/components/dashboard/matches/opponent-team-field";
import {
  CheckedFileRow,
  VideoFileLead,
  videoUploadFacts,
} from "./CheckedFileRow";
import { UploadNoteStrip } from "../upload-keep-open-note";
import { UPLOADING_COPY } from "../upload-progress-copy";
import {
  floatMenuCls,
  floatMenuDividerCls,
  floatMenuLabelCls,
  floatMenuRowCls,
  errorStripCls,
  focusRingCls,
  noteIconCls,
  noteStripCls,
} from "./styles";
import { formatHoursMinutes } from "@/lib/format/duration";
import { setHasData } from "./utils";
import { FORMAT_OPTIONS, Required, ScoreBlock } from "./ScoreBlock";
import { wizardSeatSchools } from "@/lib/data/match-crests";
import { FieldCaption } from "./FieldCaption";
import {
  MatchTypeCell,
  PracticeNotice,
  matchTypeForEventKind,
  showsMatchTypeField,
} from "./MatchTypeField";
import { COURT_OPTIONS } from "./court-options";
import {
  ChosenCheck,
  FloatMenu,
  FloatMenuItem,
} from "@/components/ui/float-menu";
import { AnimatedHeight } from "./AnimatedHeight";
import { NameMenu, OpponentMenuBody, OpponentReadBack } from "./OpponentMenu";
import type { RosterMenuPlayer } from "./RosterMenu";
import {
  opponentIsTeammate,
  playedWithoutTeammates,
  teammatePick,
  teammatesFirst,
  teammatesMatching,
} from "./teammates";
import { ScoreCheckNotice } from "./ScoreCheckNotice";
import {
  answeredSchool,
  knownAtSchool,
  knownOpponentNamed,
  splitKnownOpponents,
  suggestOpponents,
} from "./known-opponents";
import { ScoutingPlayers } from "./ScoutingPlayers";
import { SCOUTING_SEAT_FALLBACK } from "./court-end-question";
import {
  bareMatchTiebreak,
  firstOpenSet,
  isStoppedResult,
  offersOneSet,
  scoreGames,
  setWinner,
} from "./score-state";
import {
  firstNameOf,
  styleSaveChecked,
  styleSaveChoice,
  styleSaveOffer,
  type SavedStyle,
} from "./style-save-offer";
import {
  asBackhand,
  asHand,
  opponentStyleOnNaming,
  type OpponentStyle,
} from "./opponent-style";
import { TEXT_ACTION_CLASS, TEXT_LINK_CLASS } from "@/lib/ui/text-action";
import { actionRejected } from "@/lib/ui/action-rejected";

export interface DetailsStepContentProps {
  formData: FormData;
  onInputChange: (
    field: keyof FormData,
    value: string | number | boolean | OpponentTeamProgram | null | undefined,
  ) => void;
  /** Called only after a format reduction's score-loss choice is resolved. */
  onFormatChange: (bestOf: string) => void;
  onScoreChange: (
    player: "player" | "opponent",
    index: number,
    value: string,
  ) => void;
  onTiebreakChange: (
    player: "player" | "opponent",
    index: number,
    value: string,
  ) => void;
  isProcessingProvider: boolean;
  workspaceKind: "personal" | "team";
  /** Whose match this is — settled on step 1, read back here. */
  subject: {
    name: string;
    /** The account's own player: their style is saved on the account. */
    isSelf: boolean;
    /** False when that player is a parent's junior, never named "You". */
    uploaderIsPlayer?: boolean;
    playerId: string | null;
    userId: string | null;
    /**
     * The picked player's roster row's saved style, or null when the pick is
     * not a roster profile (a personal upload, a preset naming nobody). A row
     * with nothing saved is `{ hand: null, backhand: null }`, not null — the
     * difference is whether "use for future matches" has somewhere to write.
     */
    rosterStyle: SavedStyle | null;
    /**
     * Whether the viewer may save that style (`canSaveRosterStyle`): staff, or
     * the player on their own profile. Everyone else gets the prefill only.
     */
    canSaveStyle: boolean;
  };
  /**
   * The opponent menu's Teammates section: the program's active roster minus
   * this match's subject, and its "Teammates · {program}" label. Null in a
   * personal workspace and when nobody else is on the roster — the section is
   * not drawn then.
   */
  teammates?: {
    label: string;
    players: readonly RosterMenuPlayer[];
  } | null;
  /** The event line this flow started from, when it did. */
  preset: EventPreset | null;
  /** The schedule offer accepted with Attach, when one was. */
  attachedLine: LineOffer | null;
  onAttach: (offer: LineOffer) => void;
  onDetach: () => void;
  /** Whether the export was read — decides the "from the export" tags. */
  exportRead: boolean;
  /** Why the last Save match failed, if it did. */
  error: string | null;
  /**
   * Save met a score nobody has won, so "did it end early?" is on screen under
   * the score. The answer is `formData.result`; the flow owns when it shows.
   */
  scoreCheckVisible: boolean;
  /** "No, I'll finish the score" — the flow hides the question again. */
  onScoreCheckDismiss: () => void;
  /**
   * "No, it was a one-set match" switched the format to best of 1 and is still
   * in force — the notice is its settled line with Undo. The flow owns it.
   */
  oneSetSettled: boolean;
  /** Switch to best of 1 (the flow remembers the format to Undo back to). */
  onOneSet: () => void;
  /** Back to the remembered format, with the question open again. */
  onUndoOneSet: () => void;
  /**
   * The video Save match is about to upload, for a processing provider that
   * still holds the picked File. Null or absent draws no Video section — an
   * import has no video, and a restored draft has lost its File.
   */
  video?: DetailsVideo | null;
  /**
   * The required answers Continue was pressed without, joined by "|" (the
   * labels of `collectMatchCompletionRequirements()`), or "" before it has
   * been. A string rather than an array so this memo()'d step compares it by
   * value. Each named field draws its own red underline and note.
   */
  flaggedMissing?: string;
  /**
   * Set for a scouting match, and only then: film of two players who are both
   * somebody else's. The Players section becomes two typed rows and the grey
   * scouting note (`ScoutingPlayers`), nothing on the step says "You" or
   * offers to save a style to the uploader's profile, and no roster or
   * last-match style is looked up for a seat that is not ours. `programName`
   * is the program recording the film, named in the note. Every other match
   * leaves this null and the step is exactly as it was.
   */
  scouting?: { programName: string } | null;
  /**
   * The program a team workspace records for — seat one's school on every
   * match but a scouting one, drawn as the score grid's crest. Null in a
   * personal workspace, whose form holds no school for the player. Must be a
   * stable object: this step is `memo()`'d.
   */
  teamProgram?: { name: string; crestUrl: string | null } | null;
  /**
   * `DuplicateMatchNotice`, when this upload looks like a match already on
   * file: drawn first, with the step's other notices, so it is seen before
   * anything is typed.
   */
  duplicateNotice?: React.ReactNode;
}

/** A required field's "still missing" line, under the field, in form red. */
function MissingNote({ children }: { children: string }) {
  return (
    <span className="text-[11px] leading-[1.4] text-[var(--error)]">
      {children}
    </span>
  );
}

/** What the Video section draws: the picked file and what the probe read. */
export interface DetailsVideo {
  file: File;
  name: string;
  /** Already formatted, as the file step shows it ("3.80 GB"). */
  size: string;
  probe: VideoProbeSummary | null;
  /**
   * The trim window's length in seconds, or null when none is chosen. What
   * uploads is this cut, not the whole file.
   */
  keptSeconds: number | null;
}

type Hand = "right" | "left";
type Backhand = "one-handed" | "two-handed";

const ROUND_OPTIONS: readonly {
  value: string;
  label: string;
  short: string;
}[] = [
  { value: "Round of 128", label: "Round of 128", short: "R128" },
  { value: "Round of 64", label: "Round of 64", short: "R64" },
  { value: "Round of 32", label: "Round of 32", short: "R32" },
  { value: "Round of 16", label: "Round of 16", short: "R16" },
  { value: "Quarterfinals", label: "Quarterfinals", short: "QF" },
  { value: "Semifinals", label: "Semifinals", short: "SF" },
  { value: "Finals", label: "Finals", short: "F" },
];

// `useSyncExternalStore` needs a subscription; the clock has nothing to push,
// so this one never fires. Both are module-level so their identity is stable
// across renders. The snapshot is `todayISO` — the shared local-day helper,
// whose own comment is the standing warning against reaching for the UTC
// `toISOString()` form here. The server snapshot is `undefined` (no bound at
// all) rather than a date, because a server-rendered "today" is the server's
// day and would hydrate into a mismatch.
const subscribeToNothing = () => () => {};
const serverHasNoToday = () => undefined;

/** "Sat Sep 5" for the offer strip. */
function formatDayShort(date: string): string {
  const [y, m, d] = date.slice(0, 10).split("-").map(Number);
  if (!y || !m || !d) return date;
  return new Date(y, m - 1, d).toLocaleDateString("en-US", {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** The tournament mark from the design's assets, inline so it takes the ink colour. */
function TournamentMark({ className }: { className?: string }) {
  return (
    <svg
      width="13"
      height="13"
      viewBox="0 0 15 15"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M1.875 1.875H5V5.625H1.875M5 3.75H9.375V11.25H5M9.375 7.5H13.75M1.875 9.375H5V13.125H1.875"
        stroke="currentColor"
        strokeWidth="1"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/** A section's eyebrow, its asterisk and its one-line micro. */
function SectionHead({
  label,
  required = false,
  micro,
}: {
  label: string;
  required?: boolean;
  micro: string;
}) {
  return (
    <div className="flex flex-col gap-[5px]">
      <span className="inline-flex items-center gap-1">
        <span className="eyebrow">{label}</span>
        {required && <Required />}
      </span>
      <span className="text-micro">{micro}</span>
    </div>
  );
}

/**
 * The Players section's shell — or, for a scouting match, the section that
 * stands in its place.
 *
 * A scouting match has two typed players and none of the played match's rows
 * (no roster player, no "You", no opponent menu), so `ScoutingPlayers` is the
 * whole section and the children here are not rendered at all: nothing of
 * the played rows mounts, focuses or runs. A wrapper rather than a branch in
 * the JSX so the played match's rows stay where they are, untouched.
 */
function PlayersSection({
  scouting,
  children,
}: {
  /** The scouting section, or a falsy value for every other match. */
  scouting: React.ReactNode;
  children: React.ReactNode;
}) {
  if (scouting) return <>{scouting}</>;
  return (
    <div className="flex flex-col gap-3.5 border-t border-[var(--border-hairline)] pt-6">
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The underline cell vocabulary

/**
 * A field caption over a 13px value on a hairline — the Context grid's cell.
 *
 * `tag` is the value's provenance ("from the file"), set at the right of the
 * caption row. Most cells carry it in the value row instead; the Date cell
 * cannot, because its row is already two controls wide.
 */
function Cell({
  label,
  required = false,
  tag,
  children,
  className,
  labelClassName,
}: {
  label: string;
  required?: boolean;
  tag?: string;
  children: React.ReactNode;
  className?: string;
  /** For cells under a shared column heading, which hide their own label. */
  labelClassName?: string;
}) {
  return (
    <div className={cn("flex flex-col gap-2", className)}>
      <FieldCaption
        label={label}
        required={required}
        tag={tag}
        className={labelClassName}
      />
      {children}
    </div>
  );
}

/**
 * The wizard's hand-rolled underline cells. Their rule is `--border-field` —
 * the same grey as `advField("underline")`, `MenuSelect` and `DateField` — so
 * every underline on the step reads as one field family. (They drew the
 * lighter `--border-hairline` once, and sat visibly paler than the date and
 * the hand/backhand selects beside them.)
 */
const UNDERLINE_CLS =
  "flex min-h-[34px] w-full items-center gap-2 border-b pb-2 pt-1.5 text-left text-[13px] transition-[border-color] duration-[var(--duration-hover)]";

/**
 * A cell whose value is chosen from a short list.
 *
 * Drawn as `MenuSelect variant="underline"` — the Roster and Edit match
 * dialogs' select: a 34px trigger on the field rule, a 12px chevron, and the
 * shared `FloatMenu` with its check at the right edge. Not `MenuSelect` itself, for
 * three things it cannot carry: boolean values (Scoring, Lets), a `read`
 * override for the trigger, and the `data-field` hook the footer's
 * missing-fields pill uses to find the field.
 */
function SelectCell<T extends string | boolean>({
  label,
  required,
  placeholder,
  value,
  options,
  onChange,
  read,
  mono = false,
}: {
  label: string;
  required?: boolean;
  placeholder: string;
  value: T | undefined;
  options: readonly { value: T; label: string }[];
  onChange: (value: T) => void;
  /** Override for the read-back, e.g. "Hard · away". */
  read?: string;
  mono?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const current = options.find((o) => o.value === value);
  return (
    <Cell label={label} required={required}>
      <FloatMenu
        open={open}
        onOpenChange={setOpen}
        label={label}
        align="start"
        width="trigger"
        trigger={
          <button
            type="button"
            // The footer's missing-fields pill finds the field by this; not an
            // aria-label, which would replace the chosen value as its name.
            data-field={label}
            aria-haspopup="menu"
            aria-expanded={open}
            // The rule going 2px blue is this field's focus indicator, as it
            // is for every underline control (`focus.css`).
            data-focus-ring="none"
            className={cn(
              "flex h-[34px] w-full cursor-pointer items-center justify-between gap-2 border-b bg-transparent text-left text-[13px] transition-colors duration-[var(--duration-fast)]",
              "focus-visible:border-b-2 focus-visible:border-[var(--blue)] focus-visible:outline-none",
              open
                ? "border-b-2 border-[var(--blue)]"
                : "border-[var(--border-field)]",
            )}
          >
            <span
              className={cn(
                "min-w-0 flex-1 truncate",
                mono && "mono",
                current ? "text-[var(--ink-900)]" : "text-[var(--ink-400)]",
              )}
            >
              {read ?? current?.label ?? placeholder}
            </span>
            <ChevronDown
              className="size-3 shrink-0 text-[var(--ink-500)]"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </button>
        }
      >
        {options.map((option) => (
          <FloatMenuItem
            key={String(option.value)}
            label={option.label}
            chosen={option.value === value}
            onSelect={() => {
              setOpen(false);
              if (option.value !== value) onChange(option.value);
            }}
          />
        ))}
      </FloatMenu>
    </Cell>
  );
}

/** A read-back cell: a value nobody edits here, with where it came from. */
function ReadCell({
  label,
  required,
  value,
  placeholder,
  tag,
  mono = false,
}: {
  label: string;
  required?: boolean;
  value: string;
  placeholder?: string;
  tag?: string;
  mono?: boolean;
}) {
  return (
    <Cell label={label} required={required}>
      <div className={cn(UNDERLINE_CLS, "border-[var(--border-field)]")}>
        <span
          className={cn(
            "min-w-0 flex-1 truncate",
            mono && "mono tabular text-[12px]",
            value ? "text-[var(--ink-900)]" : "text-[var(--ink-400)]",
          )}
        >
          {value || placeholder}
        </span>
        {tag && (
          <span className="text-micro shrink-0 whitespace-nowrap">{tag}</span>
        )}
      </div>
    </Cell>
  );
}

/**
 * The date and the time, side by side under one label.
 *
 * `DateField` and a native `<input type="time">` sit directly in the cell —
 * no popover. This was a Radix `Popover` reading the pair back as one line
 * and editing both inside a panel; `DateField` carries react-aria's own
 * popover for its calendar, and nesting that inside Radix's would have put
 * two focus scopes and two dismiss layers on one control, where the second
 * Escape does the wrong thing. The time stays native: it is restyled to the
 * date field's 34px, 13px `tabular-nums` so the row reads level, but a time
 * primitive is a separate decision.
 *
 * The time's rule goes 2px blue on focus exactly as the date field's does, so
 * it takes the same `data-focus-ring="none"` — the change in the rule is its
 * focus indicator (`styles/design-system/focus.css`).
 */
function DateCell({
  date,
  time,
  tag,
  onChange,
}: {
  date: string;
  time: string;
  tag?: string;
  onChange: (date: string, time: string) => void;
}) {
  // Today is the latest pickable day — a match is uploaded after it was
  // played. The server renders this step too, and its clock (UTC, possibly a
  // different day) would disagree with the browser's — a hydration mismatch
  // on the field's invalid state. So the bound is a client-only read: the
  // server snapshot is "no bound", and React swaps in the browser's day on
  // the first client render, before anyone can type.
  const today = useSyncExternalStore(
    subscribeToNothing,
    todayISO,
    serverHasNoToday,
  );

  return (
    <Cell label="Date" required tag={tag}>
      <div className="flex items-center gap-3">
        <DateField
          label="Date"
          variant="underline"
          value={date}
          max={today}
          onChange={(next) => onChange(next, time)}
          className="min-w-0 flex-1"
        />
        <input
          type="time"
          aria-label="Time"
          value={time}
          onChange={(e) => onChange(date, e.target.value)}
          data-focus-ring="none"
          className={cn(
            "h-[34px] shrink-0 border-b border-[var(--border-field)] bg-transparent px-0 text-[13px] text-[var(--ink-900)] tabular-nums transition-colors duration-[var(--duration-fast)] outline-none",
            "focus:border-b-2 focus:border-[var(--blue)]",
          )}
        />
      </div>
    </Cell>
  );
}

/**
 * Event, typed — with your own past events offered as you go, and a last row
 * that creates the name you typed and asks what kind it is (design 6b).
 */
function EventCell({
  value,
  kind,
  events,
  onPick,
  footer,
}: {
  value: string;
  kind: FormData["eventKind"];
  events: YourEvent[];
  onPick: (name: string, kind: FormData["eventKind"]) => void;
  /** The schedule's way in, under the field — the Edit Match dialog's line. */
  footer?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [askKind, setAskKind] = useState(false);
  const [term, setTerm] = useState(value);
  const inputId = useId();

  // The field shows what it holds; typing narrows the list.
  const shown = useMemo(() => {
    const needle = term.trim().toLowerCase();
    return needle
      ? events.filter((e) => e.name.toLowerCase().includes(needle))
      : events;
  }, [events, term]);
  const exact = shown.some(
    (e) => e.name.toLowerCase() === term.trim().toLowerCase(),
  );

  const commit = (name: string, nextKind: FormData["eventKind"]) => {
    onPick(name, nextKind);
    setTerm(name);
    setOpen(false);
    setAskKind(false);
  };

  return (
    <Cell label="Event" className={cn(open && "col-span-2")}>
      <Popover
        open={open}
        onOpenChange={(next) => {
          setOpen(next);
          if (!next) {
            setAskKind(false);
            // A typed name that was never chosen still counts: it is the event.
            if (term.trim() !== value)
              onPick(term.trim(), term.trim() ? (kind ?? "other") : undefined);
          }
        }}
      >
        <PopoverAnchor asChild>
          <div
            className={cn(
              UNDERLINE_CLS,
              // The rule answers focus by itself: hairline at rest, the blue
              // 2px whenever the field holds focus. `open` alone was not
              // enough — `commit()` closes the list while the input keeps
              // focus, and in that window a ring-less field would have shown
              // no focus indicator at all.
              "focus-within:border-b-2 focus-within:border-[var(--blue)] focus-within:pb-[7px]",
              open
                ? "border-b-2 border-[var(--blue)] pb-[7px]"
                : "border-[var(--border-field)]",
            )}
          >
            <input
              id={inputId}
              value={term}
              placeholder="None — one-off"
              // The wrapper's rule thickens and recolours on focus, so the
              // neutral field ring would sit inset inside a field that has
              // already answered the question.
              data-focus-ring="none"
              autoComplete="off"
              onFocus={() => setOpen(true)}
              onChange={(e) => {
                setTerm(e.target.value);
                setAskKind(false);
                if (!open) setOpen(true);
              }}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  if (exact) {
                    const hit = shown.find(
                      (x) => x.name.toLowerCase() === term.trim().toLowerCase(),
                    )!;
                    commit(hit.name, hit.kind);
                  } else if (term.trim()) setAskKind(true);
                }
              }}
              className="min-w-0 flex-1 bg-transparent text-[13px] text-[var(--ink-900)] outline-none placeholder:text-[var(--ink-400)]"
            />
            {!open && (
              <ChevronDown
                className="size-3 shrink-0 text-[var(--ink-500)]"
                strokeWidth={1.5}
              />
            )}
          </div>
        </PopoverAnchor>
        <PopoverContent
          align="start"
          sideOffset={6}
          onOpenAutoFocus={(e) => e.preventDefault()}
          className={cn(floatMenuCls, "w-[300px]")}
        >
          {askKind ? (
            <>
              <span className={floatMenuLabelCls}>
                What kind of event is &ldquo;{term.trim()}&rdquo;?
              </span>
              <button
                type="button"
                onClick={() => commit(term.trim(), "tournament")}
                className={floatMenuRowCls}
              >
                <TournamentMark className="text-[var(--ink-500)]" />
                <span className="flex-1 text-[12px] font-medium text-[var(--ink-900)]">
                  Tournament
                </span>
                <span className="text-[11px] text-[var(--ink-600)]">
                  asks for the round
                </span>
              </button>
              <button
                type="button"
                onClick={() => commit(term.trim(), "other")}
                className={floatMenuRowCls}
              >
                <span className="w-[13px]" />
                <span className="flex-1 text-[12px] font-medium text-[var(--ink-900)]">
                  Other
                </span>
                <span className="text-[11px] text-[var(--ink-600)]">
                  a league, a ladder, a trip
                </span>
              </button>
            </>
          ) : (
            <>
              {shown.length > 0 && (
                <span className={floatMenuLabelCls}>Your events</span>
              )}
              {shown.slice(0, 6).map((event) => (
                <button
                  key={event.name}
                  type="button"
                  onClick={() => commit(event.name, event.kind)}
                  className={cn(
                    floatMenuRowCls,
                    event.name === value && "hover:bg-transparent",
                  )}
                >
                  <TournamentMark className="text-[var(--ink-500)] opacity-60" />
                  <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[var(--ink-900)]">
                    {event.name}
                  </span>
                  <span className="shrink-0 text-[11px] text-[var(--ink-600)]">
                    {event.years}
                    {event.matches > 1 ? ` · ${event.matches} matches` : ""}
                  </span>
                  <ChosenCheck chosen={event.name === value} />
                </button>
              ))}
              {term.trim() && !exact && (
                <>
                  {shown.length > 0 && <span className={floatMenuDividerCls} />}
                  <button
                    type="button"
                    onClick={() => setAskKind(true)}
                    className={floatMenuRowCls}
                  >
                    <Plus
                      className="size-[13px] shrink-0 text-[var(--ink-500)]"
                      strokeWidth={1.5}
                    />
                    <span className="min-w-0 truncate text-[12px] text-[var(--ink-700)]">
                      New event{" "}
                      <span className="font-medium text-[var(--ink-900)]">
                        &ldquo;{term.trim()}&rdquo;
                      </span>
                    </span>
                  </button>
                </>
              )}
              {shown.length === 0 && !term.trim() && (
                <span className={cn(floatMenuLabelCls, "pb-2")}>
                  Type a name — your past events will be offered here.
                </span>
              )}
            </>
          )}
        </PopoverContent>
      </Popover>
      {!open && footer}
    </Cell>
  );
}

/**
 * Under a one-off's Event field in a team workspace: where it stands and the
 * way onto the schedule, worded as the Edit Match dialog words it.
 */
function ScheduleFooter({
  canAttach,
  onAdd,
}: {
  canAttach: boolean;
  onAdd: () => void;
}) {
  return (
    <span className="flex flex-wrap items-center gap-x-2 text-[11px] text-[var(--ink-600)]">
      {canAttach ? (
        <>
          <span>One-off · Not on the schedule</span>
          <span className="text-[var(--ink-300)]">·</span>
          <button
            type="button"
            onClick={onAdd}
            className={`${TEXT_ACTION_CLASS} inline-flex items-center gap-[3px]`}
          >
            <Plus className="size-[11px]" strokeWidth={2} aria-hidden />
            Add to an event
          </button>
        </>
      ) : (
        <span>
          One-off for now. A coach who runs the schedule can add it to an event
          later.
        </span>
      )}
    </span>
  );
}

// ---------------------------------------------------------------------------
// The schedule's offer

function OfferStrip({
  offer,
  attached,
  onAttach,
  onDetach,
  onDecline,
}: {
  offer: LineOffer;
  attached: boolean;
  onAttach: () => void;
  onDetach: () => void;
  onDecline: () => void;
}) {
  return (
    <div className="flex items-center gap-2 rounded-[var(--radius-element)] bg-[var(--surface-subtle)] px-3 py-[9px]">
      {attached ? (
        <Check
          className="mr-0.5 size-[13px] shrink-0 text-[var(--ink-500)]"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      ) : (
        <span className="mr-0.5 text-[11px] whitespace-nowrap text-[var(--ink-600)]">
          Looks like
        </span>
      )}
      {offer.slot && (
        <span className="text-[11px] text-[var(--ink-600)]">{offer.slot}</span>
      )}
      <ChevronRight
        className="size-3 shrink-0 text-[var(--ink-300)]"
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <span className="min-w-0 truncate text-[12px] text-[var(--ink-900)]">
        <span className="font-medium">{offer.playerName}</span> vs{" "}
        {offer.opponentName || "—"}
      </span>
      <span
        className="mx-2 h-3.5 w-px shrink-0 bg-[var(--border-medium)]"
        aria-hidden="true"
      />
      <span className="inline-flex shrink-0 items-center gap-1.5 text-[11px] whitespace-nowrap text-[var(--ink-600)]">
        <Calendar
          className="size-[13px] text-[var(--ink-400)]"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        {formatDayShort(offer.date)}
      </span>
      <span className="ml-3 inline-flex shrink-0 items-center gap-1.5 text-[11px] whitespace-nowrap text-[var(--ink-600)]">
        <MapPin
          className="size-[13px] text-[var(--ink-400)]"
          strokeWidth={1.5}
          aria-hidden="true"
        />
        {siteTitle(offer.site)}
      </span>
      <span className="flex-1" />
      {attached ? (
        <button
          type="button"
          onClick={onDetach}
          className="shrink-0 cursor-pointer text-[11px] text-[var(--ink-600)] transition-colors duration-[var(--duration-fast)] hover:text-[var(--ink-900)]"
        >
          Detach
        </button>
      ) : (
        <span className="inline-flex shrink-0 items-center gap-3.5">
          <button
            type="button"
            onClick={onAttach}
            className={TEXT_ACTION_CLASS}
          >
            Attach
          </button>
          <button
            type="button"
            onClick={onDecline}
            className="cursor-pointer text-[11px] text-[var(--ink-600)] transition-colors duration-[var(--duration-fast)] hover:text-[var(--ink-900)]"
          >
            Not this match
          </button>
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// The players

/**
 * Hand and backhand, as two required `MenuSelect` fields — never a guessed
 * default, never an "Unknown" row. An unset value shows `placeholder` in the
 * empty-field ink; `collectMatchCompletionRequirements` (`validation.ts`) is
 * what actually blocks Save on it, this is only the control.
 */
const HAND_OPTIONS: readonly { value: Hand; label: string }[] = [
  { value: "right", label: "Right" },
  { value: "left", label: "Left" },
];
const BACKHAND_OPTIONS: readonly { value: Backhand; label: string }[] = [
  { value: "two-handed", label: "Two-handed" },
  { value: "one-handed", label: "One-handed" },
];

function provenanceFor(
  source: ValueSource | undefined,
  ctx: {
    isSelf: boolean;
    school: string | null;
    saved: boolean;
  },
): string | null {
  switch (source) {
    case "profile":
      return ctx.isSelf ? "from your profile" : "from their profile";
    case "history":
      return "from your last match";
    case "scouted":
      return "from your scouting";
    case "export":
      return "from the export";
    case "event":
      return "from the lineup";
    case "roster":
      return ctx.school ? `from ${ctx.school}'s roster` : "from their roster";
    case "teammate":
      return "Teammate · From the roster";
    case "new":
      return ctx.saved && ctx.school
        ? `New · Saved to ${ctx.school}`
        : ctx.isSelf
          ? null
          : "only you see this name";
    case "file":
      return "from the file";
    default:
      return null;
  }
}

// ---------------------------------------------------------------------------

function DetailsStepContentImpl({
  formData,
  onInputChange,
  onFormatChange,
  onScoreChange,
  onTiebreakChange,
  isProcessingProvider,
  workspaceKind,
  subject,
  teammates = null,
  preset,
  attachedLine,
  onAttach,
  onDetach,
  exportRead,
  error,
  scoreCheckVisible,
  onScoreCheckDismiss,
  oneSetSettled,
  onOneSet,
  onUndoOneSet,
  video = null,
  flaggedMissing = "",
  scouting = null,
  teamProgram = null,
  duplicateNotice = null,
}: DetailsStepContentProps) {
  const flagged = useMemo(
    () => new Set(flaggedMissing ? flaggedMissing.split("|") : []),
    [flaggedMissing],
  );
  const scoreRef = useRef<HTMLDivElement>(null);
  // A preset IS the line it came from; the name is what reads at the use
  // sites, several of which pair it with `attachedLine`.
  const line = preset;
  const lineSchool =
    attachedLine?.opponentSchool ??
    line?.opponentSchool ??
    formData.opponentSchool ??
    null;
  const lineProgramKey =
    attachedLine?.opponentProgramKey ??
    line?.opponentProgramKey ??
    formData.opponentProgramKey ??
    null;
  const lineSlot = attachedLine?.slot ?? line?.round ?? null;
  const inDual =
    (attachedLine?.eventKind ?? line?.eventKind) === "dual" &&
    Boolean(lineProgramKey);
  const fromLine = Boolean(attachedLine || line);
  // An event that declared its scoring owns it; one that left it blank does
  // not, or the required Scoring field would read "Not set" with no way to
  // answer it and Save match would never enable.
  // Preset first, as the file-parse path's `eventOwnsScoring` reads it.
  const lineOwnsScoring = (line ?? attachedLine)?.adScoring != null;
  // "It was a match tiebreak", still in force: the score check keeps it on
  // screen as a settled line with Change, like every other answer.
  const tiebreakSettled =
    Boolean(formData.matchTiebreakConfirmed) &&
    bareMatchTiebreak(scoreGames(formData));
  const [pendingFormat, setPendingFormat] = useState<string | null>(null);
  const admin = useAdminWizardMode();
  const isScouting = scouting !== null;
  // What the score rows and the "did it end early?" answers call each side.
  // A scouting seat with no name yet is its seat, never "You" or "Your
  // player" — neither side of that match is the uploader's.
  const scoreNames = isScouting
    ? {
        player: subject.name.trim() || SCOUTING_SEAT_FALLBACK[0],
        opponent: formData.opponentName.trim() || SCOUTING_SEAT_FALLBACK[1],
      }
    : { player: subject.name, opponent: formData.opponentName };
  // Each score row's school, for the crest beside its name. Read by row and
  // never used to order them: seat one stays the player row.
  const isTeammate = opponentIsTeammate(formData);
  const scoreCrests = useMemo(() => {
    const seats = wizardSeatSchools({
      scouting: isScouting,
      teamProgram,
      playerTeamProgram: formData.playerTeamProgram,
      playerTeamSchool: formData.playerTeamSchool,
      opponentTeamProgram: formData.opponentTeamProgram,
      opponentTeamSchool: formData.opponentTeamSchool,
      opponentIsTeammate: isTeammate,
    });
    return { player: seats.player1, opponent: seats.player2 };
  }, [
    isScouting,
    teamProgram,
    formData.playerTeamProgram,
    formData.playerTeamSchool,
    formData.opponentTeamProgram,
    formData.opponentTeamSchool,
    isTeammate,
  ]);
  const lookupScope = useMemo(
    () =>
      admin
        ? // A player's personal workspace reads the player's own matches.
          admin.context.owner
          ? { source: "admin" as const, userId: admin.context.workspace.id }
          : { source: "admin" as const, programId: admin.context.workspace.id }
        : undefined,
    [admin],
  );
  const { active: activeWorkspace } = useWorkspace();
  // The dashboard's schedule doors — line offers, "Add to an event" — stay
  // shut while the Schedule is a coming-soon page
  // (`lib/schedule/availability.ts`). The admin console keeps its own.
  const canAttach =
    SCHEDULE_ENABLED &&
    !admin &&
    workspaceKind === "team" &&
    activeWorkspace.kind === "team" &&
    canManageTeamSchedule(activeWorkspace);
  const [pickingLine, setPickingLine] = useState(false);
  const adScoringFact = formData.adScoring ?? null;
  const bestOfFact = Number.parseInt(formData.bestOf, 10) || 3;
  const roundFact = formData.round || null;
  const loadUploadLines = useCallback(
    (query: string) =>
      findUploadLines({
        scope: lookupScope,
        date: formData.date,
        round: roundFact,
        player: { id: subject.playerId ?? subject.userId, name: subject.name },
        bestOf: bestOfFact,
        adScoring: adScoringFact,
        query,
      }),
    [
      lookupScope,
      formData.date,
      roundFact,
      subject.playerId,
      subject.userId,
      subject.name,
      bestOfFact,
      adScoringFact,
    ],
  );

  const changeFormat = useCallback(
    (nextBestOf: string) => {
      const currentBestOf = Number.parseInt(formData.bestOf, 10);
      const nextLimit = Number.parseInt(nextBestOf, 10);
      const losesPopulatedSet =
        Number.isFinite(currentBestOf) &&
        nextLimit < currentBestOf &&
        Array.from({ length: currentBestOf - nextLimit }, (_, offset) =>
          setHasData(formData, nextLimit + offset),
        ).some(Boolean);

      if (losesPopulatedSet) {
        setPendingFormat(nextBestOf);
        return;
      }

      onFormatChange(nextBestOf);
    },
    [formData, onFormatChange],
  );

  // ---- Async: the offer, the people, the events, the styles
  //
  // Each lookup only fills a menu or a guess, so a call that rejects (a
  // dropped connection, or a deploy that retired the action under this open
  // tab) leaves the field as it is. `actionRejected` is the rejection handler
  // so that neither escapes as an unhandled rejection, and only a real server
  // failure is reported.

  const [offers, setOffers] = useState<LineOffer[]>([]);
  const [declined, setDeclined] = useState<Set<string>>(() => new Set());
  const [knownRows, setKnownRows] = useState<OpponentPlayed[]>([]);
  // Until this answers, an empty list is not "nobody": the name menu waits.
  const [knownAnswered, setKnownAnswered] = useState(false);
  const teammatePlayers = teammates?.players;
  // A teammate is listed once, under Teammates — never again as someone played
  // or scouted. On a scouting match nobody of ours is offered at all.
  const known = useMemo(
    () =>
      splitKnownOpponents(
        playedWithoutTeammates(knownRows, teammatePlayers ?? []),
      ),
    [knownRows, teammatePlayers],
  );
  // Who a name given here can mean: on a dual line, nobody at another school.
  const nameable = useMemo(
    () => (inDual ? knownAtSchool(known, lineSchool) : known),
    [known, inDual, lineSchool],
  );
  const [roster, setRoster] = useState<OpponentRosterRow[]>([]);
  const [events, setEvents] = useState<YourEvent[]>([]);

  useEffect(() => {
    let cancelled = false;
    void opponentsPlayed(lookupScope)
      .then((rows) => {
        if (!cancelled) setKnownRows(rows);
      }, actionRejected)
      .finally(() => {
        if (!cancelled) setKnownAnswered(true);
      });
    return () => {
      cancelled = true;
    };
  }, [lookupScope]);

  useEffect(() => {
    let cancelled = false;
    void yourEvents(lookupScope).then((rows) => {
      if (!cancelled) setEvents(rows);
    }, actionRejected);
    return () => {
      cancelled = true;
    };
  }, [lookupScope]);

  // The schedule only offers in a team workspace, with no line pinned, for a
  // date. Re-asked when the date or the subject changes.
  useEffect(() => {
    if (
      !SCHEDULE_ENABLED ||
      admin ||
      // Scouting film is never one of our scheduled lines.
      isScouting ||
      workspaceKind !== "team" ||
      line ||
      !formData.date
    )
      return;
    let cancelled = false;
    void findLineOffers({
      scope: lookupScope,
      date: formData.date,
      playerUserId: subject.playerId ?? subject.userId,
      playerName: subject.name,
    }).then((rows) => {
      if (!cancelled) setOffers(rows);
    }, actionRejected);
    return () => {
      cancelled = true;
    };
  }, [
    admin,
    isScouting,
    lookupScope,
    workspaceKind,
    line,
    formData.date,
    subject.playerId,
    subject.userId,
    subject.name,
  ]);

  useEffect(() => {
    if (!inDual || !lineProgramKey) return;
    let cancelled = false;
    void opponentRosterForLine({
      scope: lookupScope,
      opponentProgramKey: lineProgramKey,
      slot: lineSlot,
    }).then((rows) => {
      if (!cancelled) setRoster(rows);
    }, actionRejected);
    return () => {
      cancelled = true;
    };
  }, [inDual, lineProgramKey, lineSlot, lookupScope]);

  // A parent's junior is the account's player but not the person reading this.
  const isYou = subject.isSelf && subject.uploaderIsPlayer !== false;
  // A roster player's saved style is the record — coach-set on the roster, or
  // the player's own once they have claimed the profile. It wins over their
  // last match, including a last-match guess already on screen because the
  // roster arrived after this step did. A style the coach typed is never
  // replaced.
  const rosterHand = subject.rosterStyle?.hand ?? null;
  const rosterBackhand = subject.rosterStyle?.backhand ?? null;
  useEffect(() => {
    if (subject.isSelf || admin) return;
    if (!rosterHand && !rosterBackhand) return;
    const source = formData.playerStyleSource;
    const untouched =
      source === "history" ||
      (!formData.playerHand &&
        !formData.playerBackhand &&
        source === undefined);
    if (!untouched) return;
    onInputChange("playerHand", rosterHand ?? undefined);
    onInputChange("playerBackhand", rosterBackhand ?? undefined);
    onInputChange("playerStyleSource", "roster");
  }, [
    subject.isSelf,
    admin,
    rosterHand,
    rosterBackhand,
    formData.playerStyleSource,
    formData.playerHand,
    formData.playerBackhand,
    onInputChange,
  ]);

  // Nothing saved on the roster: their last match is the record.
  const styleAsked = useRef(false);
  useEffect(() => {
    // Nor for a scouting seat: it is nobody on this roster, and a lookup by
    // a half-typed name would fill a stranger's hand and backhand.
    if (styleAsked.current || subject.isSelf || isScouting) return;
    if (formData.playerHand || formData.playerBackhand) return;
    if (rosterHand || rosterBackhand) return;
    styleAsked.current = true;
    void playerStyleFromMatches({
      scope: lookupScope,
      playerId: subject.playerId,
      playerName: subject.name,
    }).then((style) => {
      if (!style) return;
      const hand =
        style.hand === "right" || style.hand === "left"
          ? style.hand
          : undefined;
      const backhand =
        style.backhand === "one-handed" || style.backhand === "two-handed"
          ? style.backhand
          : undefined;
      if (!hand && !backhand) return;
      onInputChange("playerHand", hand);
      onInputChange("playerBackhand", backhand);
      onInputChange("playerStyleSource", "history");
    }, actionRejected);
  }, [
    lookupScope,
    subject.isSelf,
    isScouting,
    subject.playerId,
    subject.name,
    formData.playerHand,
    formData.playerBackhand,
    rosterHand,
    rosterBackhand,
    onInputChange,
  ]);

  // The date query returns every candidate; the opponent name or the score
  // must also match before one is offered. Filtered in memory so typing never
  // re-asks the server. An attached line wins, so Detach stays reachable after
  // the opponent or score is edited.
  const rankedOffers = useMemo(
    () =>
      rankLineOffers(offers, {
        opponentName: formData.opponentName,
        playerScores: formData.playerScores,
        opponentScores: formData.opponentScores,
      }),
    [
      offers,
      formData.opponentName,
      formData.playerScores,
      formData.opponentScores,
    ],
  );
  const offer =
    attachedLine ?? rankedOffers.find((o) => !declined.has(o.entryId)) ?? null;

  // ---- Players: editing state

  const [savingProfile, setSavingProfile] = useState<
    "idle" | "saving" | "saved"
  >("idle");
  const [savedSchool, setSavedSchool] = useState<string | null>(null);
  const [nameOpen, setNameOpen] = useState(false);
  const [nameTerm, setNameTerm] = useState("");
  const [namingOpponent, setNamingOpponent] = useState(
    !formData.opponentName.trim(),
  );
  // The Opponent field takes focus when it appears — on arriving at the step
  // with no opponent named, and after "Change". `autoFocus` would also scroll
  // the pane to it, which opened the step halfway down the page with the
  // title and the first fields above the fold. Stable, so it runs on mount
  // only.
  const focusOpponentField = useCallback((el: HTMLInputElement | null) => {
    el?.focus({ preventScroll: true });
  }, []);
  const playersRef = useRef<HTMLDivElement>(null);
  const opponentMenuRef = useRef<HTMLDivElement>(null);

  const opponentHand = formData.opponentHand as Hand | undefined;
  const opponentBackhand = formData.opponentBackhand as Backhand | undefined;
  const playerHand = formData.playerHand as Hand | undefined;
  const playerBackhand = formData.playerBackhand as Backhand | undefined;

  // Their team, as the last match against this opponent recorded it — the
  // field's three keys with source "history", or cleared when the team on the
  // form was the PREVIOUS opponent's remembered one (`opponentTeamFromHistory`).
  // Never the line's `opponentProgramKey` / `opponentSchool`.
  const currentTeam = useMemo(
    () => ({
      opponentTeamProgram: formData.opponentTeamProgram,
      opponentTeamSchool: formData.opponentTeamSchool,
      opponentTeamSource: formData.opponentTeamSource,
    }),
    [
      formData.opponentTeamProgram,
      formData.opponentTeamSchool,
      formData.opponentTeamSource,
    ],
  );
  // Only where the "their team" field is on screen — a team workspace, the
  // admin console's included, but not its attachment to a recorded match,
  // which keeps that match as it is. Anywhere else a remembered team would be
  // written to the match with no field to see it in or clear it from.
  const teamFieldShown = workspaceKind === "team" && !admin?.attachment;
  const rememberTeam = useCallback(
    (seen: OpponentPlayed | undefined) => {
      if (!teamFieldShown) return;
      const team = opponentTeamFromHistory(currentTeam, seen);
      if (!team) return;
      onInputChange("opponentTeamProgram", team.opponentTeamProgram);
      onInputChange("opponentTeamSchool", team.opponentTeamSchool);
      onInputChange("opponentTeamSource", team.opponentTeamSource);
    },
    [currentTeam, onInputChange, teamFieldShown],
  );

  // What the "their team" line under the opponent's name reads back. The
  // field's own answer first. With the field empty, a match filed under a dual
  // line takes that line's program when it is saved — `line.opponentProgramKey`
  // on `preset ?? attachedLine`, the same line and the same test the save in
  // `useUploadMatchWizard` uses — so the line's school is shown as the answer,
  // read-only: nothing puts source "line" into the form, the line decides it.
  const savingLine = preset ?? attachedLine;
  const lineTeamSchool =
    savingLine?.eventKind === "dual" && savingLine.opponentProgramKey
      ? savingLine.opponentSchool?.trim() || null
      : null;
  const teamFromLine =
    opponentTeamIsEmpty(currentTeam) && lineTeamSchool !== null;

  // Hand and Backhand are open before a name exists, so answers given then
  // belong to the person about to be named (`opponent-style.ts`). A form that
  // already names someone holds that person's answers, which never carry over.
  const enteredBeforeName =
    !formData.opponentName.trim() && formData.opponentStyleSource === undefined;
  const applyOpponentStyle = useCallback(
    (remembered?: { hand?: unknown; backhand?: unknown }) => {
      const style = opponentStyleOnNaming({
        current: { hand: opponentHand, backhand: opponentBackhand },
        enteredBeforeName,
        remembered,
      });
      onInputChange("opponentHand", style.hand);
      onInputChange("opponentBackhand", style.backhand);
      onInputChange("opponentStyleSource", style.source);
      return style;
    },
    [opponentHand, opponentBackhand, enteredBeforeName, onInputChange],
  );

  // After a name is settled from the keyboard or the menu, the next blank
  // answer on that row takes the focus — a keyboard user fills the opponent
  // without reaching for the mouse. Leaving the field by clicking elsewhere
  // does not call this: the focus is already where they put it.
  const focusNextOpponentAnswer = useCallback(
    (style: Pick<OpponentStyle, "hand" | "backhand">) => {
      const target = !style.hand
        ? "Opponent hand"
        : !style.backhand
          ? "Opponent backhand"
          : null;
      if (!target) return;
      requestAnimationFrame(() => {
        playersRef.current
          ?.querySelector<HTMLElement>(`[aria-label="${target}"]`)
          ?.focus();
      });
    },
    [],
  );

  const pickPlayed = useCallback(
    (row: OpponentPlayed) => {
      onInputChange("opponentName", row.name);
      onInputChange("opponentSource", row.scouted ? "scouted" : "history");
      onInputChange("opponentPlayerId", row.playerId);
      rememberTeam(row);
      const style = applyOpponentStyle(row);
      setNamingOpponent(false);
      setNameOpen(false);
      return style;
    },
    [onInputChange, rememberTeam, applyOpponentStyle],
  );

  const pickRoster = useCallback(
    (row: OpponentRosterRow) => {
      onInputChange("opponentName", row.name);
      onInputChange("opponentSource", "roster");
      onInputChange("opponentPlayerId", row.playerId);
      // What this program last recorded against them, if anything.
      const seen = knownOpponentNamed(nameable, row.name);
      rememberTeam(seen);
      const style = applyOpponentStyle(seen);
      setNamingOpponent(false);
      setNameOpen(false);
      return style;
    },
    [onInputChange, nameable, rememberTeam, applyOpponentStyle],
  );

  // A teammate: their roster profile is the record, style included, and their
  // team is this program — the "their team" field is not asked (`teammates.ts`).
  const pickTeammate = useCallback(
    (row: RosterMenuPlayer) => {
      const fields = teammatePick(row);
      for (const [field, value] of Object.entries(fields))
        onInputChange(field as keyof FormData, value);
      setNamingOpponent(false);
      setNameOpen(false);
      return {
        hand: asHand(fields.opponentHand),
        backhand: asBackhand(fields.opponentBackhand),
      };
    },
    [onInputChange],
  );

  // Returns the style it settled on at once; the dual pool save runs behind.
  const createOpponent = useCallback(
    (name: string) => {
      onInputChange("opponentName", name);
      onInputChange("opponentSource", "new");
      onInputChange("opponentPlayerId", null);
      // A typed name that IS someone already known — the list had not loaded
      // or the row was not the one clicked — still gets their remembered team.
      rememberTeam(knownOpponentNamed(nameable, name));
      const style = applyOpponentStyle();
      setNamingOpponent(false);
      setNameOpen(false);
      setSavedSchool(null);
      // A program-scoped player, saved to their roster — best-effort: the
      // pool refuses where that program manages its own roster, and the
      // typed name stands either way.
      if (inDual && lineProgramKey && !admin) {
        void saveOpponentPlayer({
          opponentProgramKey: lineProgramKey,
          name,
        }).then((result) => {
          if (result.saved) setSavedSchool(lineSchool);
        }, actionRejected);
      }
      return style;
    },
    [
      inDual,
      lineProgramKey,
      lineSchool,
      onInputChange,
      admin,
      nameable,
      rememberTeam,
      applyOpponentStyle,
    ],
  );

  const saveProfile = async () => {
    if (admin) return;
    setSavingProfile("saving");
    const { saved } = await saveMyStyle({
      hand: playerHand,
      backhand: playerBackhand,
    }).catch((error: unknown) => {
      // The button goes back to idle, so the person can try again.
      actionRejected(error);
      return { saved: false };
    });
    setSavingProfile(saved ? "saved" : "idle");
    if (saved) onInputChange("playerStyleSource", "profile");
  };

  // ---- Names for the menus

  const needle = normalizedPersonName(nameTerm);
  const shown = suggestOpponents(known, {
    term: nameTerm,
    // A school the reader answered narrows the menu.
    school: answeredSchool(
      formData.opponentTeamProgram,
      formData.opponentTeamSchool,
      formData.opponentTeamSource,
    ),
    player:
      workspaceKind === "team"
        ? { id: subject.playerId, name: subject.name }
        : "viewer",
    // Nobody plays themselves: an old row can seat the player second.
    except: subject.name,
  });
  const teammatesShown = useMemo(
    () => teammatesMatching(teammatePlayers ?? [], needle),
    [teammatePlayers, needle],
  );
  const rosterShown = useMemo(
    () =>
      needle
        ? roster.filter((p) => normalizedPersonName(p.name).includes(needle))
        : roster,
    [roster, needle],
  );
  const exactKnown =
    nameable.played.some((p) => normalizedPersonName(p.name) === needle) ||
    nameable.scouted.some((p) => normalizedPersonName(p.name) === needle) ||
    rosterShown.some((p) => normalizedPersonName(p.name) === needle) ||
    teammatesShown.some((p) => normalizedPersonName(p.name) === needle);

  /**
   * Settles whatever is typed in the opponent field, the same way Enter
   * always has: an exact roster, teammate or played name is that person;
   * anything else is someone new. Leaving the field does this too — a typed
   * name used to sit unsaved until Enter, with Hand and Backhand locked
   * beside it. Returns the style it settled on, or null when nothing was
   * typed.
   */
  const commitTypedOpponent = useCallback((): Pick<
    OpponentStyle,
    "hand" | "backhand"
  > | null => {
    const term = nameTerm.trim();
    if (!term) return null;
    const key = normalizedPersonName(term);
    // "Change", then away without changing it: the same person, kept as is —
    // settling them again would clear the answers already given for them.
    if (key === normalizedPersonName(formData.opponentName)) {
      setNamingOpponent(false);
      setNameOpen(false);
      return { hand: opponentHand, backhand: opponentBackhand };
    }
    const hitRoster = rosterShown.find(
      (p) => normalizedPersonName(p.name) === key,
    );
    if (hitRoster) return pickRoster(hitRoster);
    const hitTeammate = teammatesShown.find(
      (p) => normalizedPersonName(p.name) === key,
    );
    if (hitTeammate) return pickTeammate(hitTeammate);
    const hitKnown = knownOpponentNamed(nameable, term);
    if (hitKnown) return pickPlayed(hitKnown);
    return createOpponent(term);
  }, [
    nameTerm,
    formData.opponentName,
    opponentHand,
    opponentBackhand,
    rosterShown,
    teammatesShown,
    nameable,
    pickRoster,
    pickTeammate,
    pickPlayed,
    createOpponent,
  ]);

  // The name is read-only here: in a team flow with no line pinned it was
  // picked on step 1, and SubjectBar's "Not <name>?" is where it changes. Say
  // so quietly rather than add a second control for the same start-over.
  const pickedOnStepOne = workspaceKind === "team" && !preset;
  // "Use for future matches" — only for a roster profile, in a team, outside
  // the admin console (which records for a program it does not coach).
  const styleOffer =
    !admin &&
    workspaceKind === "team" &&
    subject.canSaveStyle &&
    subject.rosterStyle
      ? styleSaveOffer(subject.rosterStyle, playerHand, playerBackhand)
      : null;
  const styleSaveTicked = styleSaveChecked(
    styleOffer,
    formData.saveStyleChoice,
  );
  const playerFirstName = firstNameOf(subject.name);
  const playerProvenance = provenanceFor(formData.playerStyleSource, {
    isSelf: isYou,
    school: null,
    saved: false,
  });
  const opponentProvenance =
    formData.opponentSource === "new"
      ? savedSchool
        ? `New · Saved to ${savedSchool}`
        : workspaceKind === "personal"
          ? "only you see this name"
          : "new"
      : (provenanceFor(formData.opponentSource, {
          isSelf: false,
          school: lineSchool,
          saved: false,
        }) ??
        (formData.opponentStyleSource === "history"
          ? "from your last match"
          : null));

  // ---- Context

  const contextMicro = line
    ? "From the lineup · Change any of them here"
    : isProcessingProvider
      ? workspaceKind === "team"
        ? "Type what the schedule can't fill"
        : "The day, the surface, how the match was played"
      : "What the export measured, the event it belongs to, then how the match was played";

  const dateTag =
    formData.dateSource === "file"
      ? "from the file"
      : formData.dateSource === "export"
        ? "from the export"
        : undefined;

  const courtRead = (() => {
    const current = COURT_OPTIONS.find((o) => o.value === formData.courtType);
    if (!current) return undefined;
    const site = attachedLine?.site ?? line?.site ?? null;
    return site
      ? `${current.label} · ${siteLabel(site).toLowerCase()}`
      : current.label;
  })();

  const eventRead = fromLine
    ? `${attachedLine?.eventName ?? line?.eventName ?? ""}${
        (attachedLine?.eventKind ?? line?.eventKind) === "dual" ? " dual" : ""
      }`
    : "";

  return (
    <div className="flex flex-col gap-8">
      {error && (
        <div className={errorStripCls}>
          <XCircle
            className={noteIconCls}
            strokeWidth={1.5}
            aria-hidden="true"
          />
          <span>
            <b className="font-medium">Couldn&apos;t save this match</b>
            {" — "}
            {error}
          </span>
        </div>
      )}

      {duplicateNotice}

      {offer && !line && (
        <OfferStrip
          offer={offer}
          attached={Boolean(attachedLine)}
          onAttach={() => onAttach(offer)}
          onDetach={onDetach}
          onDecline={() =>
            setDeclined((prev) => new Set(prev).add(offer.entryId))
          }
        />
      )}

      <div ref={scoreRef} className="flex flex-col">
        <ScoreBlock
          formData={formData}
          playerName={scoreNames.player}
          opponentName={scoreNames.opponent}
          fromLine={fromLine}
          crests={scoreCrests}
          onScoreChange={(row, index, value) => {
            // "It was a match tiebreak" answered set 3 as it read then; new
            // games there are a new question.
            if (index === 2 && formData.matchTiebreakConfirmed)
              onInputChange("matchTiebreakConfirmed", undefined);
            onScoreChange(row, index, value);
          }}
          onTiebreakChange={onTiebreakChange}
          onSetsChange={(count) => onInputChange("numberOfSets", count)}
        />
        {/* Always mounted, so the question arriving, collapsing to its settled
            line, and going away on "No" all move the page below smoothly. The
            gap lives inside (`pt-4`) so an empty wrapper takes no space. */}
        <AnimatedHeight>
          {(scoreCheckVisible || tiebreakSettled) && (
            <div className="pt-4">
              <ScoreCheckNotice
                answer={
                  isStoppedResult(formData.result) ? formData.result : null
                }
                retiredSide={formData.retiredSide}
                stopReason={formData.stopReason}
                // From the line, never `formData.eventKind`: a hand-picked
                // dual event has no line whose result could have clinched.
                dualLine={
                  (attachedLine?.eventKind ?? line?.eventKind) === "dual"
                }
                bareTiebreak={bareMatchTiebreak(scoreGames(formData))}
                tiebreakSettled={tiebreakSettled}
                onUndoMatchTiebreak={() =>
                  onInputChange("matchTiebreakConfirmed", undefined)
                }
                onMatchTiebreak={() => {
                  onInputChange("result", "");
                  onInputChange("retiredSide", undefined);
                  onInputChange("stopReason", undefined);
                  onInputChange("matchTiebreakConfirmed", true);
                }}
                // Only off a line: a preset or attached line's event owns the
                // format, so the score check never rewrites it.
                offerOneSet={!fromLine && offersOneSet(scoreGames(formData))}
                oneSetWinner={
                  oneSetSettled
                    ? setWinner(
                        formData.playerScores[0],
                        formData.opponentScores[0],
                      )
                    : null
                }
                onOneSet={() => {
                  // Lossless by `offersOneSet`'s guard, so the Format
                  // select's "loses a populated set" confirm doesn't apply.
                  onInputChange("result", "");
                  onInputChange("retiredSide", undefined);
                  onInputChange("stopReason", undefined);
                  onOneSet();
                }}
                onUndoOneSet={onUndoOneSet}
                playerName={scoreNames.player}
                opponentName={scoreNames.opponent}
                onAnswer={(result, stopReason) => {
                  onInputChange("matchTiebreakConfirmed", undefined);
                  onInputChange("result", result);
                  onInputChange("retiredSide", undefined);
                  onInputChange("stopReason", stopReason);
                }}
                onRetiredSide={(side) => onInputChange("retiredSide", side)}
                onChange={() => {
                  onInputChange("result", "");
                  onInputChange("retiredSide", undefined);
                  onInputChange("stopReason", undefined);
                }}
                onFinishScore={() => {
                  onInputChange("stopReason", undefined);
                  onScoreCheckDismiss();
                  // Into the set nobody has won — its first empty cell, else
                  // its first. Not simply the first empty cell on the card: an
                  // earlier 7-6's optional tiebreak box and the dashed "add a
                  // set" cell are both empty and neither is what's unfinished.
                  const open = firstOpenSet(scoreGames(formData));
                  const cells = Array.from(
                    scoreRef.current?.querySelectorAll<HTMLInputElement>(
                      `input[data-set="${open}"]`,
                    ) ?? [],
                  );
                  (
                    cells.find((cell) => cell.value === "") ?? cells[0]
                  )?.focus();
                }}
              />
            </div>
          )}
        </AnimatedHeight>
      </div>

      {/* Players */}
      <PlayersSection
        scouting={
          scouting && (
            <ScoutingPlayers
              formData={formData}
              onInputChange={onInputChange}
              programName={scouting.programName}
              asksCourtEnd={isProcessingProvider}
              flagged={flagged}
              known={known}
            />
          )
        }
      >
        <SectionHead
          label="Players"
          required
          micro="Who played, and which way — the opponent is named here and nowhere else"
        />

        {/* The workspace's own player — settled on step 1, read back here.
            Name is never editable in this step; hand and backhand always
            are, as two required fields — never behind an Add/Change toggle,
            since a missing answer has to read as missing, not as one tap
            away from looking answered. */}
        {/* One grid for both rows — name, hand, backhand — so the opponent's
            selects sit exactly under the player's. The headings are printed
            once; a narrow column stacks each row and brings its labels back.
            Anything a row says beyond its three answers lives under the name,
            never in a fourth column that would knock the grid out of line. */}
        <div
          ref={playersRef}
          className="flex flex-col gap-6 sm:grid sm:grid-cols-[260px_minmax(0,1fr)_minmax(0,1fr)] sm:gap-x-5 sm:gap-y-4"
        >
          <div aria-hidden="true" className="hidden sm:contents">
            <span />
            <FieldCaption label="Hand" required />
            <FieldCaption label="Backhand" required />
          </div>

          <div className="flex flex-col gap-3 sm:col-span-3 sm:grid sm:grid-cols-subgrid sm:items-start sm:gap-y-2">
            <span className="flex min-w-0 flex-col gap-0.5 sm:pt-1.5">
              <span className="inline-flex items-center gap-2 text-[13px] text-[var(--ink-900)]">
                <span className="truncate">{subject.name}</span>
                {!admin && isYou && <YouPill />}
              </span>
              {(pickedOnStepOne || playerProvenance) && (
                <span className="text-micro whitespace-nowrap">
                  {[pickedOnStepOne && "Picked on step 1", playerProvenance]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              )}
            </span>
            <div className="flex flex-col gap-3 sm:contents">
              <Cell
                label="Hand"
                required
                className="min-w-0"
                labelClassName="sm:hidden"
              >
                <MenuSelect
                  label="Player hand"
                  variant="underline"
                  value={playerHand}
                  placeholder="Hand"
                  invalid={flagged.has("player hand")}
                  options={HAND_OPTIONS}
                  onChange={(v) => {
                    onInputChange("playerHand", v);
                    onInputChange("playerStyleSource", undefined);
                    setSavingProfile("idle");
                  }}
                />
                {flagged.has("player hand") && (
                  <MissingNote>Pick a hand to continue</MissingNote>
                )}
              </Cell>
              <Cell
                label="Backhand"
                required
                className="min-w-0"
                labelClassName="sm:hidden"
              >
                <MenuSelect
                  label="Player backhand"
                  variant="underline"
                  value={playerBackhand}
                  placeholder="Backhand"
                  invalid={flagged.has("player backhand")}
                  options={BACKHAND_OPTIONS}
                  onChange={(v) => {
                    onInputChange("playerBackhand", v);
                    onInputChange("playerStyleSource", undefined);
                    setSavingProfile("idle");
                  }}
                />
                {flagged.has("player backhand") && (
                  <MissingNote>Pick a backhand to continue</MissingNote>
                )}
              </Cell>
            </div>
            {/* Directly under the two answers it saves, in the one quiet blue a
                text action carries — it read as a caption under the name. */}
            {!admin &&
              subject.isSelf &&
              (playerHand || playerBackhand) &&
              formData.playerStyleSource !== "profile" && (
                <button
                  type="button"
                  onClick={saveProfile}
                  disabled={savingProfile !== "idle"}
                  className={cn(
                    "cursor-pointer self-start text-[12px] whitespace-nowrap transition-colors duration-[var(--duration-hover)] disabled:cursor-default sm:col-span-2 sm:col-start-2 sm:justify-self-start",
                    savingProfile === "idle"
                      ? TEXT_LINK_CLASS
                      : "text-[var(--ink-600)]",
                  )}
                >
                  {savingProfile === "saving"
                    ? "Saving…"
                    : savingProfile === "saved"
                      ? isYou
                        ? "Saved to your profile"
                        : "Saved to their profile"
                      : isYou
                        ? "Save to your profile"
                        : "Save to their profile"}
                </button>
              )}
            {/* The roster twin of the link above, as a checkbox because it
                acts on Save rather than on the click — the same grammar as
                Add player's "Also send an invite". Ticked when the roster had
                no answer; unticked when the coach is overriding one, so a
                match-only difference stays match-only unless they say so. */}
            {styleOffer && (
              <label className="flex cursor-pointer items-start gap-2.5 sm:col-span-2 sm:col-start-2">
                <Checkbox
                  checked={styleSaveTicked}
                  onChange={(checked) =>
                    onInputChange(
                      "saveStyleChoice",
                      styleSaveChoice(styleOffer.mode, checked),
                    )
                  }
                  className="mt-px"
                />
                <span>
                  <span className="block text-[12px] text-[var(--ink-700)]">
                    {styleOffer.mode === "save"
                      ? `Use for ${playerFirstName}'s future matches`
                      : `Update ${playerFirstName}'s saved hand and backhand`}
                  </span>
                  <span className="mt-0.5 block text-[11px] leading-[1.5] text-[var(--ink-600)]">
                    {styleOffer.mode === "save"
                      ? "Saves to their roster profile when you save this match."
                      : "Leave unticked to change this match only."}
                  </span>
                </span>
              </label>
            )}
          </div>

          {/* The opponent — named here, then read back like the row above. */}
          <div className="flex flex-col gap-3 sm:col-span-3 sm:grid sm:grid-cols-subgrid sm:items-start">
            {namingOpponent ? (
              <span className="flex min-w-0 flex-col gap-1.5">
                <Popover
                  open={nameOpen && (knownAnswered || nameTerm.trim() !== "")}
                  onOpenChange={setNameOpen}
                >
                  <PopoverAnchor asChild>
                    <input
                      ref={focusOpponentField}
                      value={nameTerm}
                      placeholder="Opponent"
                      aria-label="Opponent"
                      data-name-field=""
                      // The DS underline field — the same 34px hairline as the
                      // Hand and Backhand selects beside it. Its rule going 2px
                      // blue on focus is the focus mark, so the ring would be a
                      // second one; see `advField()` and `focus.css`.
                      data-focus-ring="none"
                      autoComplete="off"
                      onFocus={() => setNameOpen(true)}
                      onChange={(e) => {
                        setNameTerm(e.target.value);
                        if (!nameOpen) setNameOpen(true);
                      }}
                      onKeyDown={(e) => {
                        if (e.key !== "Enter") return;
                        e.preventDefault();
                        const style = commitTypedOpponent();
                        if (style) focusNextOpponentAnswer(style);
                      }}
                      // Leaving the field settles what was typed — unless the
                      // focus went into the menu, where a row is being picked.
                      onBlur={(e) => {
                        if (
                          e.relatedTarget instanceof Node &&
                          opponentMenuRef.current?.contains(e.relatedTarget)
                        )
                          return;
                        commitTypedOpponent();
                      }}
                      aria-invalid={flagged.has("opponent") || undefined}
                      className={cn(
                        advField("underline"),
                        "w-full outline-none",
                        flagged.has("opponent") && "border-[var(--error)]",
                      )}
                    />
                  </PopoverAnchor>
                  <NameMenu menuRef={opponentMenuRef}>
                    <OpponentMenuBody
                      inDual={inDual}
                      lineSchool={lineSchool}
                      lineSlot={lineSlot}
                      rosterShown={rosterShown}
                      playedLabel={
                        workspaceKind === "team" && !isYou
                          ? `People ${firstNameOf(subject.name)} has played`
                          : "People you\u2019ve played"
                      }
                      shown={shown}
                      teammates={
                        teammates
                          ? { label: teammates.label, players: teammatesShown }
                          : null
                      }
                      teammatesFirst={teammatesFirst(
                        formData.matchType,
                        inDual,
                      )}
                      chosenTeammateId={
                        isTeammate ? (formData.opponentPlayerId ?? null) : null
                      }
                      nameTerm={nameTerm.trim()}
                      exactKnown={exactKnown}
                      onPickRoster={(row) =>
                        focusNextOpponentAnswer(pickRoster(row))
                      }
                      onPickPlayed={(row) =>
                        focusNextOpponentAnswer(pickPlayed(row))
                      }
                      onPickTeammate={(row) =>
                        focusNextOpponentAnswer(pickTeammate(row))
                      }
                      onCreate={(name) =>
                        focusNextOpponentAnswer(createOpponent(name))
                      }
                    />
                  </NameMenu>
                </Popover>
                {/* Under the field, where the eye already is: a typed name
                    does not wait for Enter any more, so neither does this. */}
                {flagged.has("opponent") ? (
                  <MissingNote>Name the opponent to continue</MissingNote>
                ) : (
                  <span className="text-[11px] text-[var(--ink-600)]">
                    Pick from the list, or type a new name. It saves when you
                    move on.
                  </span>
                )}
              </span>
            ) : (
              <OpponentReadBack
                name={formData.opponentName}
                provenance={opponentProvenance}
                isTeammate={isTeammate}
                onChange={() => {
                  setNameTerm(formData.opponentName);
                  setNamingOpponent(true);
                }}
                // Their team — optional, a team workspace's question only,
                // and under the name like everything else this row says
                // beyond its three answers. A teammate gets the pill instead.
                teamField={
                  teamFieldShown && (
                    <OpponentTeamField
                      className="mt-1"
                      program={
                        teamFromLine ? null : formData.opponentTeamProgram
                      }
                      school={
                        teamFromLine
                          ? lineTeamSchool
                          : formData.opponentTeamSchool
                      }
                      source={
                        teamFromLine
                          ? "line"
                          : // Known from film, so not "from your last match".
                            formData.opponentSource === "scouted"
                            ? undefined
                            : formData.opponentTeamSource
                      }
                      opponentFirstName={firstNameOf(formData.opponentName)}
                      onChange={(team) => {
                        onInputChange(
                          "opponentTeamProgram",
                          team.program ?? undefined,
                        );
                        onInputChange(
                          "opponentTeamSchool",
                          team.school ?? undefined,
                        );
                        onInputChange("opponentTeamSource", team.source);
                      }}
                    />
                  )
                }
              />
            )}
            <div className="flex flex-col gap-3 sm:contents">
              <Cell
                label="Hand"
                required
                className="min-w-0"
                labelClassName="sm:hidden"
              >
                <MenuSelect
                  label="Opponent hand"
                  variant="underline"
                  value={opponentHand}
                  placeholder="Hand"
                  invalid={flagged.has("opponent hand")}
                  options={HAND_OPTIONS}
                  onChange={(v) => {
                    // A name still in the field is theirs: settle it first,
                    // so this answer lands on the person it was given for.
                    if (namingOpponent) commitTypedOpponent();
                    onInputChange("opponentHand", v);
                    onInputChange("opponentStyleSource", undefined);
                  }}
                />
                {flagged.has("opponent hand") && (
                  <MissingNote>Pick their hand to continue</MissingNote>
                )}
              </Cell>
              <Cell
                label="Backhand"
                required
                className="min-w-0"
                labelClassName="sm:hidden"
              >
                <MenuSelect
                  label="Opponent backhand"
                  variant="underline"
                  value={opponentBackhand}
                  placeholder="Backhand"
                  invalid={flagged.has("opponent backhand")}
                  options={BACKHAND_OPTIONS}
                  onChange={(v) => {
                    if (namingOpponent) commitTypedOpponent();
                    onInputChange("opponentBackhand", v);
                    onInputChange("opponentStyleSource", undefined);
                  }}
                />
                {flagged.has("opponent backhand") && (
                  <MissingNote>Pick their backhand to continue</MissingNote>
                )}
              </Cell>
            </div>
          </div>
        </div>

        {inDual && namingOpponent && (
          <div className={noteStripCls}>
            <span>
              A player added here belongs to {lineSchool}, not to this match —
              every match against them reuses the same person, so head-to-heads
              and their scouting profile add up. Name only; class and line
              arrive with their next dual.
            </span>
          </div>
        )}
      </PlayersSection>

      {/* Context */}
      <div className="flex flex-col gap-[18px] border-t border-[var(--border-hairline)] pt-6">
        <SectionHead label="Context" micro={contextMicro} />
        <div className="grid grid-cols-3 gap-x-6 gap-y-5">
          {/* First, before Event. A doubles line owns `matchType` — the
              vendor path reads its "Doubles" — so the field steps aside.
              The admin console's upload routes store Singles or Doubles
              whatever is picked (`admin-file-submission.ts`,
              `admin-video-submission.ts`), so it is not offered there. */}
          {!admin && showsMatchTypeField(formData.matchType) && (
            <MatchTypeCell
              value={formData.matchType}
              onChange={(v) => onInputChange("matchType", v)}
            />
          )}
          {fromLine ? (
            <ReadCell
              label="Event"
              value={eventRead}
              tag={lineSlot ? `· ${lineSlot}` : undefined}
            />
          ) : pickingLine ? (
            <Cell label="Event" className="col-span-2">
              <AttachLinePicker<UploadLine>
                load={loadUploadLines}
                loadKey={JSON.stringify([
                  formData.date,
                  roundFact,
                  subject.playerId ?? subject.userId,
                  subject.name,
                  bestOfFact,
                  adScoringFact,
                ])}
                onPick={(picked) => {
                  setPickingLine(false);
                  onAttach(picked.offer);
                }}
                onClose={() => setPickingLine(false)}
                unsaved
              />
            </Cell>
          ) : (
            <EventCell
              value={formData.eventName}
              kind={formData.eventKind}
              events={events}
              footer={
                SCHEDULE_ENABLED && workspaceKind === "team" ? (
                  <ScheduleFooter
                    canAttach={canAttach}
                    onAdd={() => setPickingLine(true)}
                  />
                ) : undefined
              }
              onPick={(name, kind) => {
                onInputChange("eventName", name);
                onInputChange("eventKind", kind);
                onInputChange(
                  "matchType",
                  matchTypeForEventKind(kind, formData.matchType),
                );
                if (kind !== "tournament") onInputChange("round", "");
              }}
            />
          )}
          {!fromLine && formData.eventKind === "tournament" && (
            <SelectCell
              label="Round"
              placeholder="R32 · R16 · QF · SF · F"
              mono
              value={formData.round || undefined}
              options={ROUND_OPTIONS}
              onChange={(v) => onInputChange("round", v)}
            />
          )}
          <DateCell
            date={formData.date}
            time={formData.time}
            tag={dateTag}
            onChange={(date, time) => {
              onInputChange("date", date);
              onInputChange("time", time);
              onInputChange("dateSource", undefined);
            }}
          />
          <SelectCell
            label="Court"
            placeholder="Surface"
            value={formData.courtType || undefined}
            options={COURT_OPTIONS}
            read={courtRead}
            onChange={(v) => onInputChange("courtType", v)}
          />
          {fromLine ? (
            <ReadCell
              label="Format"
              required
              value={
                FORMAT_OPTIONS.find(
                  (option) => option.value === formData.bestOf,
                )?.label ?? "Not set"
              }
              tag="from the event"
            />
          ) : (
            <SelectCell
              label="Format"
              required
              placeholder="Choose"
              value={formData.bestOf || undefined}
              options={FORMAT_OPTIONS}
              onChange={changeFormat}
            />
          )}
          {lineOwnsScoring ? (
            <ReadCell
              label="Scoring"
              required
              value={
                formData.adScoring === undefined
                  ? "Not set"
                  : formData.adScoring
                    ? "Ad"
                    : "No-Ad"
              }
              tag="from the event"
            />
          ) : (
            <SelectCell
              label="Scoring"
              required
              placeholder="Choose"
              value={formData.adScoring}
              options={[
                { value: true, label: "Ad" },
                { value: false, label: "No-Ad" },
              ]}
              onChange={(v) => onInputChange("adScoring", v)}
            />
          )}
          {!isProcessingProvider && (
            <ReadCell
              label="Duration"
              value={
                formData.duration
                  ? formatHoursMinutes(formData.duration / 1000)
                  : ""
              }
              placeholder="Not set"
              tag={
                exportRead && formData.duration ? "from the export" : undefined
              }
              mono
            />
          )}
          <SelectCell
            label="Lets"
            required
            placeholder="Choose"
            value={formData.playOnLets}
            options={[
              { value: true, label: "Play on" },
              { value: false, label: "Replay" },
            ]}
            onChange={(v) => onInputChange("playOnLets", v)}
          />
        </div>
        {/* The player alone — and the teammate too when they are the
            opponent, since the match is on both their profiles. */}
        <PracticeNotice
          matchType={formData.matchType}
          profiles={
            isTeammate
              ? [
                  { name: subject.name, isSelf: isYou },
                  { name: formData.opponentName },
                ]
              : [{ name: subject.name, isSelf: isYou }]
          }
        />
      </div>
      {/* Video — what Save match is about to start. Only while the wizard
          holds the file: a restored draft keeps the form but not the File, and
          a section naming a video that is not there would be a false promise. */}
      {isProcessingProvider && video && (
        <div
          className="flex flex-col gap-[18px] border-t border-[var(--border-hairline)] pt-6"
          data-testid="details-video-section"
        >
          <SectionHead label="Video" micro="What uploads when you save" />
          <CheckedFileRow
            lead={
              <VideoFileLead
                file={video.file}
                durationSeconds={video.probe?.durationSeconds ?? 0}
              />
            }
            name={video.name}
            facts={
              videoUploadFacts(video.probe, video.size, video.keptSeconds) ??
              video.size
            }
          />
          <UploadNoteStrip>{UPLOADING_COPY.beforeSave}</UploadNoteStrip>
        </div>
      )}
      {/* Red: the scores entered for the dropped sets are gone once this runs,
          and the stock dialog's blue button said otherwise. */}
      <ConfirmDialog
        open={pendingFormat !== null}
        onOpenChange={(open) => {
          if (!open) setPendingFormat(null);
        }}
        title="Remove entered set scores?"
        description="This format has fewer sets, so the scores entered for the extra sets are removed."
        tone="danger"
        cancelLabel="Keep current format"
        confirmLabel="Remove set scores"
        onConfirm={() => {
          if (pendingFormat) onFormatChange(pendingFormat);
          setPendingFormat(null);
        }}
      />
    </div>
  );
}

export const DetailsStepContent = memo(DetailsStepContentImpl);
