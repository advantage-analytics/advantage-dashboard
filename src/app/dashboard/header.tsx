"use client";

import { useState, useEffect } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useHeaderStatus } from "@/components/dashboard/header-status";
import { useHeaderSlot } from "@/components/dashboard/header-slot";
import { ProfileTrailPending } from "@/components/dashboard/loading/profile-trail-pending";
import {
  ChevronRight,
  ChevronDown,
  Search,
  SlidersHorizontal,
  Timer,
  CircleHelp,
  LogOut,
  Megaphone,
  MessageSquare,
} from "lucide-react";
import { SearchCommandPalette } from "@/components/dashboard/search/search-command-palette";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import { TooltipProvider } from "@/components/ui/tooltip";
import {
  ChromeTooltip,
  CHROME_TOOLTIP_DELAY_MS,
} from "@/components/dashboard/shared/chrome-tooltip";
import { capitalize, cn } from "@/lib/utils";
import { createClient } from "@/lib/supabase/client";
import {
  isDestination,
  navLabel,
  scheduleLeaf,
  settingsSection,
} from "@/lib/dashboard/nav";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { isProgramStaff, workspaceTitle } from "@/lib/workspace/types";
import { whatsNewFor, whatsNewIsNew } from "@/lib/onboarding/whats-new";
import { markTourDone } from "@/app/dashboard/onboarding-actions";
import { WhatsNewPanel } from "@/components/dashboard/whats-new-panel";
import { WorkspaceOptionList } from "@/components/dashboard/workspace-switcher";
import { useRequestLogout } from "@/components/dashboard/logout-dialog";
import { HeaderGreeting } from "@/components/dashboard/header-greeting";
import { BetaHeaderMeter } from "@/components/dashboard/beta-header-meter";
import { MENU_ROW_CLASS, MENU_RULE_CLASS } from "@/lib/ui/menu";
import { showMessages } from "@/components/dashboard/support/support-dialog-mount";
import { FloatMenuLabel } from "@/components/ui/float-menu";
import { PersonAvatar } from "@/components/ui/person-avatar";
import { RolePill } from "@/components/ui/role-pill";
import { StatePill } from "@/components/ui/state-pill";
import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";
import { useConfirmLeave } from "@/components/dashboard/leave-guard-context";
import { isUuid } from "@/lib/admin/validation";

interface MatchCrumb {
  tournamentName: string | null;
  player1Name: string;
  player2Name: string;
}

/**
 * Static children of /dashboard/matches. Next resolves these before the
 * [matchId] dynamic segment, so they are never match ids — the header has to
 * mirror that or it fires a doomed match lookup (and shows a crumb skeleton)
 * on every one of them.
 */
const MATCHES_STATIC_SEGMENTS = new Set(["new"]);

const MATCHES_CRUMB = { label: "Matches", href: "/dashboard/matches" };

/**
 * Label resolved through the shared route table (`navLabel`), never restated:
 * rename Schedule in the rail and this crumb renames with it — the drift
 * `nav.ts` exists to prevent. The literal is only the fallback for a table
 * that no longer lists the route at all.
 */
const SCHEDULE_HREF = "/dashboard/team/schedule";

/** `/dashboard/settings/teams/<id>` — the one settings page nested a level deeper. */
const TEAM_SETTINGS_PAGE = /^\/dashboard\/settings\/teams\/([^/]+)/;
const TEAMS_CRUMB = { label: "Teams", href: "/dashboard/settings/teams" };
const SCHEDULE_CRUMB = {
  label: navLabel(SCHEDULE_HREF) ?? "Schedule",
  href: SCHEDULE_HREF,
};

/**
 * `/dashboard/team/roster/<playerId>` — the player profile. The page publishes
 * its own leading slot (a name, or "Roster › name ⌄ n / N" with a switcher);
 * until that lands the slot holds the trail with its name as a bar
 * (`ProfileTrailPending`), not the "Roster" crumb `navLabel` would
 * prefix-match. A page with no player to name publishes an empty slot
 * (`EmptyHeaderSlot`).
 */
