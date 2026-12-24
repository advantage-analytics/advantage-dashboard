"use client";

/**
 * SourceStepContent — Step 1, "Where this match lives, and what it's made from."
 *
 * Four facts before the file, as underline fields at the 40px register:
 *
 *   Workspace · which workspace the match is filed under and billed against
 *   For       · whose match it is — the uploader in a personal workspace, a
 *               roster pick in a team one
 *   Source    · what the match is made from — video for Advantage
 *               Intelligence, an export for SwingVision
 *   Format    · singles or doubles. Only singles can be analysed or read,
 *               so Doubles is a refusal: a red strip, and Continue sleeps
 *               (`stepBusyLabel`). In the menu Doubles is a disabled
 *               "Coming soon" row; the refusal strip remains for a draft
 *               that already carries doubles.
 *
 * Each field is a 40px lead (workspace square, avatar circle, engine mark), a
 * 14px value with one text-micro subline, and a hairline rule that goes 2px
 * Signal Blue on the field being worked. The two fields with menus open the
 * EntitySelect grammar: 12px radius, 6px padding, one quiet sentence-case
 * section label, rows on an 8px radius. The chosen row is marked by a 13px
 * Signal Blue check and nothing else — surface-subtle is pointer hover for an
 * unchosen row and keyboard focus for any row, never a standing fill on the
 * pick (`ui/float-menu.tsx` is where that rule lives).
 *
 * "Upload for a teammate" is not a mode switch. It moves the workspace to the
 * team — in place, so the step underneath survives — leaves the other two
 * fields alone, and opens the roster picker. Design: Upload Wizard v5, frames
 * 1a · 1b · 2a · 2b · 2c.
 *
 * ── Attribution ─────────────────────────────────────────────────────────────
 * The For field is the who-played question, and the rule it inherited stands:
 * the id travels with the CLICK, never the text. `matches.player1_id` is half
 * the SELECT policy on `matches`, so a wrong id is not a mislabelled row — it
 * hands read access to the wrong person and silently attributes every
 * statistic to them. A roster row writes that profile's `program_players.id`;
 * the uploader's own row writes their login id, exactly what the wizard wrote
 * before this control existed. See `MatchSubject` in the hook.
 */

import { memo, useCallback, useState, useTransition } from "react";
import Link from "next/link";
import {
  Binoculars,
  ChevronDown,
  ChevronsUpDown,
  Info,
  Loader2,
  Plus,
  UserRound,
  UsersRound,
  XCircle,
} from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { YouPill } from "@/components/ui/you-pill";
import { ChosenCheck } from "@/components/ui/float-menu";
import { cn } from "@/lib/utils";
import { getInitials } from "@/lib/data/match-utils";
import { providers, type Provider } from "@/lib/providers";
import { providerKindOrNull, type ProviderId } from "@/lib/services/upload";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { setActiveWorkspaceInPlace } from "@/lib/workspace/actions";
import { actionRejected } from "@/lib/ui/action-rejected";
import {
  canUploadForProgram,
  explainVideoRefusal,
  type Workspace,
} from "@/lib/workspace/types";
import type { MatchSubject, RosterOption } from "./useUploadMatchWizard";
import { errorStripCls, noteIconCls, noteStripCls } from "./styles";
import { PendingTeamNote } from "./PendingTeamNote";
import { FieldCaption } from "./FieldCaption";
import {
  RosterMenuList,
  ScoutingMenuSection,
  rosterMeta,
  workspaceLabel,
} from "./RosterMenu";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { WorkspaceMark } from "@/components/dashboard/workspace-mark";
import type { Discipline } from "@/lib/schedule/types";
import { TEXT_ACTION_CLASS, TEXT_LINK_CLASS } from "@/lib/ui/text-action";

