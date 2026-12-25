"use client";

import { useEffect, useMemo, useState, useTransition } from "react";
import Link from "next/link";
import { unstable_rethrow, usePathname, useRouter } from "next/navigation";
import {
  Activity,
  Check,
  ChevronRight,
  Circle,
  Gift,
  Users,
} from "lucide-react";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";
import { WorkspaceScopeChip } from "@/components/dashboard/shared/workspace-scope-chip";
import { AnalysisProgressTrack } from "@/components/dashboard/matches/analysis-progress-track";
import { StepMark } from "@/components/dashboard/shared/vertical-steps";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { HintRunner } from "@/components/dashboard/onboarding/hint-runner";
import { activityHintDue } from "@/lib/onboarding/hints";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";
import {
  useLiveMatchAnalysis,
  withLiveAnalysis,
} from "@/hooks/use-live-match-analysis";
import {
  ANALYSIS_LABEL,
  isInFlight,
  isLiveUpdating,
  isUploadPaused,
  inFlightMark,
  UPLOAD_PAUSED_LABEL,
} from "@/lib/data/match-analysis";
import { invitationHref } from "@/lib/services/programs/join-links";
import { acceptPendingInvite } from "@/lib/services/programs/join-actions";
import { inviteSubtitle } from "@/lib/services/programs/join-role";
import { setActiveWorkspace } from "@/lib/workspace/actions";
import { messagesHref } from "@/components/dashboard/support/support-dialog-mount";
import { STAFF_NAME_FALLBACK } from "@/lib/data/support-view";
import { trayDetail } from "./tray-detail";
import { newsRows, type NewsRow } from "./tray-news";
import { setupOutstanding, type SetupStep } from "./tray-setup";
import { trayStartedDay, trayStartedTitle } from "./tray-started";
import {
  isTrayFailure,
  trayFailureAction,
  trayFailureReason,
  trayStoppedUploadPercent,
  trayStoppedUploadReason,
  type TrayFailureAction,
} from "./tray-failure";
import type {
  ActivityFeed,
  ActivityItem,
  ElsewhereWork,
  MemberJoin,
  ReferralNews,
} from "@/lib/data/activity-server";
// Type-only, and it has to stay that way: `pending-invites-server.ts` builds a
// Supabase server client. This file is `"use client"`, so a value import would
// drag the server module into the browser bundle.
import type { PendingInvite } from "@/lib/data/pending-invites-server";
// Type-only for the same reason: `support-server.ts` is the server loader.
import { NO_SUPPORT, type SupportUnread } from "@/lib/data/support-view";
import { INVITE_REWARD_HOURS } from "@/lib/billing/plans";
import { isProgramStaff, PROGRAM_ROLE_LABEL } from "@/lib/workspace/types";
import { PersonAvatar } from "@/components/ui/person-avatar";
import {
  NEWS_READ_EVENT,
  NO_NEWS,
  withRead,
  type MatchNews,
  type NewsRead,
} from "@/lib/data/match-news";
import { cn } from "@/lib/utils";

/**
 * The tray's one job: what is happening, and what is waiting on you.
 *
 * It used to do a third — keep a receipt of what had finished — and that is
 * what made it crowded: three row anatomies, an empty dot gutter on every
 * settled row, and an ETA restating a bar restating a title. The receipt now
 * lives behind one footer line that covers the whole history rather than the
 * last two rows of it, so the panel holds two row shapes and one blue.
 *
 * One thing sits outside that job, above the feed and apart from it: the
 * "Getting set up" section (`SetupSection`, `tray-setup.ts`). It is a standing
 * to-do list, not activity, so it is drawn in grey, counted nowhere, and gone
 * once setup is done — the rules below about the dot and the blue are about
 * the feed, and setup takes neither.
 *
 * ── The leading column carries state, not air ──────────────────────────────
 * 14px, always present, so every row's text starts on the same x. Work rows
 * lead with the match page's own stepper marks at their compact size — the
 * ink spinner on a row that is moving, the loss-red cross on a failure — so
 * the tray and the page it opens say "running" and "failed" in one glyph. The
 * blue dot is left to the one row waiting on the reader, an invitation: blue
 * in the chrome means "this needs you", on the row and on the trigger alike.
 * An unread note from Advantage staff is the other such row and takes the
 * same dot; once read, its row stays (the newest note, for the "Open match"
 * link and the way back into the thread) with the column left empty, and
 * stops lighting the trigger. The Roster's ink-400 `Users` marks a staff-only "joined the team" row,
 * which is news rather than a task. Nothing renders without one.
 *
 * ── Row order ──────────────────────────────────────────────────────────────
 * Getting set up (grey, its own section) · a staff note · invitations ·
 * playlists and notes not yet opened · in-flight work · failures · joins (behind a hairline) · other workspaces'
 * uploads (behind a hairline). The staff note leads the feed: a person at
 * Advantage wrote to this reader, which no other row can say.
 *
 * ── Actions are always visible ─────────────────────────────────────────────
 * A popover cannot be hovered on touch, and the rows with an action are the
 * rows the panel exists for. Accept is a word: the row's wash and dot already
 * carry it. A failed row is one link whose trailing grey word says where the
 * click goes; hover only darkens that word along with the row's wash. The
 * tray is navigation-only — no row here resubmits, rebuilds or spends video
 * budget; every recovery control lives on the page the row opens.
 */

