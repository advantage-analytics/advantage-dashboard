"use client";

import {
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import Image from "next/image";
import Link from "next/link";
import {
  ArrowRight,
  Check,
  Link2,
  Mail,
  Share2,
  type LucideIcon,
} from "lucide-react";
import { useMatchData } from "@/components/dashboard/matches/match-data-provider";
import { HeadToHeadCard } from "@/components/dashboard/matches/match-detail/head-to-head-card";
import { MatchReportProvider } from "@/components/dashboard/matches/match-detail/match-report-context";
import { PerformanceTrackerChart } from "@/components/dashboard/matches/match-detail/performance-tracker-chart";
import { shortMonthDate } from "@/components/dashboard/matches/match-detail/format-clock";
import { PendingFact } from "@/components/dashboard/matches/match-detail/pending-fact";
import { VerifiedFact } from "@/components/dashboard/matches/match-detail/verified-fact";
import { MatchReportInsight } from "@/components/dashboard/matches/match-detail/report-insight-card";
import { MatchReportScoreboard } from "@/components/dashboard/matches/match-detail/report-scoreboard";
import {
  skipDeadAction,
  type SkipDeadMemo,
} from "@/components/dashboard/matches/match-detail/film/film-sequence";
import {
  filmStops,
  type FilmClock,
} from "@/components/dashboard/matches/match-detail/film/film-timeline";
import { SharedByFooter } from "@/components/public/shared-by-footer";
import type { SharedBy } from "@/lib/data/match-share-server";
import { sharedMatchPair } from "@/lib/data/match-share-format";
import { surname } from "@/lib/data/match-utils";
import type { BandSettings } from "@/lib/data/viz-bands";
import { track, type ShareMethod } from "@/lib/analytics";
import { DialogClose } from "@/components/dashboard/shared/dialog-close";
import { advButton } from "@/lib/ui/adv-button";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";
import { useNarrowViewport, usePhoneDevice } from "@/hooks/use-phone-device";
import { cn } from "@/lib/utils";

/**
 * A shared match report on a phone (`/m/[token]`), in place of the
 * "Built for the bigger screen" notice `MobileGate` used to show there.
 *
 * The report's rail and pane sit side by side at every width, so a phone
 * cannot have the desktop report. This page's job is to get the link onto a
 * laptop or tablet (design canvas "Shared Match on a Phone", 9A and 11E):
 * the match video, then who won as a headline with the round and event under
 * it, the scoreboard and the rest of the facts, so the reader knows what they
 * were sent; and one action at the foot, "View this match". It opens a sheet
 * that says why the full report wants a bigger screen and offers three ways
 * there as three tiles — their own mail app with the link already in it, the
 * phone's share sheet (AirDrop, Messages), and a copy of the link. Anyone who would rather stay
 * on the phone takes "Keep reading on this phone", which closes the sheet and
 * opens the part of the report a phone can read: the Advantage Intelligence
 * summary, the performance tracker and the head to head, drawn by the
 * report's own components.
 *
 * It covers the page on exactly the devices the gate covered — a phone at any
 * width (`usePhoneDevice`, so a phone in landscape or in desktop-site mode
 * too) and any viewport under `md` — and is CSS-hidden everywhere else, so a
 * tablet and a laptop keep the full report with nothing here in their way.
 *
 * It mounts its own `MatchReportProvider` over the page's, with no video
 * and no view to switch to, so nothing on it offers "watch in Video": the
 * Video tab it would open sits underneath, out of sight. That provider also
 * sends no `match_viewed`; the page's own already did.
 */

export interface SharedPhoneReportProps {
  matchId: string;
  summary: string | null;
  isDerived: boolean;
  statsPublished: boolean;
  bandSettings: BandSettings;
  sharedBy: SharedBy | null;
  includesVisualizations: boolean;
  /** Who the score names the winner (`sharedMatchWinner`), for the headline. */
  winner: "player1" | "player2" | null;
  /** The signed match video, when the link carries one. */
  video: { url: string; poster: string | null; clock: FilmClock } | null;
}

/**
 * Why the full report wants a bigger screen, naming only what this link
 * carries: "The court maps and all 167 points on video need a bigger screen."
 */
export function biggerScreenReason(parts: {
  visualizations: boolean;
  videoPoints: number | null;
}): string {
  const video =
    parts.videoPoints !== null
      ? `all ${parts.videoPoints} points on video`
      : null;
  if (parts.visualizations && video)
    return `The court maps and ${video} need a bigger screen.`;
  if (parts.visualizations)
    return "The court maps and every statistic need a bigger screen.";
  if (video)
    return `${video.charAt(0).toUpperCase()}${video.slice(1)} need a bigger screen.`;
  return "Every statistic, side by side, needs a bigger screen.";
}

export function SharedPhoneReport({
  matchId,
  summary,
  isDerived,
  statsPublished,
  bandSettings,
  sharedBy,
  includesVisualizations,
  winner,
  video,
}: SharedPhoneReportProps) {
  const isPhone = usePhoneDevice();
  const isNarrow = useNarrowViewport();
  const { points } = useMatchData();
  const shown = isPhone || isNarrow;
  const [reading, setReading] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const readingRef = useRef<HTMLDivElement>(null);

  // The page under this one scrolls on its own; while this covers it, it
  // must not (a flick at the top would otherwise scroll the report beneath).
  useEffect(() => {
    if (!shown) return;
    const previous = document.documentElement.style.overflow;
    document.documentElement.style.overflow = "hidden";
    return () => {
      document.documentElement.style.overflow = previous;
    };
  }, [shown]);

  // Opening the phone report moves focus to it, so a screen reader lands on
  // what just appeared rather than on a button that is gone.
  useEffect(() => {
    if (reading) readingRef.current?.focus({ preventScroll: true });
  }, [reading]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Match report"
      data-testid="shared-phone-report"
      className={cn(
        "fixed inset-0 z-[100] flex flex-col bg-[var(--surface-card)]",
        !isPhone && "md:hidden",
      )}
    >
      <PhoneHeader />
      <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {video && (
          // Inset to the cards' gutter and radius, with the cards' own gap
          // under the header: one column of surfaces, the film the first.
          <div className="px-3 pt-4">
            <PhoneFilm matchId={matchId} video={video} />
          </div>
        )}
        <MatchReportProvider
          matchId={matchId}
          summary={summary}
          isDerived={isDerived}
          statsPublished={statsPublished}
          hasPlayableVideo={false}
          savedViews={[]}
          workspaceRole="player"
          workspaceKind="personal"
          workspaceName=""
          bandSettings={bandSettings}
          views={["statistics"]}
          canEditBands={false}
          unit="ft"
          defaultView="statistics"
          readOnly
          recordView={false}
        >
          {/* Who won, then the score as its evidence, then the day, court
              and verification. All line up with the scoreboard's own text,
              25px in (its 12px gutter plus the 13px it pads its rows by). */}
          <PhoneHeadline winner={winner} />
          {/* The rail scoreboard draws its own hairline, 12px short of
              each edge, for the desktop rail's view switcher under it. Here
              the divider belongs to the facts and lines up with the text, so
              the scoreboard's is dropped (design 14C). */}
          <div className="[&_.border-b]:border-b-0">
            <MatchReportScoreboard />
          </div>
          <div className="px-[25px] pb-6">
            <PhoneFacts />
          </div>
          {reading && (
            <div
              ref={readingRef}
              tabIndex={-1}
              aria-label="Match report on this phone"
              className="flex flex-col gap-4 border-t border-[var(--border-hairline)] px-3 py-5 outline-none"
            >
              {points.length > 0 && (
                <>
                  <MatchReportInsight />
                  <PerformanceTrackerChart />
                  {statsPublished && <HeadToHeadCard nameWidths="own" />}
                </>
              )}
            </div>
          )}
        </MatchReportProvider>
        {reading && (
          <>
            <SharedByFooter
              sharedBy={sharedBy}
              includesVisualizations={includesVisualizations}
              includesVideo={video !== null}
            />
            <Link
              href="/sign-up"
              className={cn(
                TEXT_ACTION_CLASS,
                "mx-5 mb-6 inline-flex items-center gap-1 touch:hit-area",
              )}
            >
              Advantage for your matches
              <ArrowRight
                className="size-3"
                strokeWidth={1.7}
                aria-hidden="true"
              />
            </Link>
          </>
        )}
      </div>
      <div className="shrink-0 border-t border-[var(--border-hairline)] bg-[var(--surface-card)] px-5 pt-3 pb-[max(16px,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          className={cn(advButton("primary", "lg"), "w-full")}
        >
          View this match
        </button>
      </div>
      <HandoffSheet
        open={sheetOpen}
        onOpenChange={setSheetOpen}
        matchId={matchId}
        reason={biggerScreenReason({
          visualizations: includesVisualizations,
          videoPoints: video && points.length > 0 ? points.length : null,
        })}
        reading={reading}
        onKeepReading={() => {
          setSheetOpen(false);
          setReading(true);
        }}
      />
    </div>
  );
}

/**
 * The sheet "View this match" opens (design 11E): why the full report wants a
 * bigger screen, then the three ways there as three tiles, then the way to
 * stay. Radix's dialog, so focus is held inside it, Esc and a tap on the wash
 * close it, and focus goes back to the button. It rises from the foot of the
 * screen over the phone page's own cover (`z-[110]`); the grab bar at its top
 * is a real one: a downward swipe that starts on the sheet's head closes it.
 */
function HandoffSheet({
  open,
  onOpenChange,
  matchId,
  reason,
  reading,
  onKeepReading,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  matchId: string;
  reason: string;
  /** The phone report is already open: no need to offer it. */
  reading: boolean;
  onKeepReading: () => void;
}) {
  const swipeFrom = useRef<number | null>(null);
  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-[110] touch-none bg-black/20 data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0 motion-reduce:animate-none" />
        <DialogPrimitive.Content
          aria-describedby={undefined}
          // "Keep reading" closes the sheet to open the report: focus goes
          // to the report (the page's effect), not back to the button.
          onCloseAutoFocus={(event) => {
            if (reading) event.preventDefault();
          }}
          className="fixed inset-x-0 bottom-0 z-[110] flex max-h-[90dvh] flex-col overflow-y-auto rounded-t-[var(--radius-card)] bg-[var(--surface-card)] px-5 pb-[max(24px,env(safe-area-inset-bottom))] shadow-[var(--shadow-dropdown)] duration-[var(--duration-enter)] outline-none data-[state=closed]:animate-out data-[state=closed]:slide-out-to-bottom data-[state=open]:animate-in data-[state=open]:slide-in-from-bottom motion-reduce:animate-none"
        >
          <div
            onPointerDown={(event) => {
              swipeFrom.current = event.clientY;
            }}
            onPointerUp={(event) => {
              const from = swipeFrom.current;
              swipeFrom.current = null;
              if (from !== null && event.clientY - from > 60)
                onOpenChange(false);
            }}
            className="touch-none"
          >
            <div className="flex justify-center pt-2 pb-2" aria-hidden="true">
              <span className="h-1 w-9 rounded-full bg-[var(--ink-200)]" />
            </div>
            <div className="flex items-start gap-3 pt-1">
              <div className="min-w-0 flex-1">
                <DialogPrimitive.Title className="text-title">
                  Open this match on a laptop or tablet
                </DialogPrimitive.Title>
                <p className="text-body-sm mt-1">{reason}</p>
              </div>
              <DialogClose className="-mr-1.5 flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-[var(--ink-500)] transition-colors duration-200 hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)] touch:hit-area" />
            </div>
          </div>
          <div className="pt-5">
            <Handoff matchId={matchId} />
          </div>
          {!reading && (
            <div className="mt-5 border-t border-[var(--border-hairline)] pt-4 text-center">
              <button
                type="button"
                onClick={onKeepReading}
                className={cn(TEXT_ACTION_CLASS, "touch:hit-area")}
              >
                Keep reading on this phone
              </button>
            </div>
          )}
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * Who won, as the page's headline (design 9A): "Mosejczuk def. Exsted", the
 * same words the desktop header and the link's preview card use, from the raw
 * score (`sharedMatchPair`), so an unfinished or unscored match reads
 * "Exsted vs Mosejczuk" and never claims a winner. Under it, the round and
 * the event ("Quarterfinal, ITA Men's All-American Championships"); a
 * practice set reads "Practice".
 */
function PhoneHeadline({ winner }: { winner: "player1" | "player2" | null }) {
  const { match } = useMatchData();
  const event = match.isPractice ? "Practice" : match.tournamentName;
  const context = [match.isPractice ? null : match.round, event]
    .filter((part): part is string => Boolean(part && part.trim()))
    .join(", ");
  return (
    <div className="px-[25px] pt-5">
      <h1 className="text-title-lg">
        {sharedMatchPair(
          surname(match.player1.name),
          surname(match.player2.name),
          winner,
        )}
      </h1>
      {context && <p className="text-body mt-1">{context}</p>}
    </div>
  );
}

/**
 * Under the scoreboard: the day and the court, then whether Advantage
 * verified it, on one line that wraps whole. The round and event are the
 * headline's; the point and game counts are the scoreboard caption's. No
 * icons: the desktop facts line (`MatchReportFacts`) needs them to tell five
 * facts apart in one row, while here the words say what they are.
 */
function PhoneFacts() {
  const { match } = useMatchData();
  const details = [
    match.date ? shortMonthDate(match.date) : null,
    match.courtType,
  ].filter((part): part is string => Boolean(part && part.trim()));

  if (details.length === 0 && !match.verification && !match.verificationPending)
    return null;
  return (
    <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-[var(--border-hairline)] pt-4">
      {details.length > 0 && (
        <span
          className="text-micro tabular"
          style={{ color: "var(--ink-700)" }}
        >
          {details.join(" · ")}
        </span>
      )}
      {match.verification ? (
        <VerifiedFact
          matchId={match.id}
          verification={match.verification}
          canReport={false}
        />
      ) : match.verificationPending ? (
        <PendingFact />
      ) : null}
    </div>
  );
}

/** `PublicReportHeader`'s bar, without the crumb a phone has no room for. */
function PhoneHeader() {
  return (
    <header className="flex h-[var(--header-h)] shrink-0 items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--surface-card)] px-5">
      <Link href="/login" aria-label="Advantage" className="flex items-center">
        <Image
          src="/logos/logo4.svg"
          alt="Advantage"
          width={105}
          height={18}
          style={{ width: 105, height: 18 }}
          priority
        />
      </Link>
      <Link
        href="/login"
        className="text-[12px] text-[var(--ink-600)] transition-colors duration-200 hover:text-[var(--ink-900)] touch:hit-area"
      >
        Sign in
      </Link>
    </header>
  );
}

/**
 * The three ways to a bigger screen. Mail opens the reader's own mail app
 * with the link in it, addressed to nobody, so they send it to themselves;
 * Advantage sends nothing. Share is the phone's own sheet and is left out
 * where there is none. Copy puts the link on the clipboard.
 */
/** Neither value changes while the page is open. */
function noSubscribe(): () => void {
  return () => {};
}

function Handoff({ matchId }: { matchId: string }) {
  // Read in the browser only: the server renders no share row and no link,
  // and the sheet is never open on the first render anyway.
  const canShare = useSyncExternalStore(
    noSubscribe,
    () => typeof navigator.share === "function",
    () => false,
  );
  const url = useSyncExternalStore(
    noSubscribe,
    () => window.location.href,
    () => "",
  );
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!copied) return;
    const timer = window.setTimeout(() => setCopied(false), 2400);
    return () => window.clearTimeout(timer);
  }, [copied]);

  const sent = (method: ShareMethod) =>
    track("match_shared", { match_id: matchId, method });

  const mailto = url
    ? `mailto:?subject=${encodeURIComponent(
        document.title,
      )}&body=${encodeURIComponent(`Open this on a laptop or tablet:\n${url}`)}`
    : undefined;

  const share = async () => {
    try {
      await navigator.share({ title: document.title, url });
      sent("native_share");
    } catch {
      // Dismissed: nothing was shared and nothing needs saying.
    }
  };

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(url);
      setCopied(true);
      sent("copy_link");
    } catch {
      // No clipboard: the address bar still has the link.
    }
  };

  return (
    <div className={cn("grid gap-2", canShare ? "grid-cols-3" : "grid-cols-2")}>
      <Tile
        href={mailto}
        onClick={() => sent("email")}
        icon={Mail}
        label="Email me"
        primary
      />
      {canShare && <Tile onClick={share} icon={Share2} label="Share" />}
      <Tile
        onClick={copy}
        icon={copied ? Check : Link2}
        label={copied ? "Copied" : "Copy link"}
      />
      <span role="status" className="sr-only">
        {copied ? "Link copied" : ""}
      </span>
    </div>
  );
}