export interface SourceStepContentProps {
  selectedProvider: ProviderId | null;
  onProviderSelect: (providerId: string | null) => void;
  /** The who-played question, from the hook. `required` only in a team workspace. */
  whoPlayed: {
    required: boolean;
    roster: RosterOption[] | null;
    loadFailed: boolean;
    uploaderName: string | null;
    /** False on a parent's account, whose matches are a junior's. Absent reads as true. */
    uploaderIsPlayer?: boolean;
    subject: MatchSubject | null;
    /**
     * The hook's `whoPlayed.scoutingOffered` — draws the For menu's
     * "Scouting · Staff only" section. Owner, coach and staff of a team only;
     * absent reads as not offered.
     */
    scoutingOffered?: boolean;
    choose: (subject: MatchSubject) => void;
  };
  /**
   * The hook's `providerQuotaRefusal` — non-null only when a processing
   * provider is selected and this month's allowance is gone entirely. Words
   * only: the sentence is decided in `quotaRefusal()`, and this step renders
   * it without re-asking the question.
   */
  quotaRefusal?: string | null;
  /**
   * The "Add yourself as a player" offer (`useAddSelfOffer`) — non-null only
   * for an owner, coach or staff member this roster does not carry. Data, not
   * a component: this module's imports are pinned by `upload-source.spec.ts`.
   */
  addSelf?: { roleLabel: string; onOpen: () => void } | null;
  /** Singles or doubles. Singles is the default; Doubles refuses the step. */
  discipline: Discipline;
  onDisciplineSelect: (discipline: Discipline) => void;
  /**
   * The admin console's step 1 (board UploadFor): its own Workspace row —
   * any team, or any player's personal workspace — and, for a player, the
   * billing field under it. Elements built by `AdminTargetField`, not an
   * import here, for the same reason as `addSelf`. `player` is the name of
   * the personal workspace's owner, which the For field then names instead
   * of "you".
   */
  admin?: {
    workspace: React.ReactNode;
    billing: React.ReactNode;
    player: string | null;
  } | null;
}

type FieldName = "workspace" | "for" | "source" | "format";

/**
 * The Format field's words, by what the source does with a match: a video is
 * analysed, an export is read. Doubles is refused on both — the vendor tracks
 * one player each side, and the SwingVision parser reads a singles session.
 */
const FORMAT_COPY = {
  processing: {
    closed: "Doubles can't be analysed yet",
    notYet: "Not analysed yet",
    refusal:
      "We can't analyse doubles yet. With two players each side, shots get credited to the wrong player. Choose a singles match to continue. No hours have been used.",
  },
  import: {
    closed: "Doubles exports can't be read yet",
    notYet: "Not read yet",
    refusal:
      "We can't read doubles exports yet. Choose a singles session export to continue.",
  },
} as const;

/**
 * How each source is described, in the design's words rather than the provider
 * registry's. The registry's `description` is written for a card; these are
 * the field's subline, the menu row's one-line difference, and the mono file
 * types. Anything the registry adds that is not named here falls back to its
 * own name and description.
 */
const SOURCE_COPY: Partial<
  Record<
    ProviderId,
    { label: string; subline: string; menuSubline: string; types: string }
  >
> = {
  splitstep: {
    label: "Advantage Intelligence",
    subline:
      "Match video · Court tracking, shot maps, serve placement, commentary",
    menuSubline: "Match video · We compute the match · Singles",
    types: "MP4 · MOV",
  },
  "swing-vision": {
    label: "SwingVision export",
    subline: "Session export · Shot data already computed · Singles",
    menuSubline: "Session export · Stats already computed · Singles",
    types: "XLSX",
  },
};

function sourceCopy(provider: Provider) {
  return (
    SOURCE_COPY[provider.id] ?? {
      label: provider.name,
      subline: provider.description ?? "",
      menuSubline: provider.description ?? "",
      types: "",
    }
  );
}

/** The subline under a workspace, for the field and for its menu rows. */
function workspaceSubline(workspace: Workspace): string {
  return workspace.kind === "team"
    ? "Team workspace · Upload for any player on the roster"
    : "Personal workspace · Your matches, your hours";
}

/** The engine mark — the logo's swoosh, white on the ink-900 square. */
function EngineMark({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 46 31"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <path
        d="M41.7009 0H45.1302C45.1302 0 40.4398 6.71648 39.7882 13.2483C38.88 22.3614 43.368 29.0393 44.7591 30.9489C43.4591 30.9652 42.7001 30.9768 41.3859 30.9489C38.0844 25.9067 36.275 17.7237 37.1852 13.314C34.9107 16.3991 30.5157 21.589 23.0555 25.6051C13.3586 30.8251 4.11874 31.0985 0 30.9816V27.7457C5.87793 28.1363 13.7728 26.4917 18.0092 24.4885C20.1161 23.4918 26.4564 20.9122 31.8086 15.501C32.7258 14.5738 34.0935 13.1912 35.513 11.0836C37.2732 8.18409 38.1692 6.497 39.7801 3.54241C40.6156 2.00904 41.2262 0.777321 41.6989 0.000966817L41.7009 0Z"
        fill="currentColor"
      />
    </svg>
  );
}