/** The one row measure. Every row — div, link or button — draws from it. */
const ROW_CLASS = "flex gap-3 rounded-[var(--radius-element)] px-2.5 py-3";

/** The interactive rows' hover and focus, on top of `ROW_CLASS`. */
const ROW_INTERACTIVE_CLASS =
  "transition-colors duration-[var(--duration-fast)] hover:bg-[var(--surface-subtle)] focus-visible:bg-[var(--surface-subtle)] focus-visible:outline-none";

/** Grey text link beside a blue action. */
const GREY_LINK_CLASS =
  "focus-room text-[12px] text-[var(--ink-600)] transition-colors duration-[var(--duration-fast)] hover:text-[var(--ink-900)]";

/**
 * The 14px leading column. One definition, so the x every row's text starts
 * on is one number rather than three copies of it.
 */
function Lead({ children }: { children?: React.ReactNode }) {
  return (
    <span className="flex w-[14px] shrink-0 justify-center">{children}</span>
  );
}

const DOT = (
  <span
    aria-hidden="true"
    className="mt-[5px] size-1.5 rounded-full bg-[var(--blue)]"
  />
);

const RING = (
  <span
    aria-hidden="true"
    className="size-[7px] rounded-full border-[1.5px] border-[var(--blue)]"
  />
);

function InFlightRow({ item }: { item: ActivityItem }) {
  const { analysis, title } = item;
  const now = new Date();
  // Quiet for five minutes. The job is still `uploading`, so the row stays
  // here rather than under the failures — but it must not look like progress:
  // the still ring, the words, and a grey bar with no sheen. The match page
  // it opens is where the upload can be started again.
  const paused = isUploadPaused(analysis, now.getTime());
  const word = paused ? UPLOAD_PAUSED_LABEL : ANALYSIS_LABEL[analysis.status];

  return (
    <Link
      href={`/dashboard/matches/${item.matchId}`}
      className={cn(ROW_CLASS, ROW_INTERACTIVE_CLASS)}
    >
      <Lead>
        {/* Down 2px so the 14px mark centres on the title's first line. */}
        <span className="mt-0.5 flex">
          {/* Spinner only while work runs; a queued or stored job wears the
              still `wait` ring, as it does in the Matches and Roster rows. */}
          <StepMark
            state={paused ? "wait" : inFlightMark(analysis.status)}
            size="compact"
          />
        </span>
      </Lead>
      <span className="flex min-w-0 flex-1 flex-col gap-[7px]">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 text-[12px] [text-wrap:pretty] text-[var(--ink-900)]">
            {word} <b className="font-medium">{title}</b>
          </span>
          <ChromeTooltip
            label={trayStartedTitle(item.at, now)}
            side="top"
            align="end"
          >
            <span className="shrink-0 text-[11px] text-[var(--ink-600)] tabular-nums">
              {trayStartedDay(item.at, now)}
            </span>
          </ChromeTooltip>
        </span>
        {/* The bar belongs to the upload, the one stage with a measured
            number. Queued and analysing carry a stage position, which is an
            estimate — the mark alone says which of the two it is, as in the
            Matches table and the stepper. */}
        {analysis.status === "uploading" &&
          analysis.progressPercent !== undefined && (
            <AnalysisProgressTrack
              percent={analysis.progressPercent}
              live={!paused}
              tone={paused ? "var(--ink-300)" : undefined}
              label={`${word} ${title}`}
            />
          )}
      </span>
    </Link>
  );
}

/**
 * A failure, as one link to the one thing you can do about it.
 *
 * The whole row is the link, so there is no second target to aim for: the
 * match title and `trayFailureReason`'s short reason, each on one truncating
 * line, then a grey action word and a chevron saying where the click goes.
 * Word and destination both come from `trayFailureAction`, which reads them
 * straight out of `analysisAction` — "Add video" into the upload wizard for
 * this match when the footage is the problem, "Open" onto the match page
 * when the recovery (retry, rebuild, or waiting on us) lives there, and
 * `analysisAction`'s "Start over" when a failure carries no classification.
 *
 * Grey, not blue, and no border: nothing here spends video budget or starts a
 * job — the tray navigates, and the page it opens owns every control. The
 * leading mark is the stepper's own compact fail mark, the same cross the
 * match page draws on the step that failed.
 */
function FailedRow({ item }: { item: ActivityItem }) {
  const action = trayFailureAction(item.analysis, item.matchId);
  const stoppedAt = trayStoppedUploadPercent(item.analysis);

  if (stoppedAt !== undefined) {
    return <StoppedUploadRow item={item} action={action} percent={stoppedAt} />;
  }

  return (
    <Link
      href={action.href}
      className={cn(ROW_CLASS, ROW_INTERACTIVE_CLASS, "group items-center")}
    >
      <Lead>
        <StepMark state="fail" size="compact" />
      </Lead>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[12px] font-medium text-[var(--ink-900)]">
          {item.title}
        </span>
        <span className="mt-[3px] truncate text-[11px] text-[var(--ink-600)]">
          {trayFailureReason(item.analysis)}
        </span>
      </span>
      <RowAction label={action.label} />
    </Link>
  );
}

