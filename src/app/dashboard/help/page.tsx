import Image from "next/image";
import Link from "next/link";
import { Check, Eye, EyeOff, Minus, UserCheck } from "lucide-react";
import { HelpToc } from "./help-toc";
import { KeyChips } from "@/components/ui/kbd";
import { ANALYSIS_LABEL } from "@/lib/data/match-analysis";
import { AnalysisStatusLine } from "@/components/dashboard/shared/analysis-status-line";
import type { StepState } from "@/components/dashboard/shared/vertical-steps";
import {
  EXPORT_GUIDE_URL,
  MCP_GUIDE_URL,
  SUPPORT_EMAIL,
} from "@/lib/constants";
import {
  MAX_VIDEO_SIZE_BYTES,
  PILOT_INDIVIDUAL_MONTHLY_CAP_HOURS,
  formatPilotEnd,
  getMonthlyCapHours,
} from "@/lib/services/splitstep/config";
import {
  CREDIT_PACKS,
  CREDIT_VALIDITY_MONTHS,
  PLAN_HREF,
  packPerHour,
} from "@/lib/services/credits/packs";
import {
  AI_EXTRA_HOUR_PRICE,
  CODE_DISCOUNT_MONTHS,
  CODE_DISCOUNT_PERCENT,
  EXTRA_HOUR_VALIDITY_MONTHS,
  FREE_MATCH_HOURS,
  INVITE_REWARDS_PER_YEAR,
  INVITE_REWARD_HOURS,
  VERIFIED_HOUR_PRICE,
  VERIFY_HOUR_PRICE,
  VERIFY_MIN_HOURS,
  personalPlan,
  plansBeginMonth,
  plansHaveBegun,
  plansOnSale,
  usd,
} from "@/lib/billing/plans";
import { TEXT_LINK_CLASS } from "@/lib/ui/text-action";

export const metadata = { title: "Help center" };

const SWINGVISION_TROUBLESHOOTING_URL =
  "https://support.swingvision.com/hc/en-us/articles/360058475731";

/**
 * The help centre.
 *
 * Round 4 gives it the shape of the settings pages beside it — sticky rail on
 * the left, one 660px column of content — and two topics it never had:
 * "Getting started" (there are two ways a match gets in, and nothing said so)
 * and "Teams" (the privacy question a player asks first).
 *
 * Every status name and shortcut here is read from the app's own vocabulary
 * rather than retyped. A help page that describes a key binding the app does
 * not have is worse than no help page — it was claiming ⌘B toggled the sidebar,
 * which has been ⌘\ since the rail took the toggle over.
 */

const topicHeadingClass = "text-title-lg";
const blockLabelClass = "text-[12px] font-medium text-[var(--ink-900)]";
const proseClass = "text-[12px] leading-[1.65] text-[var(--ink-700)]";
const linkClass = TEXT_LINK_CLASS;
const blockDividerClass = "border-t border-[var(--border-hairline)] pt-[22px]";

// Anchor offset accounts for the 44px sticky dashboard header and breathing room.
const sectionScrollMt = "scroll-mt-[88px] lg:scroll-mt-[72px]";

/**
 * The statuses a video passes through, named by the app rather than retyped.
 *
 * Read out of `ANALYSIS_LABEL`, so renaming a status renames it here too. Not
 * called `PIPELINE_STAGES` on purpose — `match-analysis.ts` exports a constant
 * by that name and it is a different thing: the weighted segments of the
 * progress bar, four of them, sized by how long each takes.
 */
const ANALYSIS_JOURNEY: { label: string; mark: StepState }[] = [
  { label: ANALYSIS_LABEL.uploading, mark: "now" },
  { label: ANALYSIS_LABEL.queued, mark: "wait" },
  // `processing` and `deriving` share the word "Analyzing", so one row.
  { label: ANALYSIS_LABEL.processing, mark: "now" },
  { label: ANALYSIS_LABEL.completed, mark: "done" },
];

/** The vendor's upload cap, in the whole gigabytes the film empty state prints. */
const MAX_VIDEO_GB = Math.round(MAX_VIDEO_SIZE_BYTES / 1_000_000_000);

const INTELLIGENCE_REQUIREMENTS = [
  "Singles only",
  "1080p or higher",
  "30 fps or higher",
  `Under ${MAX_VIDEO_GB} GB`,
  "Trim covers complete games",
];

const TEAM_VISIBILITY: {
  icon: typeof Eye;
  title: string;
  detail: string;
}[] = [
  {
    icon: Eye,
    title: "Matches uploaded in the team workspace",
    detail:
      "Visible to coaches, staff and teammates, unless staff hide a match, or its statistics, from players. Scouting film is only for the owner, coaches and staff.",
  },
  {
    icon: EyeOff,
    title: "Matches uploaded in your personal workspace",
    detail:
      "Private, and never visible to your team. To show one to someone, make a public link from Share.",
  },
  {
    icon: UserCheck,
    title: "Your profile as your coach sees it",
    detail:
      "A read-only mirror of your team matches — no separate coach-only scoring.",
  },
];

type Shortcut = { keys: string[]; action: string; note?: string };
type ShortcutGroup = { label: string; items: Shortcut[] };

