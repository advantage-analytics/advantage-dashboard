"use client";

import { MENU_MARK_CLASS } from "@/lib/ui/menu";
import type { ReactNode } from "react";
import { ArrowUpRight, ChevronDown } from "lucide-react";
import { OutArrow } from "@/components/ui/out-arrow";
import { useParams } from "next/navigation";
import {
  SETTINGS_FACT_FIGURE,
  SettingsCard,
  SettingsCardTitle,
} from "@/components/dashboard/settings/settings-card";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import {
  useRecalledPlanShape,
  useRecalledProgramUsageShape,
} from "@/components/dashboard/settings/plan-shape-memory";
import {
  useRecalledConnectedApps,
  useRecalledProfileGaps,
} from "@/components/dashboard/settings/profile-shape-memory";
import { useRecalledMembersShape } from "@/components/dashboard/settings/teams/members-shape-memory";
import { SUPPORT_EMAIL } from "@/lib/constants";
import {
  extraHourRate,
  plansHaveBegun,
  plansOnSale,
} from "@/lib/billing/plans";
import {
  planHoursView,
  planStandingFor,
  plansApplyTo,
} from "@/lib/billing/plan-copy";
import { isUnlimitedCap } from "@/lib/data/usage-format";
import { isPaidPlan, planFacts, planFor } from "@/lib/user/plan";
import { capitalize, cn } from "@/lib/utils";
import {
  teamLabel,
  uploadPolicyLabel,
  type Workspace,
} from "@/lib/workspace/types";

/**
 * Settings skeletons — one per page, each a tracing of the loaded layout.
 *
 * The settings layout already paints the eyebrow, title, subtitle and rail,
 * so these cover only the column. Carbon's rule is "show what you already
 * know", and three kinds of knowing apply:
 *
 * - **Chrome.** Every card is the real `SettingsCard` frame, its real static
 *   title in ink. Everything else is a bar.
 * - **Shape.** The workspace context sits above the settings layout, so the
 *   skeleton knows — before any fetch — whether this is a team workspace, how
 *   many programs the viewer belongs to, and their role on the program being
 *   opened. Those decide how many facts the Plan strip holds, whether the team
 *   digest row exists, how many usage cards follow, which cards a program's
 *   page carries. A generic shape made the page jump on arrival.
 * - **Measure.** A bar is never a box with a guessed width and height. `Text`
 *   sets the copy the loaded page will show — the real string where it is
 *   static or already in the workspace, a same-length sample where a request
 *   supplies it — invisibly, at the real size and leading, and stacks a
 *   `PendingBar` over it in the same grid cell. So every row is as tall and
 *   as wide as its text, at 1440 and at 375 alike. Controls are measured the
 *   same way, from their own labels.
 *
 * Counts no request has answered — members, usage lines, seats — use a
 * typical number. Nothing here is focusable, selectable or announced beyond
 * the one `role="status"` label.
 */

/* ---------------------------------------------------------------- atoms */

/**
 * Copy in skeleton form: `className` carries the real type size and leading.
 * The real text renders invisibly (`select-none`, hidden from the tree) so it
 * sizes the row exactly as the loaded copy would; `PendingBar` stacks over it
 * in the same grid cell for the visible band.
 */
function Text({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <span className="inline-grid max-w-full align-top">
        <span
          aria-hidden="true"
          className="invisible col-start-1 row-start-1 select-none"
        >
          {children}
        </span>
        <PendingBar className="col-start-1 row-start-1 h-[0.7em] w-full self-center rounded-[2px]" />
      </span>
    </div>
  );
}

/** A box whose size is the thing itself: avatar, crest, meter, toggle. */
function Box({ className }: { className?: string }) {
  return <PendingBar className={cn("shrink-0", className)} />;
}

/** `SettingsButton`, sized by its own label. */
function Button({
  children,
  size = "sm",
  className,
}: {
  children: ReactNode;
  size?: "sm" | "md";
  className?: string;
}) {
  return (
    <div className={cn("inline-grid shrink-0", className)}>
      <div
        aria-hidden="true"
        className={cn(
          "invisible col-start-1 row-start-1 flex items-center justify-center gap-2 font-medium select-none",
          size === "sm" ? "h-8 px-3 text-[12px]" : "h-9 px-4 text-[13px]",
        )}
      >
        {children}
      </div>
      <PendingBar className="col-start-1 row-start-1 h-full w-full rounded-[var(--radius-button)]" />
    </div>
  );
}

/** `MenuSelect`'s pill trigger, sized by its current label and chevron. */
function PillSelect({ children }: { children: ReactNode }) {
  return (
    <div className="inline-grid shrink-0">
      <div
        aria-hidden="true"
        className="invisible col-start-1 row-start-1 flex h-[30px] items-center gap-2 px-3 text-[12px] whitespace-nowrap select-none"
      >
        {children}
        <ChevronDown className="size-3" aria-hidden="true" />
      </div>
      <PendingBar className="col-start-1 row-start-1 h-full w-full rounded-[var(--radius-button)]" />
    </div>
  );
}

/** `StatePill` / `YouPill` geometry. */
function Pill({ children }: { children: ReactNode }) {
  return (
    <span className="inline-grid shrink-0">
      <span
        aria-hidden="true"
        className="invisible col-start-1 row-start-1 inline-flex h-[18px] items-center rounded-full px-[7px] text-[10px] font-medium whitespace-nowrap select-none"
      >
        {children}
      </span>
      <PendingBar className="col-start-1 row-start-1 h-full w-full rounded-full" />
    </span>
  );
}

const Toggle = () => <Box className="h-5 w-9 rounded-full" />;

/** Real card title, as `SettingsCardTitle` sets it. */
function CardTitle({ children }: { children: ReactNode }) {
  return (
    <div className="text-[13px] font-medium text-[var(--ink-900)]">
      {children}
    </div>
  );
}

/** `label` is the region's name without "Loading" — `PendingRegion` adds it. */
function Column({
  label,
  width = 640,
  children,
}: {
  label: string;
  width?: 640 | 660;
  children: ReactNode;
}) {
  return (
    <PendingRegion
      label={label}
      className={cn(
        "flex w-full flex-col",
        width === 660 ? "max-w-[660px]" : "max-w-[640px]",
      )}
      innerClassName="flex flex-col gap-5"
    >
      {children}
    </PendingRegion>
  );
}

/* ------------------------------------------------------------ molecules */