/** A failed row's trailing word and chevron: where the click goes. */
function RowAction({ label }: { label: string }) {
  return (
    <span className="flex shrink-0 items-center gap-1">
      <span className="text-[12px] text-[var(--ink-600)] transition-colors duration-[var(--duration-fast)] group-hover:text-[var(--ink-900)] group-focus-visible:text-[var(--ink-900)]">
        {label}
      </span>
      <ChevronRight
        className="size-[13px] text-[var(--ink-400)]"
        strokeWidth={1.5}
        aria-hidden="true"
      />
    </span>
  );
}

/**
 * An upload that died part-way, in the shape of the upload row it replaces.
 *
 * The row that was moving a minute ago — title, started day, a bar — becomes
 * this one, so the reader recognises it as the same item rather than a new
 * failure that appeared from nowhere: the same three lines, with the fail
 * mark, the bar frozen where the transfer stopped, and that position in
 * words beside the one thing to do about it.
 *
 * The bar is grey and still. Blue and the travelling sheen both mean "this
 * is being measured right now", and nothing is. Still one link, like every
 * failed row.
 */
function StoppedUploadRow({
  item,
  action,
  percent,
}: {
  item: ActivityItem;
  action: TrayFailureAction;
  percent: number;
}) {
  const now = new Date();
  const reason = trayStoppedUploadReason(percent);

  return (
    <Link
      href={action.href}
      className={cn(ROW_CLASS, ROW_INTERACTIVE_CLASS, "group")}
    >
      <Lead>
        {/* Down 2px so the 14px mark centres on the title's line, as on the
            upload row. */}
        <span className="mt-0.5 flex">
          <StepMark state="fail" size="compact" />
        </span>
      </Lead>
      <span className="flex min-w-0 flex-1 flex-col gap-[7px]">
        <span className="flex items-baseline gap-2">
          <span className="min-w-0 flex-1 truncate text-[12px] font-medium text-[var(--ink-900)]">
            {item.title}
          </span>
          <ChromeTooltip
            label={trayStartedTitle(item.at, now)}
            side="top"
            align="end"
          >
            <span className="shrink-0 text-[11px] text-[var(--ink-600)] tabular-nums">
              {trayStartedDay(item.at, now)}
            </span>
          </ChromeTooltip>
        </span>
        <AnalysisProgressTrack
          percent={percent}
          tone="var(--ink-300)"
          label={`${reason}: ${item.title}`}
        />
        <span className="flex items-center justify-between gap-3">
          <span className="min-w-0 truncate text-[11px] text-[var(--ink-600)] tabular-nums">
            {reason}
          </span>
          <RowAction label={action.label} />
        </span>
      </span>
    </Link>
  );
}

/**
 * An invitation, with Accept in place.
 *
 * Two steps, on purpose. Joining a program is not undoable, and a popover is
 * the wrong place for a dialog, so the confirmation is the action line itself
 * changing shape: "Join <program>?  Join · Cancel". The server action
 * redirects on success, which unmounts this — there is no local success state
 * to draw. On failure the sentence the action returns is printed under the
 * row, in its own words; a rejection that is not Next's own redirect signal
 * gets a sentence of ours, so the row never sits on "Joining…" forever.
 *
 * No Decline. Nothing on the server records one — the invitation page's "Not
 * now" is a GET flag that leaves the row exactly as it was — and a button that
 * changes nothing would be teaching people to ignore buttons. Details opens
 * the page, which also says when the invitation expires; this row does not,
 * because a countdown in a 360px popover is pressure without a remedy.
 *
 * `approved` is the same invitation answering the viewer's own join request,
 * and says so: "your request was approved" is news a player asked for, and
 * "Invitation to" over it read like a coach reaching out cold. Same row, same
 * actions — only the sentence changes, so it is one notice rather than two.
 */
function InviteRow({
  invite,
  approved,
}: {
  invite: PendingInvite;
  approved: boolean;
}) {
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const join = () => {
    setError(null);
    startTransition(async () => {
      try {
        const result = await acceptPendingInvite(invite.id);
        if (result && !result.ok) {
          // The age gate wants a date of birth this popover has no room to
          // ask for: the invitation's own page asks, above its Join button.
          if (result.age === "required") {
            window.location.assign(invitationHref(invite.id));
            return;
          }
          setError(result.error);
          setConfirming(false);
        }
      } catch (caught) {
        // Success is a redirect, which arrives as a throw; let it through.
        unstable_rethrow(caught);
        setError("We couldn't finish that. Try again in a moment.");
        setConfirming(false);
      }
    });
  };

  const beginConfirm = () => {
    setError(null);
    setConfirming(true);
  };

  return (
    <div className={cn(ROW_CLASS, "bg-[var(--surface-subtle)]")}>
      <Lead>{DOT}</Lead>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 text-[12px] [text-wrap:pretty] text-[var(--ink-900)]">
          {approved ? (
            <>
              Your request to join{" "}
              <b className="font-medium">{invite.programName}</b> was approved
            </>
          ) : (
            <>
              Invitation to <b className="font-medium">{invite.programName}</b>
            </>
          )}
        </span>
        <span className="mt-[3px] text-[11px] text-[var(--ink-600)]">
          Join {inviteSubtitle(invite)}
        </span>

        <span className="mt-2.5 flex items-center gap-4">
          {confirming ? (
            <>
              <span className="text-[12px] text-[var(--ink-700)]">
                Join {invite.programName}?
              </span>
              <button
                type="button"
                onClick={join}
                disabled={isPending}
                className={TEXT_ACTION_CLASS}
              >
                {isPending ? "Joining…" : "Join"}
              </button>
              <button
                type="button"
                onClick={() => setConfirming(false)}
                disabled={isPending}
                className={cn(GREY_LINK_CLASS, "cursor-pointer")}
              >
                Cancel
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={beginConfirm}
                className={TEXT_ACTION_CLASS}
              >
                Accept
              </button>
              <Link
                href={invitationHref(invite.id)}
                className={GREY_LINK_CLASS}
              >
                Details
              </Link>
            </>
          )}
        </span>

        {error && (
          <span
            role="alert"
            className="mt-1.5 text-[11px] text-[var(--danger)]"
          >
            {error}
          </span>
        )}
      </div>
    </div>
  );
}