const ROSTER_PROFILE_PAGE = /^\/dashboard\/team\/roster\/[^/]+$/;

/** An opponent's profile, the same page and the same slot, from Opponents. */
const OPPONENT_PROFILE_PAGE = /^\/dashboard\/opponents\/[^/]+$/;

/**
 * An event and its two flows: `/dashboard/team/schedule/<id>`, `/<id>/edit`,
 * `/<id>/score`. Those pages publish "Schedule › vs Stanford (› Edit)" through
 * `EventHeaderSlot`, because only the page's server read knows the event's
 * name; the slot stays empty until it lands. The
 * create screens (`/new…`) and a single match (`/single/<id>`) are not events
 * and keep the static trail below.
 */
const EVENT_PAGE =
  /^\/dashboard\/team\/schedule\/(?!new(?:\/|$)|single(?:\/|$))[^/]+(?:\/(?:edit|score))?$/;

/**
 * The crumb for any page that is simply a navigation destination.
 *
 * Labels come from the shared route table rather than a second list here. The
 * ordered `if` chain this replaces had to test `/dashboard/team/settings`
 * before `/dashboard/settings` or the wrong crumb won, and it had already
 * drifted — the sidebar said "Help Center" where this said "Help".
 */
function getStaticBreadcrumbs(
  pathname: string,
): { label: string; href?: string }[] {
  if (pathname === "/dashboard") return [];
  // Pages that are steps within a destination rather than ones themselves:
  // the match wizard here, the schedule create screens just below.
  if (pathname === "/dashboard/matches/new") {
    return [MATCHES_CRUMB, { label: "New match" }];
  }

  // The schedule subtree: a leaf crumb for the create screens (the table
  // lives in nav.ts with the other route labels), and just the linked
  // Schedule crumb for the single-match page. An event and its edit and score
  // flows never reach here — they publish their own trail with the event's
  // name (`EVENT_PAGE` above).
  if (pathname.startsWith(`${SCHEDULE_HREF}/`)) {
    const leaf = scheduleLeaf(pathname);
    return leaf ? [SCHEDULE_CRUMB, { label: leaf }] : [SCHEDULE_CRUMB];
  }

  // Settings is the one destination with sub-pages of its own, so the trail
  // reaches them: "Settings › Usage" rather than six pages all called Settings.
  const section = settingsSection(pathname);
  if (section) {
    return [
      { label: "Settings", href: "/dashboard/settings" },
      { label: section.label },
    ];
  }

  const label = navLabel(pathname);
  return label ? [{ label }] : [];
}