/** `SettingsField` over an underline control: caption, rule, optional hint. */
function SettingsFieldPending({
  label,
  value,
  height = 34,
  hint,
}: {
  label: string;
  value: string;
  height?: 32 | 34;
  hint?: string;
}) {
  return (
    <div className="flex flex-col gap-2">
      <Text className="text-[11px]">{label}</Text>
      <div
        className="flex items-center border-b border-[var(--border-field)]"
        style={{ height }}
      >
        <Text className="truncate text-[13px]">{value}</Text>
      </div>
      {hint && <Text className="text-[11px]">{hint}</Text>}
    </div>
  );
}

/** `SettingsCardRow`: label, optional description, a control on the right. */
function CardRow({
  label,
  lead = false,
  description,
  control,
}: {
  label: string;
  /** The plan's own row, whose name is a step larger. */
  lead?: boolean;
  description?: string;
  control: ReactNode;
}) {
  return (
    <div className="flex items-center gap-6 border-t border-[var(--border-hairline)] py-3">
      <div className="min-w-0 flex-1">
        <Text className={lead ? "text-[13px]" : "text-[12px]"}>{label}</Text>
        {description && (
          <Text className="mt-0.5 text-[11px] leading-[1.5]">
            {description}
          </Text>
        )}
      </div>
      {control}
    </div>
  );
}

/* --------------------------------------------------------------- samples */

/*
 * Stand-ins for values a request supplies. Only their length matters — they
 * are never visible — so each is a typical length for the field it fills.
 */
const SAMPLE = {
  personName: "Firstname Lastname",
  shortName: "Firstname Last",
  date: "Apr 02, 2001",
  phone: "+1 555 000 0000",
  country: "United States",
  region: "California",
  hand: "Right-handed",
  backhand: "Two-handed",
  venue: "Home Tennis Center",
  conference: "Conference",
  hours: "10h 00m",
  clock: "0:00 / 5:00",
  month: "Sep 2026",
} as const;

/** Preferences' in-card group label — real copy, since it is chrome. */
function GroupLabel({ children }: { children: ReactNode }) {
  return (
    <div className="pt-3 pb-1 text-[11px] font-medium text-[var(--ink-600)]">
      {children}
    </div>
  );
}

/** `GiftTile` (`gift-tile.tsx`): the free match's, or the invite's. */
function GiftTilePending({ kind }: { kind: "match" | "invite" }) {
  const invite = kind === "invite";
  return (
    <div className="grid grid-cols-[104px_minmax(0,1fr)] items-start gap-6 rounded-[var(--radius-card)] border border-[var(--border-card)] bg-[var(--surface-card)] px-6 py-5 shadow-[var(--shadow-card)]">
      <Box className="size-[104px] rounded-[var(--radius-card)]" />
      <div className="flex min-w-0 flex-col gap-4 pt-1">
        <div className="flex flex-col gap-1">
          <Text className="text-title">
            {invite
              ? "Give 10% off, get a match on us"
              : "Your next match is on us"}
          </Text>
          <Text className="max-w-[52ch] text-[13px] leading-[1.55]">
            {invite
              ? "Friends get 10% off their plan for a year. You get 2 verified hours for each one who subscribes."
              : "Up to 3 hours of video, read point by point by Advantage Intelligence. Yours once, no card or plan."}
          </Text>
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button>
            <span className="size-3.5" />
            {invite ? "Copy your link" : "Upload a match"}
          </Button>
          <Text className="text-[12px]">
            {invite ? "or code ABCD12" : "We email you when it's ready"}
          </Text>
          {invite && (
            <Text className="ml-auto text-[12px]">
              0 of 6 friends this year
            </Text>
          )}
        </div>
      </div>
    </div>
  );
}

/** `VideoHoursCard`: the plan's hours, then the other kind's one row. */
function VideoHoursSplitPending() {
  return (
    <SettingsCard className="gap-4">
      <SettingsCardTitle
        trailing={
          <Text className="text-[12px]">
            See usage
            <OutArrow />
          </Text>
        }
      >
        Video hours
      </SettingsCardTitle>
      <div className="flex flex-col gap-2.5">
        <div className="flex items-baseline justify-between gap-4">
          <Text className="text-title-lg">3h 12m AI hours left</Text>
          <Text className="text-[12px]">Resets Feb 14</Text>
        </div>
        <Box className="h-1.5 w-full rounded-full" />
        <Text className="text-[12px] leading-[1.5]">
          3h 12m of 5h this month
        </Text>
      </div>
      <Text className="border-t border-[var(--border-hairline)] pt-3.5 text-[12px]">
        1h verified · Used when Verify is on
      </Text>
    </SettingsCard>
  );
}

/* ---------------------------------------------------------------- pages */

/** Profile: identity card, General information, Tennis profile. */
export function SettingsProfilePending() {
  const { viewer } = useWorkspace();
  const gaps = useRecalledProfileGaps(viewer.id);

  return (
    <Column label="profile" width={660}>
      <SettingsCard className="flex-row items-start gap-6 py-7">
        <div className="flex min-w-0 flex-1 items-center gap-6">
          <Box className="size-20 rounded-full" />
          <div className="min-w-0 flex-1">
            <Text className="text-title-lg truncate">{viewer.name}</Text>
            {viewer.memberSince && (
              <Text className="mono mt-1 text-[11px]">
                since {viewer.memberSince}
              </Text>
            )}
            <div className="mt-3 flex flex-wrap items-center gap-3">
              {viewer.avatarUrl ? (
                <>
                  <Text className="text-[12px] font-medium">Replace photo</Text>
                  <Text className="text-[12px] font-medium">Adjust</Text>
                  <Text className="text-[11px] font-medium">Remove</Text>
                </>
              ) : (
                <Text className="text-[12px] font-medium">Upload a photo</Text>
              )}
              <Text className="text-[11px]">
                PNG, JPG or WebP · Cropped to a circle
              </Text>
            </div>
            <div className="mt-2.5 flex items-center gap-2">
              <Box className={MENU_MARK_CLASS} />
              <Text className="text-[11px]">
                Also your Personal workspace icon.
              </Text>
            </div>
          </div>
        </div>
        {gaps.left > 0 && (
          <div className="mt-1.5 flex shrink-0 items-center gap-2 text-[11px]">
            <Box className="size-[13px] rounded-full" />
            <Text>
              {gaps.left} field{gaps.left === 1 ? "" : "s"} left
            </Text>
            <Text>· {gaps.next}</Text>
          </div>
        )}
      </SettingsCard>

      <SettingsCard className="gap-[18px]">
        <SettingsCardTitle
          trailing={
            <Text className="text-[11px]">
              Only your name is visible to teammates
            </Text>
          }
        >
          General information
        </SettingsCardTitle>
        <div className="grid grid-cols-1 gap-5 border-t border-[var(--border-hairline)] pt-4 sm:grid-cols-2 sm:gap-x-6">
          <SettingsFieldPending
            label="First name"
            value={SAMPLE.personName.split(" ")[0]}
          />
          <SettingsFieldPending
            label="Last name"
            value={SAMPLE.personName.split(" ")[1]}
          />
          <SettingsFieldPending label="Date of birth" value={SAMPLE.date} />
          <SettingsFieldPending
            label="Phone number"
            value={SAMPLE.phone}
            hint="Used only for account recovery."
          />
        </div>
      </SettingsCard>

      <SettingsCard className="gap-[18px]">
        <SettingsCardTitle>Tennis profile</SettingsCardTitle>
        <div className="grid grid-cols-1 gap-5 border-t border-[var(--border-hairline)] pt-4 sm:grid-cols-2 sm:gap-x-6">
          <SettingsFieldPending label="Country" value={SAMPLE.country} />
          <SettingsFieldPending label="State / region" value={SAMPLE.region} />
          <SettingsFieldPending label="Playing hand" value={SAMPLE.hand} />
          <SettingsFieldPending label="Backhand" value={SAMPLE.backhand} />
        </div>
      </SettingsCard>
    </Column>
  );
}