/**
 * The newest note from Advantage staff, in the invitation row's anatomy.
 *
 * Wash, 12px title, an 11px one-line preview, then the action line: a blue
 * "Read and reply" that opens the "Message Advantage" dialog over this page
 * (`?messages=open`, through the account menu row's own `messagesHref`), and
 * a grey "Open match" when the note was written about a match. The dialog
 * stamps the thread read on open and refreshes, which is what clears this
 * row's dot and the trigger's — no "mark read" here.
 *
 * "Read and reply" is a button, not a link, for the same reason the account
 * menu's is: the search string is read at click time, so every other param on
 * the page survives without this component subscribing to `useSearchParams`.
 */
function SupportNoteRow({
  note,
  unread,
  onOpen,
}: {
  note: NonNullable<SupportUnread["latestStaff"]>;
  unread: boolean;
  onOpen: () => void;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const from =
    note.authorName === STAFF_NAME_FALLBACK
      ? STAFF_NAME_FALLBACK
      : `${note.authorName} at Advantage`;

  return (
    <div
      data-row="support-note"
      className={cn(ROW_CLASS, "bg-[var(--surface-subtle)]")}
    >
      <Lead>{unread && DOT}</Lead>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 text-[12px] [text-wrap:pretty] text-[var(--ink-900)]">
          Note from <b className="font-medium">{from}</b>
          {unread && <span className="sr-only">, unread</span>}
        </span>
        <span className="mt-[3px] truncate text-[11px] text-[var(--ink-600)]">
          {note.preview}
        </span>

        <span className="mt-2.5 flex items-center gap-4">
          <button
            type="button"
            onClick={() => {
              onOpen();
              router.replace(
                messagesHref(pathname, window.location.search, true),
                { scroll: false },
              );
            }}
            className={TEXT_ACTION_CLASS}
          >
            Read and reply
          </button>
          {note.matchId && (
            <Link
              href={`/dashboard/matches/${note.matchId}`}
              onClick={onOpen}
              className={GREY_LINK_CLASS}
            >
              Open match
            </Link>
          )}
        </span>
      </div>
    </div>
  );
}

/**
 * A coach shared a playlist, or someone wrote on a point (`tray-news.ts`).
 *
 * The one row led by a person's picture: who did it is the news. Its blue dot
 * sits on the picture's top right corner while the thing it names is unopened;
 * once opened, the row goes grey and leaves after a week. The match name is
 * never cut short, the note is.
 */
function MatchNewsRow({ row, onOpen }: { row: NewsRow; onOpen: () => void }) {
  return (
    <Link
      href={row.href}
      onClick={onOpen}
      data-row={`match-${row.kind}`}
      className={cn(ROW_CLASS, ROW_INTERACTIVE_CLASS, "group")}
    >
      <span className="relative shrink-0 self-start">
        <PersonAvatar
          initials={row.actor.initials}
          photoUrl={row.actor.avatarUrl}
          className="size-[26px] text-[9px]"
        />
        {!row.read && (
          <span
            aria-hidden="true"
            data-news-dot=""
            className="absolute -top-px -right-px size-[7px] rounded-full bg-[var(--blue)] ring-2 ring-[var(--surface-card)] group-hover:ring-[var(--surface-subtle)]"
          />
        )}
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="flex items-baseline gap-2">
          <span
            className={cn(
              "min-w-0 flex-1 text-[12px] [text-wrap:pretty] text-[var(--ink-900)]",
              row.read && "text-[var(--ink-600)]",
            )}
          >
            <b className={row.read ? "font-normal" : "font-medium"}>
              {row.actorName}
            </b>{" "}
            {row.verb}
            {row.object && (
              <>
                {" "}
                <b className={row.read ? "font-normal" : "font-medium"}>
                  {row.object}
                </b>
              </>
            )}
            {!row.read && <span className="sr-only">, new</span>}
          </span>
          <span className="shrink-0 text-[11px] text-[var(--ink-600)] tabular-nums">
            {trayStartedDay(row.at)}
          </span>
        </span>
        <span className="mt-[3px] flex text-[11px] whitespace-nowrap text-[var(--ink-600)]">
          <span
            className={cn(
              "min-w-0 truncate",
              row.kind === "notes" && !row.read && "text-[var(--ink-700)]",
            )}
          >
            {row.detail}
          </span>
          <span className="shrink-0 whitespace-pre"> · {row.match}</span>
        </span>
      </span>
    </Link>
  );
}

/** The server's news, with what is opened in this tab marked read at once. */
function useLiveNews(initial: MatchNews): MatchNews {
  const [seeded, setSeeded] = useState(initial);
  const [news, setNews] = useState(initial);
  if (seeded !== initial) {
    setSeeded(initial);
    setNews(initial);
  }
  useEffect(() => {
    const read = (event: Event) =>
      setNews((prev) =>
        withRead(prev, (event as CustomEvent<NewsRead>).detail),
      );
    window.addEventListener(NEWS_READ_EVENT, read);
    return () => window.removeEventListener(NEWS_READ_EVENT, read);
  }, []);
  return news;
}

/**
 * Someone who joined the active program — staff see this, nobody else.
 *
 * News, not a task: the leading glyph is the Roster's own `Users` in ink-400
 * rather than the blue dot, and these rows never light the trigger. The row
 * opens the roster, where the new member now is.
 */
function JoinRow({ join, onOpen }: { join: MemberJoin; onOpen: () => void }) {
  const role = join.role ? PROGRAM_ROLE_LABEL[join.role] : null;
  const detail = [role, join.viaRequest ? "from a join request" : null]
    .filter(Boolean)
    .join(" · ");

  return (
    <Link
      href="/dashboard/team/roster"
      onClick={onOpen}
      className={cn(ROW_CLASS, ROW_INTERACTIVE_CLASS)}
    >
      <Lead>
        <Users
          className="mt-px size-[14px] text-[var(--ink-400)]"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </Lead>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 text-[12px] [text-wrap:pretty] text-[var(--ink-900)]">
          <b className="font-medium">{join.name}</b> joined the team
        </span>
        {detail && (
          <span className="mt-[3px] text-[11px] text-[var(--ink-600)]">
            {detail}
          </span>
        )}
      </span>
    </Link>
  );
}

/**
 * A friend subscribed with the viewer's invite link, and verified hours were added
 * (board 4 of the affiliate plan). Built like `JoinRow`: a grey glyph, no
 * trailing word, and it never lights the dot. Opens Settings › Usage.
 */
function ReferralRow({
  news,
  onOpen,
}: {
  news: ReferralNews;
  onOpen: () => void;
}) {
  const until = new Date(news.expiresAt).toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
    year: "numeric",
    timeZone: "UTC",
  });
  return (
    <Link
      href="/dashboard/settings/usage"
      onClick={onOpen}
      className={cn(ROW_CLASS, ROW_INTERACTIVE_CLASS)}
    >
      <Lead>
        <Gift
          className="mt-px size-[14px] text-[var(--ink-400)]"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </Lead>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="min-w-0 text-[12px] [text-wrap:pretty] text-[var(--ink-900)]">
          <b className="font-medium">{news.name ?? "A friend"}</b> subscribed
          with your link
        </span>
        <span className="mt-[3px] text-[11px] text-[var(--ink-600)]">
          {INVITE_REWARD_HOURS} verified hours added · Lasts until {until}
        </span>
      </span>
    </Link>
  );
}