const SHORTCUT_GROUPS: ShortcutGroup[] = [
  {
    label: "Global",
    items: [
      { keys: ["⌘", "K"], action: "Open the search command palette" },
      {
        keys: ["⌘", "\\"],
        // The rail owns the toggle now, and so does this binding. This entry
        // said ⌘B for as long as the toggle lived in the header.
        action: "Pin or unpin the sidebar",
      },
      { keys: ["esc"], action: "Close the active modal, dropdown, or palette" },
      {
        keys: ["↑", "↓"],
        action: "Step through rows in an open drawer",
        note: "Matches and Opponents.",
      },
    ],
  },
  {
    label: "Match page",
    items: [
      { keys: ["⇧", "⌘", "L"], action: "Share the match" },
      {
        keys: ["space"],
        action: "Play or pause the film",
        note: "On the Video tab.",
      },
      {
        keys: ["←", "→"],
        action: "Previous or next point",
        note: "On the Video tab.",
      },
      {
        keys: ["⇧", "←", "→"],
        action: "Back or forward 5 seconds",
        note: "On the Video tab.",
      },
      {
        keys: ["D"],
        action: "Skip dead time on or off",
        note: "On the Video tab.",
      },
      {
        keys: ["L"],
        action: "Loop this point",
        note: "On the Video tab.",
      },
      {
        keys: ["M"],
        action: "Sound on or off",
        note: "On the Video tab.",
      },
      {
        keys: ["<", ">"],
        action: "Slower or faster",
        note: "On the Video tab.",
      },
      {
        keys: ["S"],
        action: "Show saved points only",
        note: "On the Video tab.",
      },
    ],
  },
  {
    label: "Ask",
    items: [{ keys: ["⇧", "⌘", "O"], action: "Start a new question" }],
  },
  {
    label: "Settings",
    items: [{ keys: ["⌘", "S"], action: "Save changes on a settings page" }],
  },
];

type GlossaryEntry = { term: string; definition: string };
type GlossaryGroup = { id: string; label: string; entries: GlossaryEntry[] };

const GLOSSARY: GlossaryGroup[] = [
  {
    id: "glossary-serve",
    label: "Serve",
    entries: [
      {
        term: "First Serve %",
        definition: "Percentage of first serves that land in the service box.",
      },
      {
        term: "Ace",
        definition:
          "An unreturnable serve — the opponent does not make contact with the ball.",
      },
      {
        term: "Double Fault",
        definition:
          "Two consecutive serve faults; the receiver wins the point.",
      },
      {
        term: "Serve Zones · Wide / Body / T",
        definition:
          "The service box is split into three placement zones: Wide (outer third), Body (middle third), and T (center stripe near the T-line).",
      },
      {
        term: "Spin · Flat / Slice / Kick",
        definition:
          "Serve spin classification. Flat is minimal spin, Slice curves laterally, and Kick uses topspin to bounce high.",
      },
    ],
  },
  {
    id: "glossary-return",
    label: "Return",
    entries: [
      {
        term: "Return Stroke",
        definition: "Forehand or backhand return of serve.",
      },
      {
        term: "Return Direction",
        definition:
          "Where the return lands: Cross-court, Down the Line, or Middle.",
      },
      {
        term: "Contact Position",
        definition:
          "Where the returner makes contact relative to the baseline: Inside (inside the court), Middle (on the baseline), or Deep (behind the baseline).",
      },
    ],
  },
  {
    id: "glossary-rally",
    label: "Rally",
    entries: [
      {
        term: "Short Rally",
        definition:
          "Rallies of 0–4 shots — typically decided by serve or return.",
      },
      {
        term: "Medium Rally",
        definition: "Rallies of 5–8 shots — neutral baseline exchanges.",
      },
      {
        term: "Long Rally",
        definition:
          "Rallies of 9+ shots — endurance and shot tolerance points.",
      },
    ],
  },
  {
    id: "glossary-outcomes",
    label: "Outcomes",
    entries: [
      {
        term: "Winner",
        definition: "A shot the opponent cannot reach or return into play.",
      },
      {
        term: "Unforced Error",
        definition: "A mistake made without direct pressure from the opponent.",
      },
      {
        term: "Break Point",
        definition: "A point on which the returner can win the service game.",
      },
      {
        term: "Service Games Won %",
        definition: "Percentage of games held while serving.",
      },
      {
        term: "Break Points Saved %",
        definition:
          "Percentage of break points successfully defended on serve.",
      },
      {
        term: "Break Points Converted %",
        definition: "Percentage of break points won while returning.",
      },
      {
        term: "Net Point Attempts",
        definition:
          "Points where a player came forward: a volley, an overhead from up the court, or any rally shot from inside the service line.",
      },
      {
        term: "Net Points Won %",
        definition: "Percentage of net point attempts the player won.",
      },
      {
        term: "Total Points Won %",
        definition: "Overall percentage of points won across the match.",
      },
    ],
  },
];