/** Account: Sign-in facts, the two session rows, the delete card. */
export function SettingsAccountPending() {
  const { available, viewer } = useWorkspace();
  const owned = available.filter(
    (workspace) => workspace.kind === "team" && workspace.role === "owner",
  );

  return (
    <Column label="account" width={660}>
      <SettingsCard>
        <SettingsCardTitle className="pb-2">Sign-in</SettingsCardTitle>
        <FactRowPending label="Account email">
          <Text className="truncate text-[13px]">{viewer.email}</Text>
          <Text className="ml-auto shrink-0 text-[12px] font-medium">
            Contact support
          </Text>
        </FactRowPending>
        <FactRowPending label="Method">
          <Text className="text-[13px]">Email &amp; password</Text>
          <Text className="ml-auto shrink-0 text-[11px]">
            Magic link also enabled
          </Text>
        </FactRowPending>
        <FactRowPending label="Password">
          <div className="flex flex-col gap-0.5">
            <Text className="text-[13px]">Reset by email</Text>
            <Text className="text-[11px]">
              We email a one-time link; it expires in an hour.
            </Text>
          </div>
          <Button className="ml-auto">Reset password</Button>
        </FactRowPending>
      </SettingsCard>

      <SettingsCard>
        <SettingsCardTitle className="pb-2">
          Where you&apos;re signed in
        </SettingsCardTitle>
        <SessionRow
          title="This device"
          detail="Ends this session only. Other devices stay signed in."
          action="Sign out"
        />
        <SessionRow
          title="Every device"
          detail="Signing out everywhere ends every other session too — phones included."
          action="Sign out everywhere"
        />
      </SettingsCard>

      <SettingsCard className="gap-3 overflow-hidden">
        <span className="text-[13px] font-medium text-[var(--danger)]">
          Delete account
        </span>
        <Text className="text-[12px] leading-[1.55]">
          Removes your personal matches, statistics, reports, and your account
          record. Matches you filed under a team stay with that team, as a
          profile its coaches manage. This cannot be undone.
        </Text>

        {owned.length > 0 && (
          <div className="flex items-start gap-3 rounded-[var(--radius-element)] bg-[var(--surface-muted)] px-3.5 py-3">
            <Box className="mt-0.5 size-[13px] rounded-[3px]" />
            <div>
              <Text className="text-[12px]">
                You own {owned.map((workspace) => workspace.name).join(", ")}
              </Text>
              <Text className="mt-0.5 text-[11px] leading-[1.5]">
                Deletion is blocked until you transfer ownership. Team settings
              </Text>
            </div>
          </div>
        )}

        <div className="-mx-6 mt-1 -mb-[18px] flex flex-wrap items-center gap-3 rounded-b-[var(--radius-card)] border-t border-[var(--border-hairline)] bg-[var(--surface-muted)] px-6 py-3.5">
          <Text className="text-[11px]">Type your email to confirm</Text>
          <Box className="h-[30px] w-[220px] rounded-[var(--radius-button)]" />
          <Button size="md" className="ml-auto">
            Delete account
          </Button>
        </div>
      </SettingsCard>
    </Column>
  );
}