/**
 * The one row that reaches past the active workspace.
 *
 * A hollow ring, not a dot: something is moving, but not here. Clicking it
 * switches workspace through the same action the profile menu uses, so the
 * switch is validated and navigated the same way from both doors.
 */
function ElsewhereRow({ work }: { work: ElsewhereWork }) {
  const [isPending, startTransition] = useTransition();

  return (
    <button
      type="button"
      disabled={isPending}
      onClick={() =>
        startTransition(async () => {
          // Redirects on success — rejects with Next's redirect signal rather
          // than resolving. A refused id resolves, and `isPending` clears on
          // its own; nothing here to unwind.
          await setActiveWorkspace(work.workspaceId);
        })
      }
      className={cn(
        ROW_CLASS,
        ROW_INTERACTIVE_CLASS,
        "w-full cursor-pointer items-center py-[11px] text-left disabled:opacity-60",
      )}
    >
      <Lead>{RING}</Lead>
      <span className="min-w-0 flex-1 text-[12px] [text-wrap:pretty] text-[var(--ink-600)]">
        {work.count} upload{work.count === 1 ? "" : "s"} running in{" "}
        <b className="font-medium text-[var(--ink-900)]">
          {work.workspaceName}
        </b>
      </span>
      <ChevronRight
        className="size-[13px] shrink-0 text-[var(--ink-400)]"
        strokeWidth={1.5}
        aria-hidden="true"
      />
    </button>
  );
}

/**
 * "Getting set up", above the feed, while a step is still open.
 *
 * Grey on purpose. Blue in the tray means waiting on you, and it clears itself
 * when the job settles; setup stays open for days, so it borrows neither the
 * row's dot nor the trigger's (`tray-setup.ts`). The one blue here is the step
 * bar's filled segments — the wizard's `StepBar`, counting what is done.
 *
 * A done step keeps its row, ticked and muted, so the section reads as a list
 * being worked through; an open one is a link whose trailing word names where
 * it goes, the stopped row's grammar at the section's tighter measure.
 */