/** A source's mark at either of the two sizes the step draws it. */
function SourceMark({ provider, size }: { provider: Provider; size: 40 | 26 }) {
  const box = size === 40 ? "size-10" : "size-[26px]";
  if (providerKindOrNull(provider.id) === "processing") {
    // The engine signature is reserved for what Advantage Intelligence
    // computes — an export it does not, so only this branch gets the square.
    return (
      <span
        aria-label={provider.name}
        className={cn(
          box,
          "inline-flex shrink-0 items-center justify-center rounded-[var(--radius-button)] bg-[var(--ink-900)] text-white",
        )}
      >
        <EngineMark
          className={size === 40 ? "h-[15px] w-[22px]" : "h-[10px] w-[15px]"}
        />
      </span>
    );
  }
  return (
    <span
      aria-label={provider.name}
      className={cn(
        box,
        "inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[var(--radius-button)]",
      )}
    >
      {/* The provider's colours live inside this square and nowhere else. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img
        src={
          provider.id === "swing-vision"
            ? "/providers/swingvision-icon.png"
            : provider.logo
        }
        alt=""
        width={size}
        height={size}
        className="size-full object-contain"
      />
    </span>
  );
}

/**
 * The Format field's lead: an entity square, not a circle — singles or doubles
 * is a kind of match, not a person (`chrome.md`: entities are squares, people
 * are circles). Neutral for Doubles too; the refusal strip is the one red.
 */
function DisciplineMark({
  discipline,
  size,
}: {
  discipline: Discipline;
  size: 40 | 26;
}) {
  const Glyph = discipline === "doubles" ? UsersRound : UserRound;
  return (
    <span
      aria-hidden="true"
      className={cn(
        size === 40 ? "size-10" : "size-[26px]",
        "inline-flex shrink-0 items-center justify-center rounded-[var(--radius-button)] bg-[var(--surface-muted)] text-[var(--ink-700)]",
      )}
    >
      <Glyph
        className={size === 40 ? "size-4" : "size-[13px]"}
        strokeWidth={1.5}
      />
    </span>
  );
}

/**
 * One underline field: its `FieldCaption`, then the 40px row on a hairline that turns 2px
 * Signal Blue while the field is the one being worked. The rule is an inset
 * shadow rather than a border so the 1px→2px change moves nothing.
 */
function SourceField({
  label,
  tag,
  active,
  children,
  below,
}: {
  label: string;
  /** The caption's quiet right-hand note — the console's "Any account · Admin". */
  tag?: string;
  active: boolean;
  children: React.ReactNode;
  /** A note strip under the row — the SwingVision trade, a refusal. */
  below?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-[14px]">
      <FieldCaption label={label} tag={tag} />
      <div
        className={cn(
          "flex items-center gap-4 pb-4 transition-shadow duration-[var(--duration-hover)] ease-[var(--ease-primary)]",
          active
            ? "shadow-[inset_0_-2px_0_var(--blue)]"
            : "shadow-[inset_0_-1px_0_var(--border-hairline)]",
        )}
      >
        {children}
      </div>
      {below}
    </div>
  );
}

/** The value + subline column every row carries. */
function FieldText({
  value,
  subline,
  muted = false,
}: {
  value: React.ReactNode;
  subline: string;
  muted?: boolean;
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span
        className={cn(
          "inline-flex items-center gap-2 text-[14px] leading-5",
          muted ? "text-[var(--ink-600)]" : "text-[var(--ink-900)]",
        )}
      >
        {value}
      </span>
      <span className="text-micro truncate leading-4">{subline}</span>
    </span>
  );
}

/** The row itself as a control — the whole underline is the trigger. */
const ROW_TRIGGER_CLS =
  "flex w-full min-w-0 flex-1 cursor-pointer items-center gap-4 text-left focus-visible:outline-none focus-visible:[&>span:first-child]:shadow-[var(--focus-ring)]";

/** The float menu — EntitySelect grammar, spanning the field it belongs to. */
const MENU_CLS =
  "w-[var(--radix-popover-trigger-width)] rounded-[var(--radius-dropdown)] border-[var(--border-hairline)] bg-white p-1.5 shadow-[var(--shadow-dropdown)] flex flex-col";

const MENU_LABEL_CLS = "px-2.5 pb-1 pt-2 text-[11px] text-[var(--ink-600)]";

const NOTE_CLS = noteStripCls;

function SourceStepContentImpl({
  selectedProvider,
  onProviderSelect,
  whoPlayed,
  quotaRefusal = null,
  addSelf = null,
  admin = null,
  discipline,
  onDisciplineSelect,
}: SourceStepContentProps) {
  const { active, available, viewer } = useWorkspace();
  const isTeam = active.kind === "team";

  // Which field carries the blue rule. Personal rests on Workspace, team on
  // For — the field that is live there — and any field being worked takes it
  // until the workspace changes underneath.
  const [worked, setWorked] = useState<FieldName | null>(null);
  const [openMenu, setOpenMenu] = useState<FieldName | null>(null);

  // A workspace switch that must land with a menu open: "Upload for a
  // teammate" switches in place, and once the team arrives the roster picker
  // opens on it.
  const [openForOnTeam, setOpenForOnTeam] = useState(false);
  const [, startTransition] = useTransition();
  const [switchingTo, setSwitchingTo] = useState<string | null>(null);

  // Adjusting state during render rather than in an effect: the workspace
  // arriving is the event, and React re-runs this render immediately with the
  // new values instead of painting a stale rule first.
  const [seenTeam, setSeenTeam] = useState(isTeam);
  if (seenTeam !== isTeam) {
    setSeenTeam(isTeam);
    if (isTeam && openForOnTeam) {
      setOpenForOnTeam(false);
      setWorked("for");
      setOpenMenu("for");
    } else {
      setWorked(null);
    }
  }
  const activeField: FieldName = worked ?? (isTeam ? "for" : "workspace");
  const setActiveField = setWorked;

  const switchWorkspace = useCallback(
    (workspace: Workspace, thenOpenFor: boolean) => {
      if (workspace.id === active.id) return;
      setOpenForOnTeam(thenOpenFor && workspace.kind === "team");
      setSwitchingTo(workspace.id);
      startTransition(async () => {
        try {
          // A rejection inside a transition would swap the page for the error
          // screen; a switch that could not happen stays where it was.
          const switched = await setActiveWorkspaceInPlace(workspace.id).catch(
            (error: unknown) => {
              actionRejected(error);
              return false;
            },
          );
          if (!switched) setOpenForOnTeam(false);
        } finally {
          setSwitchingTo(null);
        }
      });
    },
    [active.id],
  );

  const menuFor = (field: FieldName) => ({
    open: openMenu === field,
    onOpenChange: (open: boolean) => {
      setOpenMenu(open ? field : null);
      if (open) setActiveField(field);
    },
  });

  // ── Workspace ────────────────────────────────────────────────────────────
  const switchable = available.length > 1;
  const teamWorkspaces = available.filter(
    (workspace) => workspace.kind === "team" && canUploadForProgram(workspace),
  );

  const workspaceRow = (
    <>
      <WorkspaceMark
        workspace={active}
        className="size-10 rounded-[var(--radius-button)] text-[13px]"
      />
      <FieldText
        value={workspaceLabel(active)}
        subline={workspaceSubline(active)}
      />
      {switchable && (
        <ChevronsUpDown
          className="size-[13px] shrink-0 text-[var(--ink-400)]"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      )}
    </>
  );

  // ── For ──────────────────────────────────────────────────────────────────
  const subject = whoPlayed.subject;
  const chosenRoster =
    subject?.kind === "roster"
      ? (whoPlayed.roster?.find((row) => row.playerId === subject.playerId) ??
        null)
      : null;
  // For the personal workspace's own-match lead. In a team workspace the
  // lead is always a roster player's initials or the empty mark.
  const uploaderName = whoPlayed.uploaderName ?? viewer.name;
  // A parent's junior gets their own initials, never the parent's photo.
  const uploaderIsPlayer = whoPlayed.uploaderIsPlayer !== false;
  const uploaderInitials = uploaderIsPlayer
    ? viewer.initials
    : getInitials(uploaderName);

  const forLead = (
    <span
      aria-hidden="true"
      className={cn(
        "inline-flex size-10 shrink-0 items-center justify-center overflow-hidden rounded-full text-[13px] font-medium",
        (isTeam && !subject) || subject?.kind === "scouting"
          ? "bg-[var(--surface-subtle)]"
          : "bg-[var(--surface-muted)] text-[var(--ink-700)]",
      )}
    >
      {isTeam && !subject ? (
        <UserRound className="size-4 text-[var(--ink-400)]" strokeWidth={1.5} />
      ) : subject?.kind === "roster" ? (
        getInitials(subject.name)
      ) : subject?.kind === "scouting" ? (
        // Nobody of ours played: the scouting glyph, never the uploader's
        // face (`ScoutingMenuSection` draws the same mark in the menu).
        <Binoculars
          className="size-4 text-[var(--ink-500)]"
          strokeWidth={1.5}
          data-scouting-avatar=""
        />
      ) : (
        <PersonAvatar
          initials={uploaderInitials}
          photoUrl={uploaderIsPlayer ? viewer.avatarUrl : null}
          className="size-full text-[13px]"
        />
      )}
    </span>
  );

  const forText = admin?.player ? (
    <FieldText
      value={admin.player}
      subline="Every statistic is credited to this player"
    />
  ) : !isTeam ? (
    <FieldText
      value={
        <>
          {uploaderName} {uploaderIsPlayer && <YouPill />}
        </>
      }
      subline={`Personal workspace · ${viewer.email}`}
    />
  ) : !subject ? (
    <FieldText
      muted
      value="Choose a player"
      subline="They get the report in their own workspace · You're credited as the uploader"
    />
  ) : subject.kind === "roster" ? (
    <FieldText
      value={subject.name}
      subline={[
        chosenRoster ? rosterMeta(chosenRoster) : null,
        "gets the report, you're credited",
      ]
        .filter(Boolean)
        .join(" · ")}
    />
  ) : subject.kind === "scouting" ? (
    // Not "Myself": film of two players who are both somebody else's. Who
    // they are is typed on the details step; this says who can see it.
    <FieldText
      value="Scouting"
      subline={`Two players not on your roster · Only ${active.name}'s staff see it`}
    />
  ) : (
    <FieldText
      value={
        <>
          {uploaderName} <YouPill />
        </>
      }
      subline={`Your own match · Filed under ${workspaceLabel(active)}`}
    />
  );

  // ── Source ───────────────────────────────────────────────────────────────
  // Two options only: a coming-soon provider has nothing to choose yet, and
  // the row that says so belongs on a help page, not in a two-item menu.
  const sources = providers.filter((provider) => provider.available !== false);
  const current =
    sources.find((provider) => provider.id === selectedProvider) ?? null;
  const currentKind = current ? providerKindOrNull(current.id) : null;
  const videoRefusal =
    currentKind === "processing" ? explainVideoRefusal(active) : null;
  const teamHours =
    isTeam && currentKind === "processing" ? " · Team hours" : "";
  // Before a source is chosen the video words stand: it is the default source.
  const formatCopy =
    FORMAT_COPY[currentKind === "import" ? "import" : "processing"];
  const isDoubles = discipline === "doubles";
  const disciplineLabel = isDoubles ? "Doubles" : "Singles";
  const doublesSubline = `Two players each side · ${formatCopy.notYet}`;

  const sourceNote =
    currentKind === "import" ? (
      <div className={NOTE_CLS}>
        <Info
          className={`${noteIconCls} text-[var(--ink-400)]`}
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <span>
          The numbers come from the app, so nothing is processed here — no
          clips, no video review, and no hours spent. Singles only for now.{" "}
          <Link
            href="/dashboard/help#swingvision"
            className={`${TEXT_LINK_CLASS} font-medium`}
          >
            What an export includes
          </Link>
        </span>
      </div>
    ) : videoRefusal && !active.canSubmitVideo ? (
      // A team still being confirmed: the wizard's eligibility gate keeps
      // Continue off for video, and this is the reason, with a way to ask.
      <PendingTeamNote message={videoRefusal} />
    ) : quotaRefusal ? (
      // The allowance is gone, and step 1 is where that is cheapest to learn:
      // the alternative is picking a recording, waiting out the probe and the
      // trim, and being refused at submit. Advisory still —
      // `reserve_processing_quota()` remains the authority — so it states the
      // fact and does not disable the source.
      <div className={errorStripCls} role="alert">
        <XCircle className={noteIconCls} strokeWidth={1.5} aria-hidden="true" />
        <span>{quotaRefusal}</span>
      </div>
    ) : videoRefusal ? (
      // Advisory, never a gate: `reserveQuota()` is the choke point every
      // submission passes and the only thing that refuses. This says WHY, in
      // the same sentence the spend would use.
      <div className={NOTE_CLS}>
        <Info
          className={`${noteIconCls} text-[var(--ink-400)]`}
          strokeWidth={1.5}
          aria-hidden="true"
        />
        <span>{videoRefusal}</span>
      </div>
    ) : undefined;

  return (
    <div className="flex flex-col gap-9">
      {/* Workspace */}
      <SourceField
        label="Workspace"
        tag={admin ? "Any account · Admin" : undefined}
        active={activeField === "workspace"}
      >
        {admin ? (
          admin.workspace
        ) : switchable ? (
          <Popover {...menuFor("workspace")}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={`Workspace: ${workspaceLabel(active)}. Switch workspace`}
                className={ROW_TRIGGER_CLS}
              >
                {workspaceRow}
              </button>
            </PopoverTrigger>
            <PopoverContent align="start" sideOffset={6} className={MENU_CLS}>
              <span className={MENU_LABEL_CLS}>Where this match is filed</span>
              {available.map((workspace) => {
                const isActive = workspace.id === active.id;
                return (
                  <button
                    key={workspace.id}
                    type="button"
                    disabled={switchingTo !== null}
                    onClick={() => {
                      setOpenMenu(null);
                      switchWorkspace(workspace, false);
                    }}
                    className={cn(
                      "flex h-[38px] w-full cursor-pointer items-center gap-2.5 rounded-[var(--radius-element)] px-2.5 text-left transition-colors duration-[var(--duration-fast)] disabled:cursor-not-allowed disabled:opacity-60",
                      "focus-visible:bg-[var(--surface-subtle)] focus-visible:outline-none",
                      !isActive && "hover:bg-[var(--surface-subtle)]",
                    )}
                  >
                    <WorkspaceMark
                      workspace={workspace}
                      className="size-[22px] rounded-[var(--radius-button)] text-[10px]"
                    />
                    <span className="text-[12px] font-medium text-[var(--ink-900)]">
                      {workspaceLabel(workspace)}
                    </span>
                    <span className="min-w-0 truncate text-[11px] text-[var(--ink-600)]">
                      {workspaceSubline(workspace)}
                    </span>
                    <span className="flex-1" />
                    {switchingTo === workspace.id ? (
                      <Loader2
                        className="size-[13px] shrink-0 animate-spin text-[var(--ink-400)]"
                        aria-hidden="true"
                      />
                    ) : (
                      <ChosenCheck chosen={isActive} />
                    )}
                  </button>
                );
              })}
            </PopoverContent>
          </Popover>
        ) : (
          workspaceRow
        )}
      </SourceField>

      {admin?.billing}

      {/* For */}
      <SourceField label="For" active={activeField === "for"}>
        {!isTeam ? (
          <>
            {forLead}
            {forText}
            {teamWorkspaces.length > 0 && (
              <button
                type="button"
                disabled={switchingTo !== null}
                onClick={() => {
                  // One team: go there and open the roster. Several: the
                  // Workspace menu is where the choice between them lives.
                  if (teamWorkspaces.length === 1) {
                    switchWorkspace(teamWorkspaces[0], true);
                  } else {
                    setActiveField("workspace");
                    setOpenMenu("workspace");
                  }
                }}
                className={`${TEXT_ACTION_CLASS} whitespace-nowrap disabled:cursor-not-allowed`}
              >
                {switchingTo ? "Switching…" : "Upload for a teammate"}
              </button>
            )}
            <span className="w-[13px] shrink-0" aria-hidden="true" />
          </>
        ) : (
          <Popover {...menuFor("for")}>
            <PopoverTrigger asChild>
              <button
                type="button"
                aria-label={
                  subject
                    ? `For: ${subject.kind === "roster" ? subject.name : subject.kind === "scouting" ? "Scouting" : uploaderName}. Choose a player`
                    : "Choose a player"
                }
                className={ROW_TRIGGER_CLS}
              >
                {forLead}
                {forText}
                <ChevronDown
                  className={cn(
                    "size-[13px] shrink-0 text-[var(--ink-400)] transition-transform duration-[var(--duration-hover)] ease-[var(--ease-primary)]",
                    openMenu === "for" && "rotate-180",
                  )}
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
              </button>
            </PopoverTrigger>
            <PopoverContent
              align="start"
              sideOffset={6}
              className={MENU_CLS}
              role="listbox"
              aria-label="Who played this match"
            >
              {/* You — only for staff this roster does not carry. Not a
                  "Myself" pick: a team match is recorded against a roster
                  player, so the row offers the act that makes them one, and
                  the hook picks the new profile once it exists. */}
              {addSelf && (
                <>
                  <span className={MENU_LABEL_CLS}>Yourself</span>
                  <button
                    type="button"
                    onClick={() => {
                      setOpenMenu(null);
                      addSelf.onOpen();
                    }}
                    className="flex h-[38px] w-full cursor-pointer items-center gap-2.5 rounded-[var(--radius-element)] px-2.5 text-left transition-colors duration-[var(--duration-fast)] hover:bg-[var(--surface-subtle)] focus-visible:bg-[var(--surface-subtle)] focus-visible:outline-none"
                  >
                    {/* Their own face, solid — the same mark the personal For
                        field draws. The dashed ring means "invited, not here
                        yet" everywhere else in this menu, and the viewer is
                        neither: the words beside the name say what is
                        missing. */}
                    <PersonAvatar
                      initials={uploaderInitials}
                      photoUrl={viewer.avatarUrl}
                      className="size-[22px] text-[10px]"
                    />
                    <span className="text-[12px] font-medium whitespace-nowrap text-[var(--ink-900)]">
                      {uploaderName}
                    </span>
                    <YouPill className="shrink-0" />
                    <span className="min-w-0 truncate text-[11px] text-[var(--ink-600)]">
                      {addSelf.roleLabel} · Not on the roster yet
                    </span>
                    <span className="flex-1" />
                    <span className="text-[11px] font-medium whitespace-nowrap text-[var(--blue)]">
                      Add yourself as a player
                    </span>
                  </button>
                  <span className="my-[5px] h-px bg-[var(--border-hairline)]" />
                </>
              )}

              {/* Someone new — first, above the hairline. The invite itself
                  lives on the roster page; the match waits for them there. */}
              <Link
                href="/dashboard/team/roster"
                className="flex h-[38px] items-center gap-2.5 rounded-[var(--radius-element)] px-2.5 transition-colors duration-[var(--duration-fast)] hover:bg-[var(--surface-subtle)] focus-visible:bg-[var(--surface-subtle)] focus-visible:outline-none"
              >
                <span
                  aria-hidden="true"
                  className="inline-flex size-[22px] shrink-0 items-center justify-center rounded-full border border-dashed border-[var(--ink-300)]"
                >
                  <Plus
                    className="size-[11px] text-[var(--ink-500)]"
                    strokeWidth={1.5}
                  />
                </span>
                <span className="text-[12px] font-medium text-[var(--ink-900)]">
                  Someone new
                </span>
                <span className="min-w-0 truncate text-[11px] text-[var(--ink-600)]">
                  Invite by email · They claim the match when they join
                </span>
              </Link>
              <span className="my-[5px] h-px bg-[var(--border-hairline)]" />

              {/* No "Myself" pick. A team match is recorded against a roster
                  player, and a staff login is not one — the hook's eligibility
                  refuses `self` here, so offering it would be offering a
                  refusal. Staff who hold a player profile find it in the list
                  below, marked You; staff who do not get the offer above. */}
              <RosterMenuList
                label={`Roster · ${workspaceLabel(active)}`}
                roster={whoPlayed.roster}
                loadFailed={whoPlayed.loadFailed}
                chosenPlayerId={
                  subject?.kind === "roster" ? subject.playerId : null
                }
                viewerId={viewer.id}
                myPlayerId={active.myPlayerId}
                onChoose={(player) => {
                  whoPlayed.choose({
                    kind: "roster",
                    playerId: player.playerId,
                    name: player.name,
                  });
                  setOpenMenu(null);
                }}
              />

              {/* Scouting — staff only, after the roster. Film of two
                  players who are both somebody else's; the hook refuses it
                  for anyone the section is not drawn for. */}
              <ScoutingMenuSection
                offered={whoPlayed.scoutingOffered ?? false}
                chosen={subject?.kind === "scouting"}
                onChoose={() => {
                  whoPlayed.choose({ kind: "scouting" });
                  setOpenMenu(null);
                }}
              />
            </PopoverContent>
          </Popover>
        )}
      </SourceField>

      {/* Source */}
      <SourceField
        label="Source"
        active={activeField === "source"}
        below={sourceNote}
      >
        <Popover {...menuFor("source")}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={
                current
                  ? `Source: ${sourceCopy(current).label}. Change source`
                  : "Choose a source"
              }
              className={ROW_TRIGGER_CLS}
            >
              {current ? (
                <SourceMark provider={current} size={40} />
              ) : (
                <span
                  aria-hidden="true"
                  className="inline-flex size-10 shrink-0 items-center justify-center rounded-[var(--radius-button)] bg-[var(--surface-subtle)]"
                />
              )}
              {current ? (
                <FieldText
                  value={sourceCopy(current).label}
                  subline={sourceCopy(current).subline}
                />
              ) : (
                <FieldText
                  muted
                  value="Choose a source"
                  subline="What this match is made from"
                />
              )}
              {current && sourceCopy(current).types && (
                <span className="mono tabular text-[11px] whitespace-nowrap text-[var(--ink-600)]">
                  {sourceCopy(current).types}
                  {teamHours}
                </span>
              )}
              <ChevronDown
                className={cn(
                  "size-[13px] shrink-0 text-[var(--ink-400)] transition-transform duration-[var(--duration-hover)] ease-[var(--ease-primary)]",
                  openMenu === "source" && "rotate-180",
                )}
                strokeWidth={1.5}
                aria-hidden="true"
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className={cn(MENU_CLS, "gap-0.5")}
            role="listbox"
            aria-label="What this match is made from"
          >
            <span className={MENU_LABEL_CLS}>What this match is made from</span>
            {sources.map((provider) => {
              const isCurrent = provider.id === selectedProvider;
              const copy = sourceCopy(provider);
              return (
                <button
                  key={provider.id}
                  type="button"
                  role="option"
                  aria-selected={isCurrent}
                  onClick={() => {
                    if (!isCurrent) onProviderSelect(provider.id);
                    setOpenMenu(null);
                  }}
                  className={cn(
                    "flex w-full cursor-pointer items-center gap-3 rounded-[var(--radius-element)] px-2.5 py-[9px] text-left transition-colors duration-[var(--duration-fast)] focus-visible:outline-none",
                    "focus-visible:bg-[var(--surface-subtle)]",
                    !isCurrent && "hover:bg-[var(--surface-subtle)]",
                  )}
                >
                  <SourceMark provider={provider} size={26} />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[13px] font-medium text-[var(--ink-900)]">
                      {copy.label}
                    </span>
                    <span className="truncate text-[11px] text-[var(--ink-600)]">
                      {copy.menuSubline}
                    </span>
                  </span>
                  {copy.types && (
                    <span className="mono tabular text-[11px] whitespace-nowrap text-[var(--ink-600)]">
                      {copy.types}
                    </span>
                  )}
                  <ChosenCheck chosen={isCurrent} />
                </button>
              );
            })}
          </PopoverContent>
        </Popover>
      </SourceField>

      {/* Format */}
      <SourceField
        label="Format"
        active={activeField === "format"}
        below={
          isDoubles ? (
            <div className={errorStripCls} role="alert">
              <XCircle
                className={noteIconCls}
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span>{formatCopy.refusal}</span>
            </div>
          ) : undefined
        }
      >
        <Popover {...menuFor("format")}>
          <PopoverTrigger asChild>
            <button
              type="button"
              aria-label={`Format: ${disciplineLabel}. Change format`}
              className={ROW_TRIGGER_CLS}
            >
              <DisciplineMark discipline={discipline} size={40} />
              <FieldText
                value={disciplineLabel}
                subline={
                  isDoubles
                    ? doublesSubline
                    : `One player each side · ${formatCopy.closed}`
                }
              />
              <ChevronDown
                className={cn(
                  "size-[13px] shrink-0 text-[var(--ink-400)] transition-transform duration-[var(--duration-hover)] ease-[var(--ease-primary)]",
                  openMenu === "format" && "rotate-180",
                )}
                strokeWidth={1.5}
                aria-hidden="true"
              />
            </button>
          </PopoverTrigger>
          <PopoverContent
            align="start"
            sideOffset={6}
            className={cn(MENU_CLS, "gap-0.5")}
            role="listbox"
            aria-label="Players on court"
          >
            <span className={MENU_LABEL_CLS}>Players on court</span>
            {(["singles", "doubles"] as const).map((option) => {
              const isCurrent = option === discipline;
              // Doubles is coming soon: shown, never pickable from here.
              const soon = option === "doubles" && !isCurrent;
              return (
                <button
                  key={option}
                  type="button"
                  role="option"
                  aria-selected={isCurrent}
                  aria-disabled={soon || undefined}
                  disabled={soon}
                  onClick={() => {
                    if (!isCurrent) onDisciplineSelect(option);
                    setOpenMenu(null);
                  }}
                  className={cn(
                    "flex w-full items-center gap-3 rounded-[var(--radius-element)] px-2.5 py-[9px] text-left transition-colors duration-[var(--duration-fast)] focus-visible:outline-none",
                    "focus-visible:bg-[var(--surface-subtle)]",
                    soon ? "cursor-not-allowed opacity-60" : "cursor-pointer",
                    !isCurrent && !soon && "hover:bg-[var(--surface-subtle)]",
                  )}
                >
                  <DisciplineMark discipline={option} size={26} />
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="truncate text-[13px] font-medium text-[var(--ink-900)]">
                      {option === "doubles" ? "Doubles" : "Singles"}
                    </span>
                    <span className="truncate text-[11px] text-[var(--ink-600)]">
                      {option === "doubles"
                        ? "Two players each side"
                        : "One player each side"}
                    </span>
                  </span>
                  {soon ? (
                    <span className="shrink-0 text-[11px] font-medium whitespace-nowrap text-[var(--ink-600)]">
                      Coming soon
                    </span>
                  ) : (
                    <ChosenCheck chosen={isCurrent} />
                  )}
                </button>
              );
            })}
          </PopoverContent>
        </Popover>
      </SourceField>
    </div>
  );
}

export const SourceStepContent = memo(SourceStepContentImpl);