function FactRowPending({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  return (
    <div className="flex items-center gap-4 border-t border-[var(--border-hairline)] py-3.5">
      <Text className="w-[130px] shrink-0 text-[11px]">{label}</Text>
      {children}
    </div>
  );
}

function SessionRow({
  title,
  detail,
  action,
}: {
  title: string;
  detail: string;
  action: string;
}) {
  return (
    <div className="flex items-center gap-3.5 border-t border-[var(--border-hairline)] py-3">
      <Box className="size-3.5 rounded-[3px]" />
      <div className="min-w-0">
        <Text className="text-[12px]">{title}</Text>
        <Text className="mt-0.5 text-[11px]">{detail}</Text>
      </div>
      <Button className="ml-auto">{action}</Button>
    </div>
  );
}

/** Connections: the instructions card (static, so in ink), then the list. */
export function SettingsConnectionsPending() {
  const { viewer } = useWorkspace();
  const apps = useRecalledConnectedApps(viewer.id);
  return (
    <Column label="connections" width={660}>
      <SettingsCard className="gap-3">
        <SettingsCardTitle
          trailing={<Text className="text-[12px]">Setup guide</Text>}
        >
          Use Advantage in your AI app
        </SettingsCardTitle>
        <Text className="text-[12px] leading-[1.55]">
          Ask about your matches from Claude, ChatGPT, Cursor or any MCP app. It
          reads your statistics the way Ask does, and the questions it asks use
          your Ask questions. It can also edit a match&apos;s details, never the
          score, and start an upload draft you finish here.
        </Text>
        {/* The three connect steps: the title is static copy, the fields are
            the viewer's own address, so they trace as boxes. */}
        <div className="flex flex-col gap-4 pt-1 pl-[30px]">
          <div className="flex flex-col gap-2">
            <Text className="text-[12px]">Copy your address</Text>
            <Box className="h-[46px] rounded-[var(--radius-element)]" />
          </div>
          <div className="flex flex-col gap-2">
            <Text className="text-[12px]">Add it to your app</Text>
            <Text className="text-[12px] leading-[1.55]">
              Steps for Claude · Claude Code · ChatGPT · Cursor · VS Code ·
              other apps
            </Text>
            <div className="flex flex-col gap-1.5">
              <Text className="text-[11px]">Claude Code, in a terminal</Text>
              <Box className="h-[46px] rounded-[var(--radius-element)]" />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Text className="text-[12px]">Sign in here and choose Allow</Text>
            <Text className="text-[12px] leading-[1.55]">
              The app opens this sign-in once, then lists Advantage among its
              tools. Once you approve it, it appears under Connected apps.
            </Text>
          </div>
        </div>
      </SettingsCard>
      <SettingsCard>
        <SettingsCardTitle className="pb-2">Connected apps</SettingsCardTitle>
        {apps === 0 && (
          <div className="border-t border-[var(--border-hairline)] py-3">
            <Text className="text-[12px]">
              No apps connected yet. Apps you approve appear here.
            </Text>
          </div>
        )}
        {Array.from({ length: apps }, (_, i) => (
          <div
            key={i}
            className="flex items-center gap-3.5 border-t border-[var(--border-hairline)] py-3"
          >
            <Box className="size-3.5 rounded-[3px]" />
            <div className="min-w-0">
              <Text className="text-[12px]">Claude</Text>
              <Text className="mt-0.5 text-[11px]">
                Approved Dec 1 · Reads your matches, asks questions, edits match
                details and starts upload drafts
              </Text>
            </div>
            <Button className="ml-auto">Disconnect</Button>
          </div>
        ))}
      </SettingsCard>
    </Column>
  );
}

/**
 * Plan: in a personal workspace the hours card, the packs line and the credit
 * history (`PersonalPlan`); in a team the facts strip and the program note.
 */
export function SettingsPlanPending() {
  const { active, available, viewer } = useWorkspace();
  const recalled = useRecalledPlanShape(active.id);
  const facts = planFacts(active, viewer);

  // Plans on sale, or an account already on one: the two cards of
  // `PlanSettings`, in every workspace. The plan is in the workspace context,
  // so the Plan card draws the rows that plan gets before any request.
  if (plansOnSale() || isPaidPlan(viewer.plan)) {
    const paid = isPaidPlan(viewer.plan);
    const plan = planFor(viewer.plan).id;
    const personal =
      available.find((workspace) => workspace.kind === "personal") ?? active;
    const standing = planStandingFor(personal);
    const unlimited = isUnlimitedCap(standing.capSeconds);
    // Whether the free match is still unused is the page's own read, so it is
    // remembered; a first visit is a new account's, with it open.
    const unused =
      !paid && !unlimited && plansHaveBegun() && active.kind === "personal";
    const { gift, hours } = recalled ?? {
      gift: unused,
      hours: unused
        ? "none"
        : paid && standing.kind === "plan" && !unlimited
          ? "split"
          : "one",
    };
    // Extra hours are a subscriber's (`buildPlanPage`).
    const rate = unlimited ? null : extraHourRate(plan);
    return (
      <Column label="plan">
        {gift && <GiftTilePending kind="match" />}
        {hours === "split" ? (
          <VideoHoursSplitPending />
        ) : hours === "one" ? (
          <SettingsCard className="gap-2">
            <SettingsCardTitle
              trailing={
                <Text className="text-[12px]">
                  See usage
                  <OutArrow />
                </Text>
              }
            >
              Video hours
            </SettingsCardTitle>
            <Text className="text-title-lg">4h 12m left this month</Text>
            <Text className="text-[12px]">
              {paid
                ? "3h 12m of Player this month · Resets Feb 14"
                : "No plan hours or extra hours yet"}
            </Text>
          </SettingsCard>
        ) : null}
        <SettingsCard>
          <SettingsCardTitle className="mb-3">Plan</SettingsCardTitle>
          <CardRow
            lead
            label={planFor(viewer.plan).name}
            description={
              paid
                ? "About 3 verified matches a month · 5 hours of match video"
                : "Free for SwingVision users · 20 Ask questions a month"
            }
            control={
              planFor(viewer.plan).id === "player-pro" ? null : (
                <Button>
                  {paid ? "Upgrade to Player Verified" : "Choose a plan"}
                </Button>
              )
            }
          />
          {rate && (
            <CardRow
              label="Extra hours"
              description={`${rate} · Last 12 months · Used after your plan's hours`}
              control={<Button>Buy hours</Button>}
            />
          )}
          {paid && (
            <CardRow
              label="Billing"
              description="Renews Feb 14 at $150"
              control={
                <Button>
                  Manage billing
                  <ArrowUpRight className="size-3.5" strokeWidth={1.5} />
                </Button>
              }
            />
          )}
          {paid && (
            <CardRow
              label="Cancel plan"
              description="You keep Player until Feb 14."
              control={<Button>Cancel plan</Button>}
            />
          )}
        </SettingsCard>
        {/* The invite is the personal workspace's alone. */}
        {active.kind === "personal" && <GiftTilePending kind="invite" />}
      </Column>
    );
  }

  if (active.kind !== "team") {
    return (
      <Column label="plan">
        <SettingsCard className="gap-3.5">
          <SettingsCardTitle
            trailing={
              <Text className="text-[11px]">Free hours reset Nov 1</Text>
            }
          >
            Video hours
          </SettingsCardTitle>
          <Text className="text-title-lg">1h 36m left</Text>
          <Box className="h-1.5 w-full rounded-[3px]" />
          <Text className="text-[11px]">
            Free: 1h 36m of 2h this month · Credits: none
          </Text>
          <Text className="mt-0.5 border-t border-[var(--border-hairline)] pt-3 text-[11px] leading-[1.5]">
            2h free a month through Dec 31, 2026, used first. Credits are used
            after them, oldest first.
          </Text>
        </SettingsCard>
        <SettingsCard className="py-3.5">
          <Text className="text-[12px]">
            Need more than your free hours? Credit packs start at $14 an hour.
          </Text>
        </SettingsCard>
        <SettingsCard>
          <SettingsCardTitle className="mb-3">Credit history</SettingsCardTitle>
          <Text className="border-t border-[var(--border-hairline)] pt-3 text-[11px]">
            No credits bought yet.
          </Text>
        </SettingsCard>
      </Column>
    );
  }

  return (
    <Column label="plan">
      <SettingsCard className="overflow-hidden p-0">
        <div
          className={cn(
            "grid divide-y divide-[var(--border-hairline)] sm:divide-x sm:divide-y-0",
            facts.length === 3 ? "sm:grid-cols-3" : "sm:grid-cols-2",
          )}
        >
          {facts.map((fact) => (
            <div
              key={fact.label}
              className="flex min-w-0 flex-col gap-1.5 px-6 py-5"
            >
              <Text className="eyebrow whitespace-nowrap">{fact.label}</Text>
              <Text className={cn(SETTINGS_FACT_FIGURE, "whitespace-nowrap")}>
                {fact.value}
              </Text>
            </div>
          ))}
        </div>
      </SettingsCard>

      <SettingsCard className="gap-2">
        <Text className="text-[12px]">
          Program plans are arranged with us directly.
        </Text>
        <Text className="text-[11px] leading-[1.6]">
          Seats, shared analysis hours and billing for {active.name} are set up
          with support rather than bought here — {SUPPORT_EMAIL}. Your own hours
          and credits are separate; switch to your personal workspace to see
          them.
        </Text>
      </SettingsCard>
    </Column>
  );
}

/** Preferences: Notifications toggles, Defaults, the plan row. */
export function SettingsPreferencesPending() {
  const { active, viewer } = useWorkspace();
  const showTeamNotifications =
    active.kind === "team" &&
    (active.role === "owner" || active.role === "coach");

  return (
    <Column label="preferences">
      <SettingsCard>
        <SettingsCardTitle className="pb-2">Notifications</SettingsCardTitle>
        <GroupLabel>Your matches</GroupLabel>
        <CardRow
          label="Email me when analysis is ready or verified"
          description="Processing has no fixed turnaround — this is how you'll know. We also email when a match is Verified by Advantage."
          control={<Toggle />}
        />
        <CardRow
          label="Email me if analysis fails"
          description="Including why, and whether your video is still held for a retry."
          control={<Toggle />}
        />
        {showTeamNotifications && (
          <>
            <GroupLabel>Your team</GroupLabel>
            <CardRow
              label="Team activity"
              description="Someone asks to join, accepts an invitation, or leaves the team."
              control={<Toggle />}
            />
            <CardRow
              label="Analysis allowance alerts"
              description="Once at 80% of the month's video analysis time, and once when it's spent."
              control={<Toggle />}
            />
          </>
        )}
        {active.kind === "team" && active.role === "player" && (
          <>
            <GroupLabel>Your team</GroupLabel>
            <CardRow
              label="Email me when a coach shares a playlist"
              description="One email per match, even if they share several at once."
              control={<Toggle />}
            />
          </>
        )}
        <Text className="mt-3.5 text-[11px] leading-[1.5]">
          Invitations, claim decisions, ownership changes and account security
          emails always send.
        </Text>
      </SettingsCard>

      <SettingsCard>
        <SettingsCardTitle className="pb-2">Defaults</SettingsCardTitle>
        <CardRow
          label="Workspace on sign-in"
          control={<PillSelect>Last used</PillSelect>}
        />
        <CardRow
          label="Match report opens at"
          control={<PillSelect>Statistics</PillSelect>}
        />
        <CardRow
          label="Units"
          description="Court distances and contact depth"
          control={<PillSelect>Feet</PillSelect>}
        />
        <CardRow
          label="Stat definitions on hover"
          description="Glossary cards on every stat label, everywhere."
          control={<Toggle />}
        />
      </SettingsCard>

      <SettingsCard className="flex-row items-center gap-4">
        <div className="min-w-0 flex-1">
          <Text className="text-[12px]">Plan: {capitalize(viewer.plan)}</Text>
        </div>
        <Text className="shrink-0 text-[12px] font-medium">Manage plan</Text>
      </SettingsCard>
    </Column>
  );
}

/**
 * Usage: your own meter, then — until January 1, 2027 — one card per program
 * you belong to. Once plans apply to the viewer the personal card is the
 * plan's: the same frame with the "This month" list, whose heading is known
 * and whose rows are a typical two for a subscriber and none for Free.
 */
export function SettingsUsagePending() {
  const { active, available } = useWorkspace();
  const personal =
    available.find((workspace) => workspace.kind === "personal") ?? active;
  const plans = plansApplyTo(personal);
  const standing = plans ? planStandingFor(personal) : null;
  const paid = isPaidPlan(personal.plan);
  // After January 1 a team's hours are on its own page, not here.
  const teams = (plansHaveBegun() ? [] : available)
    .filter((workspace) => workspace.kind === "team")
    .sort((a, b) => Number(b.id === active.id) - Number(a.id === active.id));

  return (
    <Column label="usage">
      {standing ? (
        <SettingsCard className="gap-3 py-5">
          <SettingsCardTitle
            trailing={<Text className="mono text-[11px]">4h 12m left</Text>}
          >
            Your analysis time
          </SettingsCardTitle>
          {!isUnlimitedCap(standing.capSeconds) && (
            <Box className="h-1.5 w-full rounded-[3px]" />
          )}
          <Text className="text-[11px]">
            {paid
              ? `${standing.name}: 3h 12m of 5h this month · Extra: none · Manage on Plan`
              : "Plan: none · Extra: none · Choose a plan on Plan"}
          </Text>
          <div className="flex flex-col border-t border-[var(--border-hairline)] pt-3">
            <div className="flex items-baseline justify-between pb-1">
              <span className="text-[12px] font-medium text-[var(--ink-900)]">
                This month
              </span>
              <Text className="text-[11px]">
                {paid ? "2 matches" : "Nothing analyzed yet"}
              </Text>
            </div>
            {paid &&
              [0, 1].map((i) => (
                <div
                  key={i}
                  className="flex items-center border-b border-[var(--border-hairline)] py-2 last:border-b-0"
                >
                  <Text className="text-[12px]">v. {SAMPLE.shortName}</Text>
                  <Text className="ml-2 text-[11px]">Jan 18</Text>
                  <Text className="mono ml-auto text-[11px]">1:03</Text>
                </div>
              ))}
          </div>
          <Text className="mt-3.5 border-t border-[var(--border-hairline)] pt-3.5 text-[11px] leading-[1.5]">
            {paid
              ? `Personal uploads only · ${standing.name} hours reset Feb 14 · Extra hours are used after plan hours`
              : `Personal uploads only · ${standing.name} plan`}
          </Text>
        </SettingsCard>
      ) : (
        <SettingsCard className="gap-3 py-5">
          <SettingsCardTitle
            trailing={<Text className="mono text-[11px]">{SAMPLE.clock}</Text>}
          >
            Your analysis time
          </SettingsCardTitle>
          {!isUnlimitedCap(planStandingFor(personal).capSeconds) && (
            <Box className="h-1.5 w-full rounded-[3px]" />
          )}
          <Text className="text-[11px]">Credits: none · Manage on Plan</Text>
          <Text className="mt-3.5 border-t border-[var(--border-hairline)] pt-3.5 text-[11px] leading-[1.5]">
            Personal uploads only · Free hours reset Nov 1 · Free through Dec
            31, 2026
          </Text>
        </SettingsCard>
      )}

      {teams.map((team) => (
        <ProgramUsagePending key={team.id} team={team} />
      ))}
    </Column>
  );
}

/** `ProgramUsageCard`, with as many lines as it last drew. */
function ProgramUsagePending({ team }: { team: Workspace }) {
  const squad = teamLabel(team.team);
  // A player reads their own line; anyone else, the program's.
  const { lines, scouting } = useRecalledProgramUsageShape(team.id) ?? {
    lines: team.role === "player" ? 1 : 3,
    scouting: false,
  };
  return (
    <SettingsCard className="gap-3">
      <SettingsCardTitle
        trailing={
          <div className="flex items-center gap-2.5">
            <Box className="size-5 rounded-[var(--radius-element)]" />
            <Text className="mono min-w-[64px] text-center text-[11px]">
              {SAMPLE.month}
            </Text>
            <Box className="size-5 rounded-[var(--radius-element)]" />
          </div>
        }
      >
        <span className="flex min-w-0 items-center gap-3">
          <Box className="size-8 rounded-[var(--radius-element)]" />
          <span className="flex min-w-0 flex-col">
            <Text className="truncate text-[13px] font-medium">
              {team.name}
            </Text>
            <Text className="truncate text-[11px] font-normal">
              {squad ? `${squad} · Shared hours` : "Shared hours"}
            </Text>
          </span>
        </span>
      </SettingsCardTitle>

      <div className="flex items-center gap-3">
        <Box className="h-1.5 flex-1 rounded-[3px]" />
        <Text className="mono text-[11px]">{SAMPLE.clock}</Text>
      </div>

      {scouting && (
        <div className="-mt-1.5 flex justify-end">
          <Text className="text-[11px]">Scouting film · 1:30 of 3:00</Text>
        </div>
      )}

      <div className="mt-0.5 flex flex-col">
        {lines === 0 ? (
          <Text className="py-2 text-[12px]">
            No analysis hours used this month.
          </Text>
        ) : (
          Array.from({ length: lines }, (_, i) => (
            <div
              key={i}
              className="flex items-center border-b border-[var(--border-hairline)] py-2 last:border-b-0"
            >
              <Text className="text-[12px]">
                {i % 2 ? SAMPLE.shortName : SAMPLE.personName}
              </Text>
              <Text className="ml-2 text-[11px]">2 matches</Text>
              <Text className="mono ml-auto text-[11px]">1:30</Text>
            </div>
          ))
        )}
      </div>

      <Text className="mt-3.5 border-t border-[var(--border-hairline)] pt-3.5 text-[11px] leading-[1.5]">
        Hours reserve at submit and reconcile on completion; failed jobs give
        hours back. Players see their own line plus the team total.
      </Text>
    </SettingsCard>
  );
}

/** Teams: the one list card — header, then one crest row per program. */
export function SettingsTeamsPending() {
  const { available } = useWorkspace();
  const teams = available.filter((workspace) => workspace.kind === "team");

  return (
    <Column label="teams">
      <SettingsCard className="gap-0 pt-[18px] pb-2">
        <div className="flex items-baseline gap-2.5 pb-1.5">
          <CardTitle>Your teams</CardTitle>
          <Text className="text-[11px]">
            {teams.length} {teams.length === 1 ? "program" : "programs"}
          </Text>
        </div>
        {teams.map((team, i) => {
          const squad = teamLabel(team.team);
          return (
            <div
              key={team.id}
              className={cn(
                "flex items-center gap-3.5 py-[13px]",
                i > 0 && "shadow-[inset_0_1px_0_var(--border-hairline)]",
              )}
            >
              <Box className="size-[38px] rounded-[var(--radius-element)]" />
              <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
                <Text className="truncate text-[13px] font-medium">
                  {team.name}
                </Text>
                <Text className="text-[11px]">
                  {squad ? `${squad} tennis · ` : ""}12 members
                </Text>
              </div>
              <Pill>{capitalize(team.role)}</Pill>
              <Box className="size-4 rounded-[var(--radius-cell)]" />
            </div>
          );
        })}
      </SettingsCard>
    </Column>
  );
}

/**
 * The Staff and Players cards' rows: 42px, name left, role right, as many as
 * the program's page last drew.
 */
function MemberRows({
  count,
  first,
  rest,
  viewerRole,
}: {
  count: number;
  /** The row the viewer leads, where this card is theirs. */
  first: { you: boolean; role: string };
  /** Every other row's role. */
  rest: string;
  viewerRole: string;
}) {
  return Array.from({ length: count }, (_, i) => {
    const member = i === 0 ? first : { you: false, role: rest };
    return (
      <div
        key={i}
        className="flex min-h-[42px] items-center gap-2.5 border-t border-[var(--border-hairline)] py-1.5"
      >
        <Box className="size-[22px] rounded-full" />
        <Text className="truncate text-[12px] font-medium">
          {i % 2 === 0 ? SAMPLE.personName : SAMPLE.shortName}
        </Text>
        {member.you && <Pill>You</Pill>}
        <span className="flex-1" />
        {/* The owner edits every other row's role, a coach the players'; those
          rows carry a word. Everything else is a pill. */}
        {!member.you &&
        (viewerRole === "owner" ||
          (viewerRole === "coach" && member.role === "player")) ? (
          <Text className="text-[12px]">{capitalize(member.role)}</Text>
        ) : (
          <Pill>{capitalize(member.role)}</Pill>
        )}
      </div>
    );
  });
}

/**
 * A program's own page. The role on this program is already in the
 * workspace list, so the skeleton draws the cards that role gets: staff see
 * the editable identity form and Policies, the owner also Delete, a player
 * the read-only identity, Leave and the closing note.
 */
export function SettingsTeamDetailPending() {
  const { available } = useWorkspace();
  const { programId } = useParams<{ programId?: string }>();
  const program = available.find(
    (workspace) => workspace.kind === "team" && workspace.id === programId,
  );
  const role = program?.role ?? "coach";
  const isOwner = role === "owner";
  const isStaff = role !== "player";
  const shape = useRecalledMembersShape(programId ?? "");
  const name = program?.name ?? "Program name";
  const squadName = teamLabel(program?.team ?? null);
  const squad = squadName ? `${squadName} tennis` : "Not set";
  const lockedHint = `Ask ${SAMPLE.personName}, the owner, to change it.`;
  // A college owner picks Conference from the directory (a 34px select); a
  // club or high school, with no directory, types it (a 32px input).
  const conferenceIsSelect = isOwner && program?.orgType === "college";
  // Figures wait on the ledger; which card it is does not.
  const planHours =
    program && plansHaveBegun()
      ? planHoursView({
          standing: planStandingFor(program),
          usedSeconds: 0,
          capSeconds: 0,
        })
      : null;

  return (
    <Column label="team">
      {/* The program's hours: Plan & hours from January 1, 2027 — the state
          is the workspace's own, so the card that will load is known. */}
      {planHours ? (
        <SettingsCard className="gap-3 bg-[var(--surface-card)]">
          <SettingsCardTitle
            trailing={<Text className="text-[11px]">{planHours.trailing}</Text>}
          >
            Plan &amp; hours
          </SettingsCardTitle>
          {planHours.kind === "none" ? (
            <>
              <div className="flex flex-col gap-1">
                <Text className="text-title">{planHours.title}</Text>
                <Text className="max-w-[46ch] text-[12px] leading-[1.6]">
                  {isStaff ? planHours.staffLine : planHours.playerLine}
                </Text>
              </div>
              {isStaff && (
                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <Button>See plans</Button>
                  <Text className="text-[12px]">
                    or book a call
                    <OutArrow />
                  </Text>
                </div>
              )}
            </>
          ) : (
            <>
              <div className="flex flex-wrap items-baseline gap-2">
                <Text className="text-title-lg">{SAMPLE.hours}</Text>
                <Text className="text-[12px]">
                  left of {SAMPLE.hours} this month
                </Text>
              </div>
              <Box className="h-1.5 w-full rounded-[3px]" />
              <Text className="self-start text-[12px]">
                Breakdown by person ›
              </Text>
              <Text className="mt-3.5 border-t border-[var(--border-hairline)] pt-3.5 text-[11px] leading-[1.5]">
                {`${planHours.footnoteLead}${SUPPORT_EMAIL}.`}
              </Text>
            </>
          )}
        </SettingsCard>
      ) : (
        <SettingsCard className="gap-3.5">
          <div className="flex items-baseline gap-2.5">
            <CardTitle>Program hours</CardTitle>
            <span className="flex-1" />
            <Text className="text-[11px]">Resets Oct 1 · in 18 days</Text>
          </div>
          <div className="flex flex-wrap items-baseline gap-2">
            <Text className="text-title-lg">{SAMPLE.hours}</Text>
            <Text className="text-[12px]">left of {SAMPLE.hours}</Text>
          </div>
          <Box className="h-1.5 w-full rounded-[3px]" />
          <div className="flex items-center gap-2.5">
            <Text className="text-[11px]">3h used · 4 matches · 3 people</Text>
            <span className="flex-1" />
            <Text className="text-[12px] font-medium">Breakdown by person</Text>
            <Box className="size-[11px] rounded-[3px]" />
          </div>
        </SettingsCard>
      )}

      {/* Team identity */}
      {isStaff ? (
        <SettingsCard className="gap-[18px]">
          <div className="flex items-center gap-4">
            <Box className="size-[52px] rounded-[var(--radius-element)]" />
            <div className="min-w-0 flex-1">
              <CardTitle>Team identity</CardTitle>
              <Text className="mt-[3px] text-[11px]">
                Crest, name and home courts — used on team match cards, the
                roster and shared reports.
              </Text>
              <div className="mt-[7px] flex items-center gap-3">
                <Text className="text-[12px] font-medium">Upload a crest</Text>
                <Text className="text-[11px]">
                  PNG, JPG, WebP or SVG · Under 512 KB
                </Text>
              </div>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-5 border-t border-[var(--border-hairline)] pt-4 sm:grid-cols-2 sm:gap-x-6">
            {isOwner ? (
              <>
                <SettingsFieldPending
                  label="Program name"
                  value={name}
                  height={32}
                />
                <SettingsFieldPending label="Squad" value={squad} />
              </>
            ) : (
              <>
                <SettingsFieldPending
                  label="Program name"
                  value={name}
                  height={32}
                  hint={lockedHint}
                />
                <SettingsFieldPending
                  label="Squad"
                  value={squad}
                  height={32}
                  hint={lockedHint}
                />
              </>
            )}
            <SettingsFieldPending
              label="Home venue"
              value={SAMPLE.venue}
              height={32}
            />
            <SettingsFieldPending label="Default surface" value="Hard" />
            <SettingsFieldPending
              label="Conference"
              value={SAMPLE.conference}
              height={conferenceIsSelect ? 34 : 32}
              hint={isOwner ? undefined : lockedHint}
            />
            <SettingsFieldPending
              label="Season"
              value="2026–27"
              height={32}
              hint="Follows the academic year — turns over Aug 1."
            />
          </div>
          <Text className="text-[11px] leading-[1.5]">
            Default surface prefills new duals and tournaments on the schedule.
            {isOwner &&
              " Name, squad and conference are the program's directory record — changing them changes what other schools see."}
          </Text>
        </SettingsCard>
      ) : (
        <SettingsCard className="gap-3.5">
          <div className="flex items-center gap-4">
            <Box className="size-[52px] rounded-[var(--radius-element)]" />
            <CardTitle>Team identity</CardTitle>
          </div>
          <div className="grid grid-cols-1 gap-3.5 border-t border-[var(--border-hairline)] pt-3.5 sm:grid-cols-2 sm:gap-x-6">
            {[
              ["Home venue", SAMPLE.venue],
              ["Default surface", "Hard"],
              ["Conference", SAMPLE.conference],
              ["Season", "2026–27"],
            ].map(([label, value]) => (
              <div key={label} className="flex flex-col gap-1">
                <Text className="text-[11px]">{label}</Text>
                <Text className="text-[13px]">{value}</Text>
              </div>
            ))}
          </div>
        </SettingsCard>
      )}

      {/* Staff */}
      <SettingsCard className="pb-2.5">
        <div className="flex min-h-8 items-center gap-2.5 pb-2.5">
          <CardTitle>Staff</CardTitle>
          <span className="flex-1" />
          {isStaff && (
            <Button>
              <span className="size-3" />
              Invite staff
            </Button>
          )}
        </div>
        <MemberRows
          count={shape.staff}
          first={{ you: isStaff, role: isStaff ? role : "owner" }}
          rest="coach"
          viewerRole={role}
        />
        {(role === "coach" || role === "staff") && (
          <Text className="border-t border-[var(--border-hairline)] pt-3 pb-2 text-[11px] leading-[1.5]">
            {role === "coach"
              ? "Only the owner can change a coach's role."
              : "Only the owner and coaches can change roles."}
          </Text>
        )}
      </SettingsCard>

      {/* Players */}
      <SettingsCard>
        <div className="flex min-h-8 flex-wrap items-center gap-2">
          <CardTitle>Players</CardTitle>
          <span className="flex-1" />
          {isStaff && (
            <div className="flex max-w-full items-center gap-2">
              <Text className="text-[12px]">Anyone can join</Text>
              <Box className="h-8 w-[118px] rounded-[var(--radius-button)]" />
            </div>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5 pt-2.5 pb-3.5">
          <div className="flex flex-wrap gap-1">
            {Array.from({ length: 8 }, (_, i) => (
              <Box key={i} className="size-2 rounded-[2px]" />
            ))}
          </div>
          <Text className="text-[11px]">21 of 25 seats left</Text>
        </div>
        <MemberRows
          count={shape.players}
          first={{ you: !isStaff, role: "player" }}
          rest="player"
          viewerRole={role}
        />
        <Text className="border-t border-[var(--border-hairline)] pt-3 text-[11px] leading-[1.5]">
          {isStaff
            ? "Add or remove players on the Roster"
            : "Only the coaching staff can invite people or change roles."}
        </Text>
      </SettingsCard>

      {isStaff && (
        <SettingsCard className="gap-3.5">
          <SettingsCardTitle>Policies</SettingsCardTitle>
          <CardRow
            label="Who can upload team matches"
            description={withOwnerNote(
              "On-behalf uploads always show “added by”.",
              isOwner,
            )}
            control={
              <PillSelect>
                {uploadPolicyLabel(program?.uploadPolicy ?? "staff")}
              </PillSelect>
            }
          />
          <CardRow
            label="Who can create events"
            description={withOwnerNote(
              "Covers editing, scoring and deleting events too.",
              isOwner,
            )}
            control={
              <PillSelect>
                {uploadPolicyLabel(program?.eventsPolicy ?? "staff")}
              </PillSelect>
            }
          />
          <CardRow
            label="Players see Statistics and Visualizations"
            description="The default for every match. A coach can change one match from its rail."
            control={<Toggle />}
          />
          <CardRow
            label="Players can share match video publicly"
            description="On a match's public link. Staff always can; turning this off takes down any video a player added."
            control={<Toggle />}
          />
          <CardRow
            label="Personal uploads stay private"
            description="The team never sees a player's personal matches."
            control={<Text className="text-[11px]">fixed</Text>}
          />
        </SettingsCard>
      )}

      {isOwner && (
        <SettingsCard className="gap-0 py-4">
          <div className="flex items-center gap-6">
            <div className="min-w-0 flex-1">
              <Text className="text-[12px]">Delete program</Text>
              <Text className="mt-0.5 text-[11px] leading-[1.5]">
                Removes the roster, schedule and every team match. Athlete-owned
                matches stay with the athlete.
              </Text>
            </div>
            <Text className="text-[12px] font-medium">Ask support</Text>
          </div>
        </SettingsCard>
      )}

      {isOwner ? (
        <SettingsCard className="gap-0 py-4">
          <Text className="text-[12px]">Leave team</Text>
          <Text className="mt-0.5 text-[11px] leading-[1.5]">
            You own {name}, so you can&apos;t leave it yet. Use Make owner on a
            coach or staff member under Staff, then leave as a coach.
          </Text>
        </SettingsCard>
      ) : (
        <SettingsCard className="gap-0 py-4">
          <div className="flex items-center gap-6">
            <div className="min-w-0 flex-1">
              <Text className="text-[12px]">Leave team</Text>
              <Text className="mt-0.5 text-[11px] leading-[1.5]">
                {isStaff
                  ? `You'll lose access to ${name}'s matches, roster and settings.`
                  : `You'll lose access to ${name}'s matches and reports.`}{" "}
                Your own uploads stay in your personal workspace.
              </Text>
            </div>
            <Button>Leave team</Button>
          </div>
        </SettingsCard>
      )}

      {role === "player" && (
        <Text className="text-[11px] leading-[1.5]">
          You play for this team. Identity, policies and ownership are the
          coaching staff&apos;s — ask {SAMPLE.personName}, the owner.
        </Text>
      )}
    </Column>
  );
}

/** Same caveat `TeamPoliciesCard` appends for anyone but the owner. */
function withOwnerNote(base: string, canEdit: boolean): string {
  return canEdit ? base : `${base} Only the owner can change this.`;
}

/**
 * Affiliate: the link card, the three earnings rows and a few players. The
 * link and amounts are the viewer's own, so they trace as same-length samples.
 */
export function SettingsAffiliatePending() {
  return (
    <Column label="affiliate">
      <SettingsCard className="gap-3">
        <SettingsCardTitle>Your link</SettingsCardTitle>
        <div className="flex items-center gap-2">
          <Box className="h-[34px] flex-1 rounded-[var(--radius-element)]" />
          <Button>Copy</Button>
        </div>
        <Text className="text-[11px] leading-[1.5]">
          Players who sign up with it get 10% off their plan for a year. Or give
          them your code at checkout: COACHRIVERA. Say you&apos;re paid when you
          share it.
        </Text>
      </SettingsCard>
      <SettingsCard className="pb-2">
        <SettingsCardTitle
          className="pb-3"
          trailing={
            <Text className="text-[11px]">
              15% on new invoices · 7 players paying
            </Text>
          }
        >
          Earnings
        </SettingsCardTitle>
        {[
          ["Pending", "Each payment waits 30 days in case of a refund"],
          ["Next payout", "Approved, sent to your bank around Apr 1"],
          ["Paid to date", "Last paid Mar 1"],
        ].map(([label, detail]) => (
          <div
            key={label}
            className="flex items-center gap-6 border-t border-[var(--border-hairline)] py-3"
          >
            <div className="min-w-0 flex-1">
              <div className="text-[12px] text-[var(--ink-900)]">{label}</div>
              <Text className="mt-0.5 text-[11px] leading-[1.5]">{detail}</Text>
            </div>
            <Text className="text-[13px]">$82.50</Text>
          </div>
        ))}
      </SettingsCard>
      <SettingsCard className="pb-2">
        <SettingsCardTitle className="pb-3">Payouts</SettingsCardTitle>
        <div className="flex items-center gap-6 border-t border-[var(--border-hairline)] py-3">
          <div className="min-w-0 flex-1">
            <Text className="text-[12px]">Chase checking ••4410</Text>
            <Text className="mt-0.5 text-[11px] leading-[1.5]">
              Paid through Stripe. Your tax form comes from Stripe in January.
            </Text>
          </div>
          <Button>Manage in Stripe ↗</Button>
        </div>
      </SettingsCard>
      <SettingsCard className="gap-2">
        <SettingsCardTitle
          className="pb-1"
          trailing={<Text className="text-[11px]">9 signed up · 7 paying</Text>}
        >
          Players
        </SettingsCardTitle>
        {Array.from({ length: 4 }, (_, i) => (
          <div
            key={i}
            className="flex items-center gap-4 border-t border-[var(--border-hairline)] py-2.5"
          >
            <Text className="flex-1 text-[12px]">Maya K.</Text>
            <Text className="flex-1 text-[12px]">Player Verified</Text>
            <Text className="flex-1 text-[12px]">Jan 3</Text>
            <Text className="text-[12px]">$52.50</Text>
          </div>
        ))}
      </SettingsCard>
    </Column>
  );
}