export function SetupSection({
  steps,
  onOpen,
}: {
  steps: SetupStep[];
  onOpen: () => void;
}) {
  const done = steps.filter((step) => step.done).length;

  return (
    <section aria-label="Getting set up">
      <div className="px-2.5 pt-2.5 pb-1.5">
        <div className="flex items-baseline justify-between">
          <p className="text-[12px] font-medium text-[var(--ink-900)]">
            Getting set up
          </p>
          <p className="text-[11px] text-[var(--ink-600)] tabular-nums">
            {done} of {steps.length}
          </p>
        </div>
        <div aria-hidden="true" className="mt-2 flex gap-1">
          {steps.map((step) => (
            <span
              key={step.key}
              className={cn(
                "h-[3px] flex-1 rounded-full",
                step.done ? "bg-[var(--blue)]" : "bg-[var(--border-medium)]",
              )}
            />
          ))}
        </div>
      </div>
      <ul>
        {steps.map((step) => (
          <li key={step.key}>
            {step.done ? (
              <div className="flex items-center gap-3 rounded-[var(--radius-element)] px-2.5 py-2">
                <Lead>
                  <Check
                    className="size-[14px] text-[var(--ink-400)]"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </Lead>
                <span className="text-[12px] text-[var(--ink-600)]">
                  {step.label}
                  <span className="sr-only">, done</span>
                </span>
              </div>
            ) : (
              <Link
                href={step.href}
                onClick={onOpen}
                className={cn(
                  "group flex items-center gap-3 rounded-[var(--radius-element)] px-2.5 py-2",
                  ROW_INTERACTIVE_CLASS,
                )}
              >
                <Lead>
                  <Circle
                    className="size-[14px] text-[var(--ink-700)]"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </Lead>
                <span className="min-w-0 flex-1 truncate text-[12px] text-[var(--ink-900)]">
                  {step.label}
                </span>
                <span className="flex shrink-0 items-center gap-1">
                  <span className="text-[12px] text-[var(--ink-600)] transition-colors duration-[var(--duration-fast)] group-hover:text-[var(--ink-900)] group-focus-visible:text-[var(--ink-900)]">
                    {step.action}
                  </span>
                  <ChevronRight
                    className="size-[13px] text-[var(--ink-400)]"
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </span>
              </Link>
            )}
          </li>
        ))}
      </ul>
      <div className="mx-2.5 my-1.5 h-px bg-[var(--border-hairline)]" />
    </section>
  );
}