export default function HelpCenterPage() {
  return (
    <div className="min-h-dvh w-full flex-1 bg-[var(--surface-card)]">
      {/* Same centred container as the settings pages — see the note in
          settings/layout.tsx. Help's rail is 200px, so the block is ~908px and
          fits the same 960px measure. */}
      <div className="mx-auto flex w-full max-w-[1032px] flex-col gap-9 px-6 py-8 sm:px-8 sm:py-10">
        <header id="top" className={`flex flex-col gap-3 ${sectionScrollMt}`}>
          <p className="eyebrow">Help</p>
          <h1 className="text-display">Help center</h1>
          <p className="text-body-sm max-w-[520px]">
            Short answers, real definitions, and a person at the end:{" "}
            <a
              href={`mailto:${SUPPORT_EMAIL}?subject=Help%20Center%20question`}
              className={linkClass}
            >
              {SUPPORT_EMAIL}
            </a>
            .
          </p>
        </header>

        <div className="flex flex-col items-start gap-12 lg:flex-row">
          <HelpToc />

          <article className="flex max-w-[660px] min-w-0 flex-1 flex-col gap-14">
            {/* ══════════ Getting started — two sources ══════════ */}
            <section
              id="getting-started"
              className={`flex flex-col gap-[26px] ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>
                Getting started — two sources
              </h2>
              <p className={`${proseClass} max-w-[560px]`}>
                A match gets into Advantage one of two ways. Both end in the
                same library and the same report — pick by what you have, not by
                which is “better”.
              </p>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <SourceCard
                  title="You have video"
                  body="Advantage Intelligence tracks every shot from your own footage. Singles, 1080p+, 30fps+."
                  cost="Costs analysis hours · Takes time · Richest report"
                />
                <SourceCard
                  title="You have a SwingVision export"
                  body="Drop the .xlsx. Stats appear as soon as it parses. Singles only."
                  cost="No hours used · Instant · No video"
                />
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>What you get either way</span>
                <div className="flex flex-col">
                  <FeatureRow>
                    Serve, return, rally and break-point breakdowns
                  </FeatureRow>
                  <FeatureRow>Trends across your matches on Home</FeatureRow>
                  <FeatureRow>
                    Your record against everyone you play, on Opponents
                  </FeatureRow>
                  <FeatureRow>
                    Every point as a video clip, on a match sent as video
                  </FeatureRow>
                </div>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>
                  If you manage a junior&apos;s account
                </span>
                <p className={proseClass}>
                  Your personal workspace is about your junior. A new match
                  names them as the player. When you trim the video, the wizard
                  asks whether they are at the top or bottom of the frame:
                  answer for the first frame you keep, not the start of the
                  match.
                </p>
              </div>

              <div
                className={`${blockDividerClass} flex flex-wrap items-center gap-4`}
              >
                <Link
                  href="/dashboard/matches/new"
                  className={`text-[12px] font-medium ${linkClass}`}
                >
                  Upload your first match →
                </Link>
                <Link
                  href="/dashboard/matches/sample"
                  className={`text-[12px] font-medium ${linkClass}`}
                >
                  See a sample report
                </Link>
              </div>
            </section>

            {/* ══════════ Advantage Intelligence ══════════ */}
            <section
              id="advantage-intelligence"
              className={`flex flex-col gap-[26px] ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>Advantage Intelligence</h2>

              <div className="flex flex-col gap-2.5">
                <span className={blockLabelClass}>What it needs</span>
                <div className="flex flex-wrap gap-1.5">
                  {INTELLIGENCE_REQUIREMENTS.map((requirement) => (
                    <span
                      key={requirement}
                      className="rounded-full bg-[var(--surface-subtle)] px-2.5 py-[3px] text-[11px] text-[var(--ink-700)]"
                    >
                      {requirement}
                    </span>
                  ))}
                </div>
                <p className={proseClass}>
                  Files are checked when you pick them — a 720p video is
                  rejected before a single byte uploads, with the fix spelled
                  out. Doubles lines record a score only. Getting the file off a
                  phone or court camera is covered step by step in the{" "}
                  <a
                    href={EXPORT_GUIDE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={linkClass}
                  >
                    export guide
                  </a>
                  .
                </p>
              </div>

              {/* Numbered the same as the export guide's iPhone steps, and the
                  screenshots are the same iOS 26 captures. Formats stays on
                  High Efficiency: Most Compatible doubles the file (about 130
                  MB a minute at 1080p30 against 60), so a full match would go
                  over the size limit. */}
              <div className={`${blockDividerClass} flex flex-col gap-4`}>
                <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
                  <span className={blockLabelClass}>Recording on iPhone</span>
                  <span className="text-[12px] text-[var(--ink-600)]">
                    Settings › Camera › Record Video · Set once
                  </span>
                </div>
                <div className="flex flex-col gap-4">
                  <Step number="01" title="1080p HD at 30 fps">
                    The default. 60 fps follows fast exchanges better, where
                    your iPhone lists it.
                  </Step>
                  <Step number="02" title="HDR Video off">
                    It&rsquo;s on by default, and HDR colour can&rsquo;t survive
                    the conversion before upload, so the saved video looks paler
                    and flatter than on your phone. Analysis isn&rsquo;t
                    affected.
                  </Step>
                  <Step number="03" title="Auto FPS off · Suggested">
                    In low light it drops 30 fps video to 24, below what the
                    analysis needs.
                  </Step>
                </div>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <figure className="flex flex-col gap-2">
                    <div className="aspect-[3/2] overflow-hidden rounded-[var(--radius-element)] border border-[var(--border-card)] bg-[var(--surface-muted)]">
                      <Image
                        src="/help/iphone-record-top.png"
                        alt="iPhone Record Video settings with 1080p HD at 30 fps selected"
                        width={603}
                        height={1311}
                        className="h-auto w-full"
                      />
                    </div>
                    <figcaption className="text-[11px] leading-[1.5] text-[var(--ink-600)]">
                      01 · Camera › Record Video
                    </figcaption>
                  </figure>
                  <figure className="flex flex-col gap-2">
                    <div className="aspect-[3/2] overflow-hidden rounded-[var(--radius-element)] border border-[var(--border-card)] bg-[var(--surface-muted)]">
                      {/* Margins are a share of the width, so the crop lands
                          on HDR Video and Auto FPS at any card width. */}
                      <Image
                        src="/help/iphone-record-hdr.png"
                        alt="iPhone Record Video settings further down, with HDR Video off and Auto FPS off"
                        width={603}
                        height={1311}
                        className="-mt-[106%] h-auto w-full"
                      />
                    </div>
                    <figcaption className="text-[11px] leading-[1.5] text-[var(--ink-600)]">
                      02–03 · Further down Record Video
                    </figcaption>
                  </figure>
                </div>
                <p className={proseClass}>
                  Leave Formats on High Efficiency. An HEVC or 4K video is
                  converted in this tab before it uploads; Most Compatible
                  (H.264) skips that but doubles the file, so a full match goes
                  over {MAX_VIDEO_GB} GB. If your browser can&rsquo;t convert a
                  file, it uploads as recorded and some browsers won&rsquo;t
                  play it back. Android, GoPro and PlaySight settings are in the{" "}
                  <a
                    href={EXPORT_GUIDE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={linkClass}
                  >
                    export guide
                  </a>
                  .
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>Filming for analysis</span>
                <div className="flex flex-col">
                  <FeatureRow>
                    The full court in frame, from behind the baseline
                  </FeatureRow>
                  <FeatureRow>The whole match, changeovers and all</FeatureRow>
                  <FeatureRow included={false}>
                    Cropping or zooming — the court lines have to stay in frame
                  </FeatureRow>
                  <FeatureRow included={false}>
                    Highlight reels or SwingVision video exports — patterns live
                    in the full run of points
                  </FeatureRow>
                </div>
                <p className={proseClass}>
                  Audio is ignored, so there is nothing to clean up there.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>
                  If your file is over {MAX_VIDEO_GB} GB
                </span>
                <p className={proseClass}>
                  When your browser can, it&rsquo;s compressed in this tab
                  before it uploads, at the same resolution and frame rate —
                  keep the tab open, since a full match takes a while. When it
                  can&rsquo;t, the wizard says so as you pick the file. Then
                  trim it to complete games (Photos on iPhone, Mac and Windows
                  can, without lowering its resolution), or shrink it with a
                  free tool like HandBrake: keep the resolution, pick a constant
                  frame rate and export MP4 (H.264). If neither works, write to{" "}
                  <a
                    href={`mailto:${SUPPORT_EMAIL}?subject=Large%20match%20file`}
                    className={linkClass}
                  >
                    {SUPPORT_EMAIL}
                  </a>{" "}
                  and we&rsquo;ll sort it out with you.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>After you submit</span>
                {/* The tables' own mark + word (`AnalysisStatusLine`), so this
                    legend reads exactly as the Matches and Roster cells do. */}
                <ol className="flex flex-wrap items-center gap-2.5">
                  {ANALYSIS_JOURNEY.map((stage, index) => (
                    <li key={stage.label} className="flex items-center gap-2.5">
                      <AnalysisStatusLine mark={stage.mark}>
                        {stage.label}
                      </AnalysisStatusLine>
                      {index < ANALYSIS_JOURNEY.length - 1 && (
                        <span
                          aria-hidden="true"
                          className="text-[11px] text-[var(--ink-300)]"
                        >
                          →
                        </span>
                      )}
                    </li>
                  ))}
                </ol>
                <p className={proseClass}>
                  There is no fixed turnaround. Close the tab once the upload
                  finishes — we email you when it is analyzed and at any
                  failure. The video is watchable the moment it is processed,
                  even while stats are finalizing.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>Changing your mind</span>
                <p className={proseClass}>
                  The wizard saves a draft as you go — pick it up from the
                  Matches list with Continue. A queued analysis can be cancelled
                  from the match page until it starts; the video stays saved and
                  you can send it again. Fixing the score with Edit match on an
                  analyzed match offers Save and rebuild, which checks the
                  analysis against the new score, so its statistics can change.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>Video hours</span>
                {plansHaveBegun() ? (
                  // From January 1, 2027: the plans' own figures, from the
                  // plan module — nothing here is typed.
                  <p className={proseClass}>
                    {personalPlan("player").name} includes{" "}
                    {personalPlan("player").hours} hours of AI-analyzed match
                    video a month and {personalPlan("player-pro").name}{" "}
                    {personalPlan("player-pro").hours} verified hours; on{" "}
                    {personalPlan("free").name}, your first match is free, up to{" "}
                    {FREE_MATCH_HOURS} hours. Extra hours are{" "}
                    {usd(AI_EXTRA_HOUR_PRICE)} each on{" "}
                    {personalPlan("free").name} and{" "}
                    {personalPlan("player").name}, and{" "}
                    {usd(VERIFIED_HOUR_PRICE)} on{" "}
                    {personalPlan("player-pro").name}, on{" "}
                    <Link href={PLAN_HREF} className={linkClass}>
                      Settings › Plan
                    </Link>
                    , last {EXTRA_HOUR_VALIDITY_MONTHS} months and are used
                    after your plan&apos;s hours, which don&apos;t carry over to
                    the next month. A match uses the length of its trim, taken
                    when you submit. A failed or cancelled analysis gives the
                    hours back. Team uploads draw on the team&apos;s hours,
                    never yours. What&apos;s left is on{" "}
                    <Link
                      href="/dashboard/settings/usage"
                      className={linkClass}
                    >
                      Settings › Usage
                    </Link>
                    .
                  </p>
                ) : (
                  <p className={proseClass}>
                    Each month includes {getMonthlyCapHours("individual")} free
                    hours for your personal uploads (
                    {PILOT_INDIVIDUAL_MONTHLY_CAP_HOURS} for pilot players),
                    through {formatPilotEnd()}.{" "}
                    {plansOnSale() ? (
                      // Credit packs stop selling the day plans go on sale.
                      <>
                        Past that, choose a plan on{" "}
                        <Link href={PLAN_HREF} className={linkClass}>
                          Settings › Plan
                        </Link>
                        .
                      </>
                    ) : (
                      <>
                        Past that, credit packs start at{" "}
                        {packPerHour(CREDIT_PACKS[0])} on{" "}
                        <Link href={PLAN_HREF} className={linkClass}>
                          Settings › Plan
                        </Link>{" "}
                        and last {CREDIT_VALIDITY_MONTHS} months; free hours are
                        used first.
                      </>
                    )}{" "}
                    A match uses the length of its trim, taken when you submit.
                    A failed or cancelled analysis gives the hours back. Team
                    uploads draw on the program&apos;s hours, never yours.
                    What&apos;s left is on{" "}
                    <Link
                      href="/dashboard/settings/usage"
                      className={linkClass}
                    >
                      Settings › Usage
                    </Link>
                    .
                  </p>
                )}
              </div>
            </section>

            {/* ══════════ Importing from SwingVision ══════════ */}
            <section
              id="swingvision"
              className={`flex flex-col gap-[26px] ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>Importing from SwingVision</h2>
              <p className={`${proseClass} max-w-[560px]`}>
                Exporting takes about a minute and costs no analysis hours. You
                need a SwingVision Pro account to export, and at least one
                complete match uploaded there.
              </p>

              <div className="flex flex-col gap-5">
                <Step number="01" title="Open the match you want">
                  In SwingVision, go to the match and scroll to the top section
                  of the match page.
                </Step>
                <Step number="02" title="Export the data">
                  Click{" "}
                  <strong className="font-medium text-[var(--ink-900)]">
                    Export Data
                  </strong>
                  . The file should contain six sheets:
                  <span className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1">
                    {[
                      "Settings",
                      "Shots",
                      "Points",
                      "Games",
                      "Sets",
                      "Stats",
                    ].map((sheet) => (
                      <span key={sheet} className="flex items-center gap-2">
                        <span
                          aria-hidden="true"
                          className="size-1 rounded-full bg-[var(--ink-300)]"
                        />
                        {sheet}
                      </span>
                    ))}
                  </span>
                </Step>
                <Step number="03" title="Drop the .xlsx into Advantage">
                  Start a{" "}
                  <Link href="/dashboard/matches/new" className={linkClass}>
                    new match
                  </Link>
                  , pick SwingVision, and upload the file. Stats appear as soon
                  as it parses.
                </Step>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <figure className="flex flex-col gap-2">
                  <div className="overflow-hidden rounded-[var(--radius-element)] border border-[var(--border-card)] bg-[var(--surface-muted)]">
                    <Image
                      src="/swingvision1.png"
                      alt="SwingVision match page showing the Export Data option"
                      width={505}
                      height={350}
                      className="h-auto w-full"
                    />
                  </div>
                  <figcaption className="text-[11px] leading-[1.5] text-[var(--ink-600)]">
                    Open the match you want to export.
                  </figcaption>
                </figure>
                <figure className="flex flex-col gap-2">
                  <div className="overflow-hidden rounded-[var(--radius-element)] border border-[var(--border-card)] bg-[var(--surface-muted)]">
                    <Image
                      src="/swingvision2.png"
                      alt="SwingVision export confirmation showing the included sheets"
                      width={505}
                      height={350}
                      className="h-auto w-full"
                    />
                  </div>
                  <figcaption className="text-[11px] leading-[1.5] text-[var(--ink-600)]">
                    Confirm the export and save the .xlsx file.
                  </figcaption>
                </figure>
              </div>

              <p className={`${blockDividerClass} ${proseClass}`}>
                Missing sheets or an incomplete file? Follow SwingVision&apos;s
                own{" "}
                <a
                  href={SWINGVISION_TROUBLESHOOTING_URL}
                  target="_blank"
                  rel="noopener noreferrer"
                  className={linkClass}
                >
                  troubleshooting guide
                </a>
                , then try the export again.
              </p>
            </section>

            {/* ══════════ Checking a match ══════════ */}
            <section
              id="checking"
              className={`flex flex-col gap-[26px] ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>Checking a match</h2>
              <p className={`${proseClass} max-w-[560px]`}>
                Advantage Intelligence charts every point, and it can get some
                wrong. On a match you uploaded to your personal workspace, you
                can fix them yourself: press Check match under the points on the
                Video tab, or choose it from the match&apos;s ⋯ menu.
              </p>

              <div className="flex flex-col gap-2.5">
                <span className={blockLabelClass}>How it works</span>
                <p className={proseClass}>
                  The list shows the points worth a look, each with the video
                  beside it. Answer the question on a point, or correct who won,
                  how it ended or where the ball landed. Your fixes save as you
                  go and update the statistics, and you can leave whenever you
                  want and carry on later. Finish writes a new summary from
                  them. Undo takes back everything since you opened the check.
                  The number to check is where to start, not a promise that
                  every other point is right.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>
                  Having a person check it
                </span>
                <p className={proseClass}>
                  A person at Advantage watches the video and checks every
                  point.{" "}
                  {plansOnSale() ? (
                    <>
                      Turn on Verify when you upload, or choose Get this match
                      verified from its ⋯ menu later. It costs{" "}
                      {usd(VERIFY_HOUR_PRICE)} an hour of video when your plan,
                      extra hours or free match covered the analysis, and{" "}
                      {usd(VERIFIED_HOUR_PRICE)} when nothing has, with a{" "}
                      {VERIFY_MIN_HOURS}-hour minimum. It&apos;s included on{" "}
                      {personalPlan("player-pro").name}.{" "}
                    </>
                  ) : (
                    <>
                      You can ask for it once plans begin in {plansBeginMonth()}
                      .{" "}
                    </>
                  )}
                  We email whoever uploaded the match when the check is done;
                  until then the statistics come from the automatic analysis and
                  may change. A match marked Verified by Advantage has had every
                  point checked by a person. If one still looks wrong, press the
                  flag on that point in the Video tab to tell us. That is also
                  how to report a point on a verified team match, which
                  can&apos;t be edited here.
                </p>
              </div>
            </section>

            {/* ══════════ Playlists ══════════ */}
            <section
              id="playlists"
              className={`flex flex-col gap-[26px] ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>Playlists</h2>
              <p className={`${proseClass} max-w-[560px]`}>
                A playlist is a set of points from one match that you can watch
                back to back, like every break point or the serves you want to
                work on.
              </p>

              <div className="flex flex-col gap-2.5">
                <span className={blockLabelClass}>Making one</span>
                <p className={proseClass}>
                  On a match&apos;s Video tab, press Add to playlist on a point,
                  or filter the points and add them all at once. Your playlists
                  are listed under Video, where you can rename or delete them.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>On a team</span>
                <p className={proseClass}>
                  The owner, coaches and staff make the playlists. Each one
                  stays hidden from players until you turn on the eye beside it.
                </p>
              </div>
            </section>

            {/* ══════════ Teams ══════════ */}
            <section
              id="teams"
              className={`flex flex-col gap-[26px] ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>Teams</h2>
              <p className={`${proseClass} max-w-[560px]`}>
                Joining a program adds a second workspace to your account. Your
                personal matches stay yours — the two never merge on their own.
              </p>

              <div className="flex flex-col gap-2.5">
                <span className={blockLabelClass}>
                  What the program can see
                </span>
                <div className="flex flex-col">
                  {TEAM_VISIBILITY.map((row) => {
                    const Icon = row.icon;
                    return (
                      <div
                        key={row.title}
                        className="flex items-start gap-3 border-b border-[var(--border-hairline)] py-[11px] last:border-b-0"
                      >
                        <Icon
                          className="mt-0.5 size-[13px] shrink-0 text-[var(--ink-600)]"
                          strokeWidth={1.5}
                          aria-hidden="true"
                        />
                        <div>
                          <div className="text-[12px] text-[var(--ink-900)]">
                            {row.title}
                          </div>
                          <div className="mt-0.5 text-[11px] leading-[1.5] text-[var(--ink-600)]">
                            {row.detail}
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>Uploads on your behalf</span>
                <p className={proseClass}>
                  Your coach — and, if they turn it on, your teammates — can add
                  a team match for you. The match card always names who added
                  it. Team uploads draw on the program&apos;s shared hours,
                  never your personal allowance.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>Scouting film</span>
                <p className={proseClass}>
                  The owner, and any coach or staff member your team lets
                  upload, can add a match between two players from other teams:
                  choose Scouting under For when you start a new match. Players
                  never see it, and it doesn&apos;t count in any record.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>Joining</span>
                <p className={proseClass}>
                  Coaches invite you by email, or share the team&apos;s join
                  link. Depending on how the coach set it, the link lets you in
                  right away or sends a request that staff approve on the
                  Roster. A join link admits players only — staff and coaches
                  are invited by email. Nothing is shared until you press Join.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>Leaving a program</span>
                <p className={proseClass}>
                  Open the team in{" "}
                  <Link href="/dashboard/settings/teams" className={linkClass}>
                    Settings › Teams
                  </Link>{" "}
                  and press Leave team. Team matches stay with the program; your
                  personal library leaves with you, and the staff can invite you
                  back. The owner can&apos;t leave until they hand the team to a
                  coach or staff member with Make owner, under Staff.
                </p>
              </div>
            </section>

            {/* ══════════ Sharing a match ══════════ */}
            <section
              id="sharing"
              className={`flex flex-col gap-[26px] ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>Sharing a match</h2>
              <p className={`${proseClass} max-w-[560px]`}>
                Press Share on a match page and choose Anyone with the link: it
                makes a link anyone can open, with no sign-in. Statistics are
                always on it; Visualizations start ticked and Video starts
                clear. On a team match, only staff can add the video unless the
                program lets players.
              </p>

              <div className="flex flex-col gap-2.5">
                <span className={blockLabelClass}>Turning it off</span>
                <p className={proseClass}>
                  Set Who can open it back to Only you. The link stops working
                  for everyone who has it; turning it on again makes a new one.
                </p>
              </div>
            </section>

            {/* ══════════ Plans and billing ══════════ */}
            <section
              id="plans"
              className={`flex flex-col gap-[26px] ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>Plans and billing</h2>
              <p className={`${proseClass} max-w-[560px]`}>
                {!plansOnSale() && <>Plans begin in {plansBeginMonth()}. </>}
                Choose, change or cancel your own plan on{" "}
                <Link href={PLAN_HREF} className={linkClass}>
                  Settings › Plan
                </Link>
                . For a team&apos;s plan, write to{" "}
                <a
                  href={`mailto:${SUPPORT_EMAIL}?subject=Team%20plan`}
                  className={linkClass}
                >
                  {SUPPORT_EMAIL}
                </a>
                .
              </p>

              <div className="flex flex-col gap-2.5">
                <span className={blockLabelClass}>Changing plan</span>
                <p className={proseClass}>
                  A bigger plan, or a move to yearly, starts the same day. You
                  get credit for your old plan, based on the days or the hours
                  you have left, whichever is less. A smaller plan, or a move
                  from yearly to monthly, starts when the period you paid for
                  ends. Settings › Plan shows the changes open to you.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>Canceling</span>
                <p className={proseClass}>
                  Press Cancel plan. You keep the plan until the period you paid
                  for ends, then move to {personalPlan("free").name}. Your
                  matches, reports and extra hours stay, and you can come back
                  any time.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>Codes and invites</span>
                <p className={proseClass}>
                  A code from a coach, a creator or a friend takes{" "}
                  {CODE_DISCOUNT_PERCENT}% off your first plan for{" "}
                  {CODE_DISCOUNT_MONTHS} months, and off your first verified
                  match if the code is already on your account. It only works if
                  you haven&apos;t bought a plan or hours before. An invite link
                  adds it when you sign up; otherwise press Have a code? when
                  you choose a plan. Your own invite link is on Settings › Plan
                  in your personal workspace: you get {INVITE_REWARD_HOURS}{" "}
                  verified hours when a friend&apos;s first subscription payment
                  goes through, for up to {INVITE_REWARDS_PER_YEAR} friends in
                  any 12 months.
                </p>
              </div>
            </section>

            {/* ══════════ Ask ══════════ */}
            <section
              id="ask"
              className={`flex flex-col gap-[26px] ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>Ask</h2>
              <p className={`${proseClass} max-w-[560px]`}>
                <Link href="/dashboard/ask" className={linkClass}>
                  Ask
                </Link>{" "}
                answers questions about your own matches in plain words, with
                every number read from your statistics. In a team workspace, the
                team&apos;s Ask covers the program&apos;s matches; what you ask
                there stays private to you.
              </p>

              <div className="flex flex-col gap-2.5">
                <span className={blockLabelClass}>Your questions</span>
                <p className={proseClass}>
                  A free account has a set number of questions each month, a
                  team on a season plan shares one monthly pool, and a paid
                  player plan is unlimited, with fair use; counts reset on the
                  1st. Earlier questions stay in the rail, where you can rename,
                  pin or delete them — deleting doesn&apos;t give the question
                  back.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>A wrong answer</span>
                <p className={proseClass}>
                  Press the thumbs-down under it and say what went wrong. The
                  feedback is kept with that question and answer, even if you
                  later delete the conversation.
                </p>
              </div>
            </section>

            {/* ══════════ Using Advantage in Claude ══════════ */}
            <section
              id="claude"
              className={`flex flex-col gap-[26px] ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>
                Using Advantage in your AI app
              </h2>
              <p className={`${proseClass} max-w-[560px]`}>
                Connect your own AI app — Claude, ChatGPT, Cursor or any app
                that supports MCP — and ask about your matches there. It reads
                the same statistics Ask does, as you, and can edit a
                match&apos;s details (never the score) and start an upload
                draft.
              </p>

              <div className="flex flex-col gap-2.5">
                <span className={blockLabelClass}>Connecting</span>
                <p className={proseClass}>
                  Copy your address from{" "}
                  <Link
                    href="/dashboard/settings/connections"
                    className={linkClass}
                  >
                    Settings › Connections
                  </Link>
                  , then follow the{" "}
                  <a
                    href={MCP_GUIDE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={linkClass}
                  >
                    setup guide
                  </a>{" "}
                  for your app. You sign in to Advantage and choose Allow once;
                  the app then lists Advantage among its tools.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>What it uses</span>
                <p className={proseClass}>
                  Questions the app asks through Advantage count the same way as
                  questions you ask in Ask and appear in your Ask history. It
                  sees your matches and, for a team you belong to, that
                  team&apos;s — nothing another account could not already see.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>What it can change</span>
                <p className={proseClass}>
                  Three things, and nothing it can delete: your Ask history,
                  when it asks Advantage a question; a match&apos;s details
                  (opponent, tournament, round, date, match type, surface, or
                  the opponent&apos;s school, hand and backhand) on a match you
                  created, never its score; and a new upload draft, which you
                  finish yourself in Advantage. Most apps ask you before they
                  make a change.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>Disconnecting</span>
                <p className={proseClass}>
                  Press Disconnect beside the app in Settings › Connections, or
                  remove the connector in the app itself. Either ends its
                  access.
                </p>
              </div>
            </section>

            {/* ══════════ Deleting ══════════ */}
            <section
              id="deleting"
              className={`flex flex-col gap-[26px] ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>
                Deleting a match or your account
              </h2>

              <div className="flex flex-col gap-2.5">
                <span className={blockLabelClass}>A match</span>
                <p className={proseClass}>
                  If you uploaded it, choose Delete match from its ⋯ menu. The
                  statistics, every point and the video go for good, and the
                  hours it used aren&apos;t returned.
                </p>
              </div>

              <div className={`${blockDividerClass} flex flex-col gap-2.5`}>
                <span className={blockLabelClass}>Your account</span>
                <p className={proseClass}>
                  Delete account is at the bottom of{" "}
                  <Link
                    href="/dashboard/settings/account"
                    className={linkClass}
                  >
                    Settings › Account
                  </Link>
                  . It ends a paid plan and removes your personal matches,
                  statistics and reports. Team matches stay with the team. If
                  you own a team, hand it to someone else first. This can&apos;t
                  be undone.
                </p>
              </div>
            </section>

            {/* ══════════ Keyboard shortcuts ══════════ */}
            <section
              id="shortcuts"
              className={`flex flex-col gap-[26px] ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>Keyboard shortcuts</h2>
              <p className={`${proseClass} max-w-[560px]`}>
                Use Ctrl instead of ⌘ on Windows and Linux.
              </p>

              {SHORTCUT_GROUPS.map((group) => (
                <div key={group.label} className="flex flex-col gap-2.5">
                  <span className={blockLabelClass}>{group.label}</span>
                  <dl className="flex flex-col">
                    {group.items.map((shortcut) => (
                      <div
                        key={shortcut.action}
                        className="flex items-center justify-between gap-6 border-b border-[var(--border-hairline)] py-2.5 last:border-b-0"
                      >
                        <dd className="flex min-w-0 flex-1 flex-col gap-0.5">
                          <span className="text-[12px] leading-[1.45] text-[var(--ink-900)]">
                            {shortcut.action}
                          </span>
                          {shortcut.note && (
                            <span className="text-[11px] leading-[1.5] text-[var(--ink-600)]">
                              {shortcut.note}
                            </span>
                          )}
                        </dd>
                        <dt className="flex shrink-0 items-center gap-1">
                          <KeyChips keys={shortcut.keys} />
                        </dt>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </section>

            {/* ══════════ Glossary ══════════ */}
            <section
              id="glossary"
              className={`flex flex-col gap-[26px] ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>Glossary</h2>
              <p className={`${proseClass} max-w-[560px]`}>
                What every stat and zone means. The same definitions power the
                hover cards on stat labels across the app — turn those off in{" "}
                <Link
                  href="/dashboard/settings/preferences"
                  className={linkClass}
                >
                  Preferences
                </Link>
                .
              </p>

              {GLOSSARY.map((group) => (
                <div
                  key={group.label}
                  id={group.id}
                  className={`flex flex-col gap-2.5 ${sectionScrollMt}`}
                >
                  <span className={blockLabelClass}>{group.label}</span>
                  <dl className="flex flex-col">
                    {group.entries.map((entry) => (
                      <div
                        key={entry.term}
                        className="grid grid-cols-1 gap-x-6 gap-y-1 border-b border-[var(--border-hairline)] py-3 last:border-b-0 sm:grid-cols-[180px_1fr]"
                      >
                        <dt className="text-[12px] leading-[1.5] font-medium text-[var(--ink-900)]">
                          {entry.term}
                        </dt>
                        <dd className={proseClass}>{entry.definition}</dd>
                      </div>
                    ))}
                  </dl>
                </div>
              ))}
            </section>

            {/* ══════════ Contact support ══════════ */}
            <section
              id="support"
              className={`flex flex-col gap-2.5 ${sectionScrollMt}`}
            >
              <h2 className={topicHeadingClass}>Contact support</h2>
              <p className={proseClass}>
                Still stuck?{" "}
                <a
                  href={`mailto:${SUPPORT_EMAIL}?subject=Help%20Center%20question`}
                  className={linkClass}
                >
                  {SUPPORT_EMAIL}
                </a>{" "}
                — a person answers. Include the match you were looking at and we
                can go straight to the job.
              </p>
              <p className="text-[11px] leading-[1.5] text-[var(--ink-600)]">
                By Clajerson Gimena, Founder
              </p>
              <a
                href="#top"
                className="mt-4 inline-flex w-fit items-center gap-1.5 text-[12px] text-[var(--ink-700)] transition-colors hover:text-[var(--ink-900)]"
              >
                <span aria-hidden="true">↑</span>
                Back to top
              </a>
            </section>
          </article>
        </div>
      </div>
    </div>
  );
}

function SourceCard({
  title,
  body,
  cost,
}: {
  title: string;
  body: string;
  cost: string;
}) {
  return (
    <div className="flex flex-col gap-2.5 rounded-[var(--radius-card)] border border-[var(--border-card)] p-[18px]">
      <span className="text-[13px] font-medium text-[var(--ink-900)]">
        {title}
      </span>
      <span className="text-[11px] leading-[1.6] text-[var(--ink-600)]">
        {body}
      </span>
      <span aria-hidden="true" className="h-px bg-[var(--border-hairline)]" />
      <span className="text-[11px] text-[var(--ink-600)]">{cost}</span>
    </div>
  );
}

/** A capability line. `included={false}` is the one thing a source does not do. */
function FeatureRow({
  children,
  included = true,
}: {
  children: React.ReactNode;
  included?: boolean;
}) {
  const Icon = included ? Check : Minus;
  return (
    <div className="flex items-center gap-3 border-b border-[var(--border-hairline)] py-2.5 last:border-b-0">
      <Icon
        className={`size-[13px] shrink-0 ${
          included ? "text-[var(--ink-600)]" : "text-[var(--ink-400)]"
        }`}
        strokeWidth={2}
        aria-hidden="true"
      />
      <span
        className={`text-[12px] ${
          included ? "text-[var(--ink-700)]" : "text-[var(--ink-600)]"
        }`}
      >
        {children}
      </span>
    </div>
  );
}

function Step({
  number,
  title,
  children,
}: {
  number: string;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex gap-3.5">
      <span className="mono mt-px w-[22px] shrink-0 text-[11px] text-[var(--ink-600)]">
        {number}
      </span>
      <div className="flex flex-col gap-1.5">
        <span className="text-[13px] text-[var(--ink-900)]">{title}</span>
        <span className={proseClass}>{children}</span>
      </div>
    </div>
  );
}
