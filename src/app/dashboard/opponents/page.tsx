import { Suspense } from "react";
import { redirect } from "next/navigation";
import { WidgetBoundary } from "@/components/dashboard/loading/widget-boundary";
import { OpponentsDayZero } from "@/components/dashboard/opponents/opponents-day-zero";
import { OpponentsPageContent } from "@/components/dashboard/opponents/opponents-page-content";
import { OpponentsSkeleton } from "@/components/dashboard/opponents/opponents-skeleton";
import { RememberOpponentsDayZero } from "@/components/dashboard/opponents/opponents-shape-memory";
import { TeamOpponentsPageContent } from "@/components/dashboard/opponents/team-opponents-page-content";
import { getPersonalOpponents } from "@/lib/data/personal-opponents-server";
import { opponentProfileHref } from "@/lib/data/opponent-profile";
import { getTeamOpponents } from "@/lib/data/team-opponents-server";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import { isProgramStaff } from "@/lib/workspace/types";
import { loginRedirectPath } from "@/lib/auth/request-path";

export const metadata = { title: "Opponents" };

/**
 * `?opponent=<group key>` is a link saved while a row opened a drawer; on both
 * pages it redirects to that opponent's profile.
 * `?facedBy=<roster playerId>` (once or repeated) seeds the team page's
 * Faced-by filter; the personal page has no such facet and ignores it.
 */
type OpponentsSearchParams = {
  opponent?: string | string[];
  facedBy?: string | string[];
};

/**
 * One route, two products, decided by the active workspace's kind.
 *
 * ── Personal ────────────────────────────────────────────────────────────────
 * The player's own matches grouped by who was across the net
 * (`personal-opponents-server.ts`): a title row, one table card and a footer
 * line, or the day-zero offer while there is nobody to list. A row opens the
 * opponent's profile (`[playerId]/page.tsx`).
 *
 * ── Team ────────────────────────────────────────────────────────────────────
 * Every opponent player the program's roster has faced
 * (`team-opponents-server.ts`): the same title row, toolbar, table card and
 * footer, over six columns — Opponent · Program · Faced by · Plays · Record ·
 * Last match — with who on the roster met each one as a stack of faces. The
 * filter panel adds Program and Faced by to the personal page's facets, and a
 * row opens the opponent's profile (`[playerId]/page.tsx`). With nobody to list it
 * is the same day-zero offer in the team's words.
 *
 * Not to be confused with `opponents-server.ts`, the program directory and
 * pooled public-record loaders: those are keyed by program and are live
 * elsewhere; this page is players only.
 *
 * ── Loading ─────────────────────────────────────────────────────────────────
 * Each branch streams its one read behind a `Suspense` whose fallback is the
 * page's own skeleton at that branch's tracks, inside a `WidgetBoundary`.
 * There is deliberately no route-level `loading.tsx`: that file would wrap
 * BOTH branches and could only draw one of the two tables.
 */
export default async function OpponentsPage({
  searchParams,
}: {
  searchParams: Promise<OpponentsSearchParams>;
}) {
  const workspace = await getWorkspaceContext();
  if (!workspace) redirect(await loginRedirectPath("/dashboard"));

  if (workspace.active.kind === "team") {
    return (
      <WidgetBoundary label="Opponents">
        <Suspense fallback={<OpponentsSkeleton scope="team" />}>
          <TeamOpponents
            programId={workspace.active.id}
            viewerId={workspace.viewer.id}
            canScout={isProgramStaff(workspace.active)}
            searchParams={searchParams}
          />
        </Suspense>
      </WidgetBoundary>
    );
  }

  return (
    <WidgetBoundary label="Opponents">
      <Suspense fallback={<OpponentsSkeleton />}>
        <PersonalOpponents
          userId={workspace.viewer.id}
          searchParams={searchParams}
        />
      </Suspense>
    </WidgetBoundary>
  );
}

/**
 * The personal page once its one read lands.
 *
 * Day zero is "nobody to list", not "the table happens to be filtered empty":
 * the loader returns no opponents exactly when the account holds no personal
 * match against a named opponent, and that is the state the offer answers.
 */
async function PersonalOpponents({
  userId,
  searchParams,
}: {
  userId: string;
  searchParams: Promise<OpponentsSearchParams>;
}) {
  const [{ opponents, totals }, { opponent }] = await Promise.all([
    getPersonalOpponents(userId),
    searchParams,
  ]);
  const linked =
    typeof opponent === "string"
      ? opponents.find((o) => o.key === opponent)
      : undefined;
  if (linked) redirect(opponentProfileHref(linked));
  if (opponents.length === 0) {
    return (
      <>
        <RememberOpponentsDayZero scope="personal" unnamed={totals.unnamed} />
        <OpponentsDayZero unnamedMatches={totals.unnamed} />
      </>
    );
  }
  return <OpponentsPageContent opponents={opponents} totals={totals} />;
}

/**
 * The team page once its one read lands.
 *
 * Day zero is the same "nobody to list": the loader returns no opponents
 * exactly when no roster player has a match against a named opponent.
 */
async function TeamOpponents({
  programId,
  viewerId,
  canScout,
  searchParams,
}: {
  programId: string;
  viewerId: string;
  /** Program staff — the audience that reads and uploads scouting film. */
  canScout: boolean;
  searchParams: Promise<OpponentsSearchParams>;
}) {
  const [{ opponents, totals }, { opponent, facedBy }] = await Promise.all([
    getTeamOpponents(programId, viewerId),
    searchParams,
  ]);
  // A link saved while a row opened the drawer lands where the row goes now.
  const linked =
    typeof opponent === "string"
      ? opponents.find((o) => o.key === opponent)
      : undefined;
  if (linked) redirect(opponentProfileHref(linked));
  if (opponents.length === 0) {
    return (
      <>
        <RememberOpponentsDayZero scope="team" />
        <OpponentsDayZero scope="team" />
      </>
    );
  }
  return (
    <TeamOpponentsPageContent
      opponents={opponents}
      totals={totals}
      // A profile's "N opponents" link lands already cut to that player.
      initialFacedBy={facedBy ?? null}
      canScout={canScout}
    />
  );
}