export function ActivityTray({
  feed,
  invites,
  approvedInviteIds,
  elsewhere,
  joins,
  setup = [],
  support = NO_SUPPORT,
  referrals = [],
  news: serverNews = NO_NEWS,
}: {
  feed: ActivityFeed;
  invites: PendingInvite[];
  /** Invitations that answered the viewer's own join request. */
  approvedInviteIds: string[];
  elsewhere: ElsewhereWork[];
  /** Recent joins to the active program — empty unless the viewer is staff. */
  joins: MemberJoin[];
  /**
   * The workspace's setup steps, done and open — drawn only while one is
   * open, and never counted toward the dot or the tooltip.
   */
  setup?: SetupStep[];
  /**
   * The viewer's "Message Advantage" thread. Its newest staff note is a row
   * whenever there is one; only an unread one lights the dot and the tooltip.
   */
  support?: SupportUnread;
  /**
   * Hours the viewer's invites earned lately (board 4): news like `joins`,
   * never counted toward the dot or the tooltip.
   */
  referrals?: ReferralNews[];
  /**
   * Playlists shared with the viewer and notes on the team's matches. Unopened
   * ones count toward the dot; opened ones stay a week, in grey.
   */
  news?: MatchNews;
}) {
  const { viewer, active } = useWorkspace();
  const liveNews = useLiveNews(serverNews);
  const people = useMemo(
    () =>
      newsRows(liveNews, { staff: isProgramStaff(active), now: new Date() }),
    [liveNews, active],
  );
  const freshPeople = people.filter((row) => !row.read);
  const readPeople = people.filter((row) => row.read);
  const [isOpen, setIsOpen] = useState(false);
  const pathname = usePathname();
  const armed = useActivityHintArmed(viewer.id);

  /**
   * Subscribe only when an update is actually coming.
   *
   * `isLiveUpdating`, deliberately, and not `isInFlight` — the two differ on
   * `processed`, which is in flight but waits on a deploy rather than a running
   * process. Watching it is what once held a WebSocket and a 25-second
   * heartbeat open indefinitely, per user, against a per-project connection
   * cap. This tray renders on EVERY dashboard page, so it is the worst possible
   * place to get that predicate wrong.
   *
   * Gated on the SERVER feed of the ACTIVE workspace, not the merged list and
   * not the other workspaces. Deriving it from `merged` is circular; and the
   * other workspaces' work is a count the tray shows, not a feed it follows —
   * so `elsewhere` is as fresh as the last RSC render, and no fresher.
   */
  const hasLiveWork = feed.items.some((item) =>
    isLiveUpdating(item.analysis.status),
  );
  const patches = useLiveMatchAnalysis({
    by: "user",
    userId: hasLiveWork ? viewer.id : undefined,
  });

  // Partition AFTER merging: a live event is exactly the thing that moves a job
  // out of flight, so any split made before the merge is already stale. Settled
  // successes fall out here entirely — they are the footer's, not the list's.
  const { inFlight, failed } = useMemo(() => {
    const merged = feed.items.map((item) => ({
      ...item,
      analysis: withLiveAnalysis(item.analysis, patches.get(item.matchId)),
    }));

    return {
      // `&& !isTrayFailure(...)`: a stalled `uploaded` hand-off is in flight by
      // `isInFlight` alone (the status itself never changed), but T34 draws it
      // as a `FailedRow`, not an `InFlightRow` — the two lists must stay
      // disjoint so the row renders exactly once.
      inFlight: merged.filter(
        (item) =>
          isInFlight(item.analysis.status) && !isTrayFailure(item.analysis),
      ),
      // `isTrayFailure`, not `isAnalysisFailed`: a `stats_unavailable` row is
      // a failed status whose match renders fine — the matches list files it
      // under Ready — so it is neither a row here, nor a count in the
      // tooltip, nor a reason to light the trigger's dot.
      failed: merged.filter((item) => isTrayFailure(item.analysis)),
    };
    // `feed.items`, not `feed`: the wrapper object is a fresh identity on every
    // RSC payload.
  }, [feed.items, patches]);

  // Everything waiting on the reader or moving for them. Invitations count
  // but NOT toward the live subscription above: they arrive with the RSC
  // payload and change only when a coach sends one, which no socket here
  // would learn about anyway. Failures count because their row is a way out
  // of the failure — a dot that vanished the moment an upload failed was
  // saying "nothing here" over the one row that needed someone.
  // An unread staff note counts for the same reason an invitation does — it
  // is addressed to the reader — and stops counting once the dialog stamps it
  // read. `feedRows` is the feed alone, for the empty line beneath the note.
  const note = support.latestStaff;
  const unreadNotes = note && support.unreadStaff ? 1 : 0;
  const feedRows =
    inFlight.length + invites.length + failed.length + freshPeople.length;
  const unread = feedRows + unreadNotes;
  const elsewhereCount = elsewhere.reduce((sum, work) => sum + work.count, 0);
  /** News rows: opened playlists and notes, joins, referral hours. None lights the dot. */
  const news = readPeople.length + joins.length + referrals.length;

  // The trigger carries a dot, not a number: the chrome has no numeric badges,
  // so the count lives here — in the tooltip and, word for word, in the
  // aria-label — and in the tray itself.
  const detail = trayDetail(
    invites.length,
    inFlight.length,
    elsewhereCount,
    failed.length,
    joins.length,
    unreadNotes,
    freshPeople.filter((row) => row.kind === "playlist").length,
    freshPeople.reduce(
      (sum, row) => sum + (row.kind === "notes" ? row.unread : 0),
      0,
    ),
  );
  const approved = useMemo(
    () => new Set(approvedInviteIds),
    [approvedInviteIds],
  );

  return (
    <Popover open={isOpen} onOpenChange={setIsOpen}>
      <ChromeTooltip label="Activity" detail={detail} hidden={isOpen}>
        <PopoverTrigger asChild>
          <button
            type="button"
            data-tour="activity-tray"
            // What `FeatureTours` reads: no card opens over a running upload.
            data-uploading={
              inFlight.some((item) => item.analysis.status === "uploading")
                ? ""
                : undefined
            }
            aria-label={`Activity, ${detail}`}
            className={cn(
              "group relative flex size-7 cursor-pointer items-center justify-center rounded-[var(--radius-element)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--surface-subtle)] focus-visible:outline-none touch:hit-area",
              isOpen && "bg-[var(--surface-subtle)]",
            )}
          >
            <Activity
              className={cn(
                // The DS `.adv-tray-btn` darkens the glyph only while open;
                // hover is the surface wash alone.
                "size-[15px] transition-colors duration-[var(--duration-fast)]",
                isOpen ? "text-[var(--ink-900)]" : "text-[var(--ink-700)]",
              )}
              strokeWidth={1.5}
              aria-hidden="true"
            />
            {/* Three states, one corner. Solid: something here is moving or
                waiting on you. Hollow: only somewhere else. Nothing: quiet.
                The header's one resting blue either way, and it clears itself
                when the last job settles — which is why there is no "mark all
                read". */}
            {unread > 0 ? (
              <span
                aria-hidden="true"
                className="absolute top-[3px] right-[3px] size-1.5 rounded-full bg-[var(--blue)]"
              />
            ) : elsewhereCount > 0 ? (
              <span
                aria-hidden="true"
                className="absolute top-[2.5px] right-[2.5px] size-[7px] rounded-full border-[1.5px] border-[var(--blue)] bg-[var(--surface-card)]"
              />
            ) : null}
          </button>
        </PopoverTrigger>
      </ChromeTooltip>

      {/* 360px on the popover primitive's own surface — the 12px radius and
          medium border this used to override it with are gone, so the tray and
          the profile menu 6px to its right are one object. */}
      <PopoverContent
        align="end"
        sideOffset={6}
        className="w-[360px] overflow-hidden p-0"
      >
        <div className="flex items-center justify-between gap-2.5 border-b border-[var(--border-hairline)] px-4 py-[11px]">
          {/* "Activity" — the trigger's and the tooltip's word. This said
              "Notifications", and a panel that names itself differently from
              the thing that opens it reads as two systems. */}
          <p className="text-[13px] font-medium text-[var(--ink-900)]">
            Activity
          </p>
          {/* The workspace this feed is scoped to — the same chip the search
              palette states its scope with, and absent for the same viewer. */}
          <WorkspaceScopeChip />
        </div>

        <div className="flex max-h-[420px] flex-col overflow-y-auto p-2">
          {setupOutstanding(setup) && (
            <SetupSection steps={setup} onOpen={() => setIsOpen(false)} />
          )}
          {/* Outside the feed's conditional, like setup above it: a note the
              reader has already read is still a row, and the feed's own empty
              line still prints beneath it when nothing else is here. */}
          {note && (
            <SupportNoteRow
              note={note}
              unread={support.unreadStaff}
              onOpen={() => setIsOpen(false)}
            />
          )}
          {feedRows > 0 || news > 0 ? (
            <>
              {invites.map((invite) => (
                <InviteRow
                  key={invite.id}
                  invite={invite}
                  approved={approved.has(invite.id)}
                />
              ))}
              {freshPeople.map((row) => (
                <MatchNewsRow
                  key={row.key}
                  row={row}
                  onOpen={() => setIsOpen(false)}
                />
              ))}
              {inFlight.map((item) => (
                <InFlightRow key={item.matchId} item={item} />
              ))}
              {failed.map((item) => (
                <FailedRow key={item.matchId} item={item} />
              ))}
              {/* News after anything waiting on the reader, behind a hairline
                  when there is something above it to separate from. */}
              {news > 0 && (feedRows > 0 || note) && (
                <div className="mx-2.5 my-1.5 h-px bg-[var(--border-hairline)]" />
              )}
              {readPeople.map((row) => (
                <MatchNewsRow
                  key={row.key}
                  row={row}
                  onOpen={() => setIsOpen(false)}
                />
              ))}
              {joins.map((join) => (
                <JoinRow
                  key={`${join.userId}-${join.at}`}
                  join={join}
                  onOpen={() => setIsOpen(false)}
                />
              ))}
              {referrals.map((referral) => (
                <ReferralRow
                  key={`${referral.friendId}-${referral.at}`}
                  news={referral}
                  onOpen={() => setIsOpen(false)}
                />
              ))}
            </>
          ) : (
            <p className="px-2.5 py-4 text-[12px] text-[var(--ink-600)]">
              Nothing running here.
            </p>
          )}

          {elsewhere.length > 0 && (
            <>
              <div className="mx-2.5 my-1.5 h-px bg-[var(--border-hairline)]" />
              {elsewhere.map((work) => (
                <ElsewhereRow key={work.workspaceId} work={work} />
              ))}
            </>
          )}
        </div>

        {/* The receipt. Every report that landed, every analysis that failed
            and was started over — the matches list already shows analysis
            state on every row, so this is a door to it rather than a second
            copy of its last two lines. */}
        <Link
          href="/dashboard/matches"
          onClick={() => setIsOpen(false)}
          className="flex items-center justify-between border-t border-[var(--border-hairline)] px-4 py-2.5 text-[11px] text-[var(--ink-600)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)] focus-visible:bg-[var(--surface-subtle)] focus-visible:outline-none"
        >
          Everything that finished
          <ChevronRight
            className="size-[13px] text-[var(--ink-400)]"
            strokeWidth={1.5}
            aria-hidden="true"
          />
        </Link>
      </PopoverContent>
      {/* The first upload the viewer leaves running: the wizard is gone, and
          this trigger is where the job is now. Popover Root renders no DOM, so
          this sits beside the tray, not in it. Reads `inFlight` as computed
          above — no query or subscription of its own. */}
      <HintRunner
        hint="activity-tray"
        viewerId={viewer.id}
        when={activityHintDue({
          inFlightCount: inFlight.length,
          onWizard: pathname.startsWith("/dashboard/matches/new"),
          armed,
          doneAt: viewer.activityHintDoneAt,
        })}
        // Opening the tray answers the hint: close it rather than stack two
        // boxes under one trigger.
        resolved={isOpen}
      />
    </Popover>
  );
}

/**
 * Whether the viewer started an upload from the wizard this session — the
 * tray hint's `armed`. Set by the wizard's `match-created` event, which fires
 * just before it navigates away and `router.refresh()`es 300 ms later; that
 * refresh is what brings the new job into `feed.items`. Mirrored to
 * `sessionStorage` so a remount between the two (the tray sits in a Suspense
 * boundary the refresh re-runs) does not drop it. Storage can throw (private
 * windows, blocked site data); the hint simply stays unarmed then.
 */
function useActivityHintArmed(viewerId: string): boolean {
  const [armed, setArmed] = useState(false);

  useEffect(() => {
    const key = `activity-hint-armed:${viewerId}`;
    try {
      // Read after mount, not in the initializer: the server render has no
      // storage, and a different first client render would not hydrate.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      if (window.sessionStorage.getItem(key) === "1") setArmed(true);
    } catch {
      // Unreadable storage: unarmed until this mount sees the event.
    }
    const arm = () => {
      setArmed(true);
      try {
        window.sessionStorage.setItem(key, "1");
      } catch {
        // The in-memory flag still holds for this mount.
      }
    };
    window.addEventListener("match-created", arm);
    return () => window.removeEventListener("match-created", arm);
  }, [viewerId]);

  return armed;
}