export function Header({ activitySlot }: { activitySlot: React.ReactNode }) {
  const pathname = usePathname();
  const headerStatus = useHeaderStatus();
  const headerSlot = useHeaderSlot();
  const { active, available, viewer } = useWorkspace();

  // A program's own settings page names the program as the third crumb —
  // resolved from the workspaces the client already holds, like the settings
  // layout's title, so the trail and the title cannot disagree.
  const teamSettingsId = pathname.match(TEAM_SETTINGS_PAGE)?.[1] ?? null;
  const teamSettingsProgram = teamSettingsId
    ? available.find(
        (workspace) =>
          workspace.kind === "team" && workspace.id === teamSettingsId,
      )
    : undefined;
  const requestLogout = useRequestLogout();

  const [isProfileOpen, setIsProfileOpen] = useState(false);
  // What's new takes the account menu's place in the same popover.
  const [showsNews, setShowsNews] = useState(false);
  const [newsOpened, setNewsOpened] = useState(false);
  const [loadedAt] = useState(() => Date.now());
  const newsIsNew =
    !newsOpened &&
    whatsNewIsNew({
      seenAt: viewer.whatsNewSeenAt,
      joinedAt: viewer.joinedAt,
      now: loadedAt,
    });
  const openWhatsNew = () => {
    setShowsNews(true);
    setNewsOpened(true);
    // Never throws by contract; a failed write only says New again.
    if (newsIsNew) void markTourDone("whats-new").catch(() => undefined);
  };
  // Breadcrumbs and the account menu ask first while an upload screen is busy.
  const guardLeave = useConfirmLeave();
  /** A menu link: when the guard takes the click, the menu gives way to it. */
  const guardMenuLink =
    (href: string, label: string) => (event: React.MouseEvent) => {
      if (guardLeave(event, href, label)) setIsProfileOpen(false);
    };
  const [matchCrumb, setMatchCrumb] = useState<MatchCrumb | null>(null);
  const [matchCrumbLoading, setMatchCrumbLoading] = useState(false);
  const [isMac, setIsMac] = useState<boolean | null>(null);
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  const matchesChildSegment =
    pathname.match(/^\/dashboard\/matches\/([^/]+)/)?.[1] ?? null;

  const isMatchDetailPage =
    matchesChildSegment !== null &&
    !MATCHES_STATIC_SEGMENTS.has(matchesChildSegment);

  const matchId = isMatchDetailPage ? matchesChildSegment : null;

  useEffect(() => {
    const platform =
      (navigator as Navigator & { userAgentData?: { platform: string } })
        .userAgentData?.platform ?? navigator.platform;
    setIsMac(/mac/i.test(platform));
  }, []);

  // Fetch match breadcrumb data
  useEffect(() => {
    // The sample match, or a mistyped address: no row to name the crumb from.
    if (!matchId || !isUuid(matchId)) {
      setMatchCrumb(null);
      setMatchCrumbLoading(false);
      return;
    }
    setMatchCrumbLoading(true);
    async function fetchMatchCrumb() {
      try {
        const supabase = createClient();
        const { data } = await supabase
          .from("matches")
          .select("tournament_name, player1_name, player2_name")
          .eq("id", matchId)
          .maybeSingle();
        if (data) {
          setMatchCrumb({
            tournamentName: data.tournament_name,
            player1Name: data.player1_name,
            player2Name: data.player2_name,
          });
        }
      } finally {
        setMatchCrumbLoading(false);
      }
    }
    fetchMatchCrumb();
  }, [matchId]);

  // Both Homes greet here — the personal one on /dashboard (Pa2) and the
  // program's on /dashboard/team (Ta3). Each page then opens on a title in
  // its own body rather than a salutation, so the largest type on the first
  // screen is a statistic. Kind AND path, never one alone: a team workspace
  // on /dashboard is mid-redirect, and a personal one on /dashboard/team is
  // about to be sent home.
  const showGreeting =
    (pathname === "/dashboard" && active.kind === "personal") ||
    (pathname === "/dashboard/team" && active.kind === "team");
  // What the greeting names beside the date: "Personal", or the program and
  // its squad — "Meridian State · Men's tennis". Off `workspaceTitle`, so the
  // greeting and the title slot can never spell one workspace two ways.
  //
  // The qualifier is dropped on a personal workspace, where it is the viewer's
  // own name and the greeting two words to the left has already said it. The
  // dots are this slot's own grammar: here the workspace joins a run of micro
  // facts ending in the date, where the title slot sets name and qualifier in
  // two type sizes and needs no separator between them.
  const greetingTitle = workspaceTitle(active, viewer);
  const greetingWorkspace =
    active.kind === "team" && greetingTitle.qualifier
      ? `${greetingTitle.name} · ${greetingTitle.qualifier}`
      : greetingTitle.name;

  // A page that publishes its own leading slot outranks every treatment below
  // — see `header-slot.tsx`. The profile route is the one that does, and
  // while its page is on its way the slot holds the trail's own skeleton.
  const profileFrom = ROSTER_PROFILE_PAGE.test(pathname)
    ? "roster"
    : OPPONENT_PROFILE_PAGE.test(pathname)
      ? "opponents"
      : null;
  const pageOwnsSlot =
    headerSlot !== null || profileFrom !== null || EVENT_PAGE.test(pathname);

  /**
   * The leading slot answers "where am I" once, never twice.
   *
   * A rail destination already lights its own row in the sidebar and names
   * itself in display type in its own body, so a trail reading "Statistics"
   * above a page reading "Statistics" spends the slot restating what two other
   * things on screen already say. The workspace is the one fact the page body
   * never states — so that is what a destination gets. A position *inside* a
   * flow (`matches/[matchId]`, the upload wizard, the schedule create screens)
   * has a path worth tracing and nothing else on screen tracing it, so it
   * keeps the trail. `isDestination` matches exactly, never by prefix, for
   * precisely that reason. The two treatments are alternatives and never both:
   * a trail *and* a title in one slot reads as two competing answers to the
   * same question.
   *
   * This is a broadening. The `WORKSPACE_TITLE_PATHS` set it replaces held
   * three paths, and its own comment said Statistics, Ask and Help stayed on
   * crumbs because "their bodies do not all carry a display-type title to
   * displace". That was true when it was written and is not true now: every
   * rail destination was checked before this rule went in, and each one names
   * itself. `ComingSoonPage` renders `<h1 class="text-display">` for
   * Statistics, Ask and Opponents; Help, Roster and Schedule carry their own.
   * That premise is what the rule rests on — a destination whose body stops
   * naming itself has no name on screen at all, so check the body before
   * adding a row to the rail.
   *
   * `showGreeting` is tested first, and that order is load-bearing. Design 9g
   * gave destinations the workspace title; 1a–1g extended it to the personal
   * pair on Home, where "Personal · <name>" is the line saying *whose data* —
   * the seam a claimed college player crosses with a second workspace one
   * click away. Platform Audit Pa2 then promoted that page's greeting into
   * this slot ("Good morning, Jordan", with "Personal · Monday, Aug 24"
   * beside it), so the personal Home has a third treatment that outranks the
   * title.
   *
   * ── The two per-path exceptions, and why there are two ──────────────────
   * `showGreeting` above, and the two profile pages in `pageOwnsSlot`. The
   * second exists because a page that fills this slot itself
   * (`header-slot.tsx`) can only publish from an effect, so between the
   * route resolving and that effect there is a frame where the slot is empty
   * and the fallback below would draw "Roster" — the crumb the page is about
   * to replace with a person's name. Suppressing it needs an answer during
   * render, and the path is the only one available then.
   *
   * A `claimed` flag on the slot context was weighed as the general form and
   * rejected: a claim is also an effect, so it would move the flash rather
   * than remove it. Keep the count at two — a third path here means the slot
   * mechanism needs a render-time signal, not another regex.
   */
  const title =
    !showGreeting && !pageOwnsSlot && isDestination(pathname)
      ? workspaceTitle(active, viewer)
      : null;

  // A match detail page is one page. `matches/[matchId]/` has no
  // sub-directories — only error/layout/loading/not-found/page — so the trail
  // that used to be built here for insights/performance/statistics/video/visuals
  // matched routes that cannot be reached.
  const breadcrumbs: { label: string; href?: string }[] =
    title || showGreeting || pageOwnsSlot
      ? []
      : isMatchDetailPage && matchCrumb
        ? [
            MATCHES_CRUMB,
            // A match filed with no event has no event crumb — never a placeholder.
            ...(matchCrumb.tournamentName
              ? [{ label: matchCrumb.tournamentName }]
              : []),
            { label: `${matchCrumb.player1Name} vs ${matchCrumb.player2Name}` },
          ]
        : teamSettingsProgram
          ? [
              { label: "Settings", href: "/dashboard/settings" },
              TEAMS_CRUMB,
              { label: teamSettingsProgram.name },
            ]
          : getStaticBreadcrumbs(pathname);

  // Radix handles Escape, outside-click and focus return; a client-side
  // navigation from a menu item is the one dismissal it cannot see.
  useEffect(() => {
    setIsProfileOpen(false);
  }, [pathname]);

  // Keyboard shortcut: Cmd+K (search). Cmd+\ (sidebar collapse) belongs to
  // SidebarStateProvider, which owns the toggle now that it lives in the rail.
  useEffect(() => {
    function handleShortcuts(event: KeyboardEvent) {
      if (!(event.metaKey || event.ctrlKey)) return;
      if (event.key === "k") {
        event.preventDefault();
        setIsSearchOpen(true);
      }
    }
    document.addEventListener("keydown", handleShortcuts);
    return () => document.removeEventListener("keydown", handleShortcuts);
  }, []);

  return (
    <>
      <header
        /* `shrink-0` is load-bearing: the bar is a flex item in the shell's
           scrolling column, so without it the 44px height is only a starting
           size and the row squeezes down to whatever its tallest control needs
           (33px — the avatar). The old `py-4` hid this by accident, by pushing
           the content-size suggestion past 44 so the automatic minimum pinned
           there. Spec reads "44px sticky", so say it outright.

           `px-6`: every Platform Audit frame (Pa2, Pb2, Tb4, Tc2 and the 21a
           round before them) draws the bar at `padding: 0 24px`; the 16px an
           older spec named was the drift the audit caught.

           The bottom edge is the hairline the frames draw, and it stays that
           hairline on scroll — firming it up to a darker rule once the column
           moved read as the bar changing colour under the reader. */
        className="sticky top-0 z-30 flex h-[var(--header-h)] shrink-0 items-center justify-between gap-4 border-b border-[var(--border-hairline)] bg-white px-6 max-md:gap-2 max-md:px-4"
      >
        {/* Left: the workspace title, or breadcrumbs — one or the other, never
            both. The collapse toggle moved into the sidebar's bottom group,
            where it never shifts relative to Settings and Help. */}
        <div className="flex min-w-0 flex-1 items-center">
          {headerSlot ??
            (profileFrom && <ProfileTrailPending from={profileFrom} />)}

          {showGreeting && <HeaderGreeting workspaceName={greetingWorkspace} />}

          {/* Workspace first and heaviest; the qualifier — the squad on a team,
              the viewer's name on a personal one — trails it in micro type with
              no dash or dot, because the pair reads as one name rather than two
              facts. The qualifier is dropped entirely — not emptied — where
              there is none, so `gap-2` has nothing to space. */}
          {title && (
            <span className="inline-flex min-w-0 items-baseline gap-2">
              {/* No screen-reader separator between the two spans, and none
                  needed: both are flex items, so both blockify and already
                  announce as separate nodes. `element.textContent` runs them
                  together, but nothing reads that — check the accessibility
                  tree before "fixing" it. Naming the pair is the rail's job;
                  its trigger already announces the workspace by name. */}
              <span className="min-w-0 truncate text-[12px] font-medium text-[var(--ink-900)]">
                {title.name}
              </span>
              {title.qualifier && (
                /* `text-micro` bakes in --ink-500, which colors.css reserves
                   for decoration at 3.54:1 — and nothing in this slot is
                   decoration. On a team it is the only thing telling a school's
                   men's and women's workspaces apart; on a personal one it is
                   the only thing telling you whose data you are looking at,
                   since every personal workspace is called "Personal".
                   --ink-600 is the documented AA-gap token, 4.83:1. One step
                   darker than the frames draw it, deliberately: contrast is a
                   floor, and one rule in one slot beats two. Inline because the
                   DS class is unlayered and beats a Tailwind colour utility. */
                /* Under 768px (Ask is the one page a phone reaches) the
                   header is 326px beside the icon rail, and the qualifier is
                   what gives way so the account menu is not cut off. */
                <span
                  className="text-micro whitespace-nowrap max-md:hidden"
                  style={{ color: "var(--ink-600)" }}
                >
                  {title.qualifier}
                </span>
              )}
            </span>
          )}

          {isMatchDetailPage && matchCrumbLoading && !matchCrumb && (
            <PendingRegion
              label="breadcrumb"
              innerClassName="flex items-center gap-1.5"
            >
              <PendingBar className="h-3 w-14 rounded-[var(--radius-cell)]" />
              <ChevronRight
                className="h-3 w-3 shrink-0 text-[#CCCCCC]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <PendingBar className="h-3 w-24 rounded-[var(--radius-cell)]" />
              <ChevronRight
                className="h-3 w-3 shrink-0 text-[#CCCCCC]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <PendingBar className="h-3 w-32 rounded-[var(--radius-cell)]" />
            </PendingRegion>
          )}

          {breadcrumbs.length > 0 &&
            !(isMatchDetailPage && matchCrumbLoading) && (
              <nav
                aria-label="Breadcrumb"
                className="flex min-w-0 items-center gap-0.5 text-[11px] font-normal"
              >
                {breadcrumbs.map((crumb, i) => (
                  <span
                    key={i}
                    className={cn(
                      "flex items-center gap-0.5",
                      // A link's word never truncates, so its box must not
                      // shrink either, or the next crumb prints over it. An
                      // event's name gives way before the page's own.
                      crumb.href
                        ? "shrink-0"
                        : i < breadcrumbs.length - 1
                          ? "min-w-0 shrink-[3]"
                          : "min-w-0",
                    )}
                  >
                    {i > 0 && (
                      <ChevronRight
                        className="h-3 w-3 shrink-0 text-[#CCCCCC]"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                    )}
                    {crumb.href ? (
                      <Link
                        href={crumb.href}
                        onClick={(event) =>
                          guardLeave(event, crumb.href!, crumb.label)
                        }
                        className="shrink-0 text-[var(--ink-600)] transition-colors duration-[var(--duration-hover)] hover:text-[#525252]"
                      >
                        {crumb.label}
                      </Link>
                    ) : (
                      <span
                        className={cn(
                          "truncate",
                          i === breadcrumbs.length - 1
                            ? "text-[#0D0D0D]"
                            : "text-[var(--ink-600)]",
                        )}
                      >
                        {crumb.label}
                      </span>
                    )}
                  </span>
                ))}
              </nav>
            )}
        </div>

        {/* Right: page status + beta + search + activity + profile.

            One TooltipProvider around the cluster rather than one per control:
            it owns the skip-delay timer, so moving from Search to Activity
            answers instantly instead of serving the 400ms reveal twice. */}
        <TooltipProvider delayDuration={CHROME_TOOLTIP_DELAY_MS}>
          <div className="flex shrink-0 items-center gap-1.5">
            {/* Whatever the current page wants said up here — the upload wizard's
                "Draft saved", and nothing else so far. */}
            {headerStatus && (
              <span className="mr-1.5 text-[11px] text-[var(--ink-600)]">
                {headerStatus}
              </span>
            )}
            {/* The way back to the beta terms, with this month's video hours
                left. Leads the controls because it is the account's standing,
                not a tool. */}
            <BetaHeaderMeter />
            {/* Named, not just an icon — a bare magnifier does not say what it
                searches, and the palette covers matches, players and help.

                The shortcut is in the tooltip rather than a keycap in the bar:
                it is worth knowing once, not worth a permanent grey chip in the
                chrome. `isMac` still decides which one it names. */}
            <ChromeTooltip
              label="Search"
              detail="Matches, players, help"
              shortcut={isMac === null ? undefined : isMac ? "⌘K" : "⌃K"}
            >
              <button
                onClick={() => setIsSearchOpen(true)}
                className="group flex h-7 cursor-pointer items-center gap-[7px] rounded-[var(--radius-element)] px-2 text-[var(--ink-500)] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-700)] focus-visible:outline-none active:scale-[0.97] touch:hit-area"
              >
                <Search
                  className="h-[14px] w-[14px]"
                  strokeWidth={1.5}
                  aria-hidden="true"
                />
                {/* Read, not drawn, under 768px: the magnifier carries it
                    there, and the bar has no room for the word. */}
                <span className="text-[12px] text-[var(--ink-600)] transition-colors duration-[var(--duration-fast)] group-hover:text-[var(--ink-700)] max-md:sr-only">
                  Search
                </span>
              </button>
            </ChromeTooltip>

            {activitySlot}

            <span
              aria-hidden="true"
              className="mx-0.5 h-3.5 w-px bg-[var(--border-medium)]"
            />

            {/* Profile.

                Radix, like the two menus beside it. This was ~100 lines of
                bespoke chrome — an outside-click listener, an Escape handler, a
                manual Tab/Arrow/Home/End focus trap and a hand-built enter/exit
                animation — sitting in the same flex row as two Popovers that get
                all of it for free, plus portalling and focus return that the
                hand-rolled version never had. Three adjacent menus, three
                dismissal behaviours. */}
            <Popover
              open={isProfileOpen}
              onOpenChange={(open) => {
                setIsProfileOpen(open);
                // Always the menu first; the panel is one row into it.
                if (open) setShowsNews(false);
              }}
            >
              <PopoverTrigger asChild>
                <button
                  className={cn(
                    "flex cursor-pointer items-center gap-[5px] rounded-full py-[3px] pr-1.5 pl-[3px] transition-colors duration-[var(--duration-fast)] hover:bg-[var(--surface-subtle)] focus-visible:outline-none active:scale-[0.97] touch:hit-area",
                    isProfileOpen && "bg-[var(--surface-subtle)]",
                  )}
                  aria-label="Account menu"
                >
                  <PersonAvatar
                    initials={viewer.initials}
                    photoUrl={viewer.avatarUrl}
                    className="size-[26px] text-[9px]"
                  />
                  <ChevronDown
                    className={cn(
                      "size-3 transition-transform duration-[var(--duration-hover)]",
                      isProfileOpen
                        ? "rotate-180 text-[var(--ink-600)]"
                        : "text-[var(--ink-400)]",
                    )}
                    strokeWidth={1.5}
                    aria-hidden="true"
                  />
                </button>
              </PopoverTrigger>

              {/* 288px on the popover primitive's own surface. This used to
                  override the primitive to a 12px radius and the medium border,
                  as the activity tray did; both now take the 14px hairline the
                  primitive draws, so the two menus that open 6px apart are one
                  object. Two rules, not four: identity | workspaces | everything
                  else, with Sign out in the last run rather than behind a third
                  hairline of its own. */}
              <PopoverContent
                align="end"
                sideOffset={6}
                className={showsNews ? "w-[360px] p-0" : "w-[288px] p-2"}
              >
                {showsNews ? (
                  <WhatsNewPanel
                    entries={whatsNewFor(active)}
                    staff={isProgramStaff(active)}
                    onLeave={() => setIsProfileOpen(false)}
                  />
                ) : (
                  <>
                    {/* Identity. Role and plan ride the name's line rather than
                    claiming a padded band beneath it — the chips are facts about
                    the person, and a row of their own read as a third section. */}
                    <div className="flex items-center gap-3 px-3 py-2.5">
                      <PersonAvatar
                        initials={viewer.initials}
                        photoUrl={viewer.avatarUrl}
                        className="size-9 text-[11px]"
                      />
                      <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
                        <div className="flex min-w-0 items-center gap-1.5">
                          <span className="min-w-0 truncate text-[13px] font-medium text-[var(--ink-900)]">
                            {viewer.name}
                          </span>
                          {/* Role is a program standing — a personal workspace has
                          no one to have standing over, so it carries only the
                          plan. */}
                          {active.kind === "team" && (
                            <RolePill role={active.role} className="shrink-0" />
                          )}
                          <StatePill className="shrink-0">
                            {capitalize(viewer.plan)}
                          </StatePill>
                        </div>
                        <span className="truncate text-[11px] text-[var(--ink-600)]">
                          {viewer.email}
                        </span>
                      </div>
                    </div>

                    <div className={cn(MENU_RULE_CLASS, "mt-1")} />

                    {/* Absent, not a list of one. A viewer holding a single
                    workspace has nothing to switch to, and a lone row with a
                    tick beside it is chrome that answers nothing. The block
                    appears the moment a second workspace does. */}
                    {available.length > 1 && (
                      <>
                        <FloatMenuLabel className="px-3 pt-3">
                          Workspace
                        </FloatMenuLabel>
                        {/* Scrolls at four rows rather than growing the menu — a
                        coach on five programs still gets a menu that fits. */}
                        <div className="max-h-[140px] overflow-y-auto">
                          <WorkspaceOptionList
                            onSwitched={() => setIsProfileOpen(false)}
                          />
                        </div>
                        <div className={cn(MENU_RULE_CLASS, "my-2")} />
                      </>
                    )}

                    <Link
                      href="/dashboard/settings/preferences"
                      onClick={guardMenuLink(
                        "/dashboard/settings/preferences",
                        "Preferences",
                      )}
                      className={MENU_ROW_CLASS}
                    >
                      <SlidersHorizontal
                        className="size-[14px] text-[var(--ink-600)]"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      Preferences
                    </Link>
                    <Link
                      href="/dashboard/settings/usage"
                      onClick={guardMenuLink(
                        "/dashboard/settings/usage",
                        "Usage",
                      )}
                      className={MENU_ROW_CLASS}
                    >
                      <Timer
                        className="size-[14px] text-[var(--ink-600)]"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      Usage &amp; quota
                    </Link>
                    <Link
                      href="/dashboard/help"
                      onClick={guardMenuLink("/dashboard/help", "Help")}
                      className={MENU_ROW_CLASS}
                    >
                      <CircleHelp
                        className="size-[14px] text-[var(--ink-600)]"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      Help
                    </Link>
                    {/* Turns this popover into the panel rather than opening a
                    second one over it. */}
                    <button
                      type="button"
                      onClick={openWhatsNew}
                      className={MENU_ROW_CLASS}
                    >
                      <Megaphone
                        className="size-[14px] text-[var(--ink-600)]"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      <span className="flex-1 text-left">What’s new</span>
                      {newsIsNew && <StatePill>New</StatePill>}
                    </button>
                    {/* Opens the dialog the shell mounts, by setting the param
                    it reads — the same door a deep link and the activity
                    tray use. Not a navigation, so no leave guard. */}
                    <button
                      type="button"
                      onClick={() => {
                        setIsProfileOpen(false);
                        showMessages(true);
                      }}
                      className={MENU_ROW_CLASS}
                    >
                      <MessageSquare
                        className="size-[14px] text-[var(--ink-600)]"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      Message Advantage
                    </button>
                    <button
                      onClick={() => {
                        setIsProfileOpen(false);
                        requestLogout();
                      }}
                      className={cn(MENU_ROW_CLASS, "text-[var(--ink-700)]")}
                    >
                      <LogOut
                        className="size-[14px] text-[var(--ink-600)]"
                        strokeWidth={1.5}
                        aria-hidden="true"
                      />
                      Sign out
                    </button>
                  </>
                )}
              </PopoverContent>
            </Popover>
          </div>
        </TooltipProvider>
      </header>

      <SearchCommandPalette
        open={isSearchOpen}
        onOpenChange={setIsSearchOpen}
      />
    </>
  );
}