/**
 * One of the sheet's equal targets: an icon over its word, 88px tall so a
 * thumb cannot miss. The email tile is the sheet's one blue, as `advButton`'s
 * primary; the others are its outline.
 */
function Tile({
  href,
  onClick,
  icon: Icon,
  label,
  primary = false,
}: {
  /** A link instead of a button (the mail app). */
  href?: string;
  onClick: () => void;
  icon: LucideIcon;
  label: string;
  primary?: boolean;
}) {
  const className = cn(
    "flex min-h-[88px] cursor-pointer flex-col items-center justify-center gap-2 rounded-[var(--radius-dropdown)] border px-2 text-[13px] font-medium",
    "[transition:background-color_var(--duration-hover),transform_80ms_ease-out] active:scale-[0.97] motion-reduce:active:scale-100",
    primary
      ? "focus-filled border-transparent bg-[var(--blue)] text-white shadow-[var(--shadow-cta-glow)] hover:bg-[var(--blue-hover)]"
      : "border-[var(--border-field)] bg-[var(--surface-card)] text-[var(--ink-700)] hover:bg-[var(--surface-subtle)]",
  );
  const content = (
    <>
      <Icon className="size-5" strokeWidth={1.5} aria-hidden="true" />
      {label}
    </>
  );
  return href !== undefined ? (
    <a href={href} onClick={onClick} className={className}>
      {content}
    </a>
  ) : (
    <button type="button" onClick={onClick} className={className}>
      {content}
    </button>
  );
}

/**
 * The match video, with dead time skipped: while it plays it runs point to
 * point, jumping the gaps between rallies and pausing after the last one,
 * by the film room's own rule (`skipDeadAction`) over the same windows
 * (`filmStops`). Always on here; the phone has no Skip dead time toggle. A
 * paused scrub into the dead time is left where it is, as in the room.
 */
function PhoneFilm({
  matchId,
  video,
}: {
  matchId: string;
  video: { url: string; poster: string | null; clock: FilmClock };
}) {
  const { points } = useMatchData();
  const stops = useMemo(
    () => filmStops(points, video.clock),
    [points, video.clock],
  );
  const memo = useRef<SkipDeadMemo>({ inside: null, lastJump: null });

  const skip = (film: HTMLVideoElement) => {
    if (film.paused || stops.length === 0) return;
    const action = skipDeadAction(stops, film.currentTime, memo.current);
    if (action?.kind === "seek") film.currentTime = action.to;
    else if (action?.kind === "pause") film.pause();
  };

  return (
    <video
      src={video.url}
      poster={video.poster ?? undefined}
      controls
      playsInline
      preload="none"
      aria-label="Match video"
      onPlay={(event) => {
        track("video_played", {
          match_id: matchId,
          position_sec: Math.round(event.currentTarget.currentTime),
        });
        skip(event.currentTarget);
      }}
      onTimeUpdate={(event) => skip(event.currentTarget)}
      data-testid="shared-phone-film"
      className="focus-on-dark block aspect-video w-full rounded-[var(--radius-card)] bg-[var(--ink-900)] object-contain"
    />
  );
}
