import { redirect } from "next/navigation";
import {
  enrichMatches,
  loadMatchesListRows,
  withRosterProfiles,
  withViewerSide,
} from "@/lib/data/matches-page-server";
import {
  loadVerificationPending,
  withVerificationPending,
} from "@/lib/data/match-verification-server";
import { WidgetBoundary } from "@/components/dashboard/loading/widget-boundary";
import { Suspense } from "react";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import { canUploadForProgram } from "@/lib/workspace/types";
import { isPracticeMatch, isScoutingMatch } from "@/lib/matches/match-type";
import {
  type DisplayMatch,
  transformDbMatch,
} from "@/lib/data/matches-list-types";
import { MatchesPageContent } from "@/components/dashboard/matches/matches-page-content";
import { MatchesTitleRow } from "@/components/dashboard/matches/matches-title-row";
import { MatchesDayZeroPage } from "@/components/dashboard/matches/matches-day-zero";
import { PresenceReport } from "@/components/dashboard/presence-provider";
import { MatchesSkeleton } from "@/components/dashboard/matches/matches-skeleton";
import { matchesListShape } from "@/components/dashboard/matches/match-list-layout";
import { draftHref } from "@/components/dashboard/matches/draft-href";
import {
  OPPONENT_MATCHES_PARAM,
  opponentMatchesCut,
  type OpponentMatchesCut,
} from "@/lib/data/opponent-profile";
import { getOpponentRows } from "@/lib/data/opponent-profile-server";
import { listMatchDrafts } from "@/lib/wizard/actions";
import { loginRedirectPath } from "@/lib/auth/request-path";

export const metadata = { title: "Matches" };

/**
 * The matches list, scoped to whichever workspace is active.
 *
 * It used to filter on `created_by = auth.uid()` and nothing else — a personal
 * predicate written into the page. That is why `TEAM_NAV` carried no Matches
 * entry: pointing a team menu at a personal list would have shown a coach their
 * own uploads presented as the program's, which is the wrong-attribution
 * failure `docs/ui-revamp-guardrails.md` warns about. The cost was that inside
 * a program NOBODY had a route to any match list, players included.
 *
 * ── The two scopes ──────────────────────────────────────────────────────────
 * Personal — `created_by = me AND program_id IS NULL`. The second half is new
 * and load-bearing: a coach's program upload belongs to the program, and
 * listing it here too would put one match in two workspaces with different
 * meanings. `matches.program_id` is nullable precisely so "no program" is the
 * personal workspace.
 *
 * Team — `program_id = <active program>`, and nothing else. Who may READ which
 * of those rows is already decided by `visible_match_ids()`: every member of
 * the program reads that program's matches, staff and player alike. Repeating
 * that rule here would be a second answer that can drift from the one actually
 * enforcing it.
 *
 * What a team keeps from its PLAYERS (a held match, and under "own matches
 * only" a teammate's match) row security answers too, since 20261217120000
 * and 20261217140000 (`kept_from_me_ids()`). `loadMatchesListRows`
 * (`matches-page-server.ts`) applies the same rule again in TypeScript, so
 * this page's counts and empty states agree with what the database returns.
 *
 * ── A known limit, not an oversight ─────────────────────────────────────────
 * The realtime subscription filters `created_by=eq.<viewer>`, because
 * `processing_jobs` has no program column to filter on and Realtime takes only
 * simple column predicates. So in a team workspace a coach sees live progress
 * for their own uploads and needs a refresh for a player's. `players_can_upload`
 * defaults to false, which makes the coach the uploader in the ordinary case;
 * closing the gap properly means a program column on `processing_jobs`, not a
 * fan-out of per-match channels.
 */
const RECORD_ID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function MatchesPage({
  searchParams,
}: {
  searchParams: Promise<{
    match?: string | string[];
    draft?: string | string[];
    [OPPONENT_MATCHES_PARAM]?: string | string[];
  }>;
}): Promise<React.JSX.Element> {
  const workspace = await getWorkspaceContext();
  if (!workspace) redirect(await loginRedirectPath("/dashboard"));
  // `?match=` and `?draft=` opened the list's peek drawer until 2026-11-17.
  // The rows travel now, so a link saved from then lands where its row goes:
  // the match's report (below, once the rows are read: a match this workspace
  // does not list stays on the list), or the draft's wizard.
  const {
    match: linkedMatch,
    draft: linkedDraft,
    [OPPONENT_MATCHES_PARAM]: versus,
  } = await searchParams;
  if (typeof linkedDraft === "string" && RECORD_ID.test(linkedDraft)) {
    redirect(
      draftHref(
        linkedDraft,
        workspace.active.kind === "team" ? "team" : "personal",
      ),
    );
  }
  const user = workspace.viewer;
  const supabase = await createClient();
  const isTeam = workspace.active.kind === "team";
  // The rows of this scope, less the ones the team keeps from a player (a
  // held match, or a teammate's under "own matches only"): the loader owns
  // both the query and that rule.
  const [drafts, rows] = await Promise.all([
    listMatchDrafts({ programId: isTeam ? workspace.active.id : null }),
    loadMatchesListRows(supabase, {
      programId: isTeam ? workspace.active.id : null,
      role: workspace.active.role,
      viewerId: user.id,
    }),
  ]);
  if (
    typeof linkedMatch === "string" &&
    rows.some((row) => row.id === linkedMatch)
  ) {
    redirect(`/dashboard/matches/${linkedMatch}`);
  }
  const matches = rows
    .map((row) => transformDbMatch(row, user.id))
    .filter((m): m is DisplayMatch => m !== null);
  // Day zero, both scopes: the offer over the list's shape, no title row —
  // the same composition Home draws, so a player meets one offer wherever
  // they land. A draft counts as a match in flight, so it keeps the list.
  //
  // The team scope used to fall through to `EmptyMatches` here, because its
  // day zero had not been designed. It has now, and it is the same one: only
  // the sentence and the action pair differ (`MatchesDayZero`'s header). What
  // changes on the team side is who gets a pair at all — `canUploadForProgram`
  // is the same predicate the wizard itself enforces, so the offer never opens
  // a door the next page closes.
  //
  // The route's loading fallback draws this same page when the layout's
  // presence read says the scope is empty; the report keeps that read honest
  // across client navigation.
  const report = (
    <PresenceReport
      workspaceId={workspace.active.id}
      matches={matches.length > 0}
      drafts={drafts.length > 0}
    />
  );
  if (matches.length === 0 && drafts.length === 0) {
    return (
      <>
        {report}
        <MatchesDayZeroPage
          scope={isTeam ? "team" : "personal"}
          canUpload={isTeam ? canUploadForProgram(workspace.active) : true}
        />
      </>
    );
  }

  // Start the slower reads once. Title counts and the list share their result;
  // the frame no longer waits for opponent profiles and analysis reconciliation.
  // Both scopes turn their rows to "you": the viewer's own seat on a
  // personal list, the program's player on a team one (`toTeamSide`) — the
  // seat the match page calls "you", so row, drawer and report agree.
  // "Verification pending" is one batched read for the whole list, started
  // beside the enrichment rather than after it, and never fatal.
  const pending = loadVerificationPending(
    supabase,
    rows.map((row) => row.id),
  );
  const enriched = withVerificationPending(
    isTeam
      ? withRosterProfiles(
          supabase,
          workspace.active.id,
          enrichMatches(supabase, rows, user),
          rows,
        )
      : withViewerSide(rows, user.id, enrichMatches(supabase, rows, user)),
    pending,
  );
  // An opponent profile's "Matches" link: which matches that id is about is
  // the Opponents page's own answer, read only when the link asks. A read that
  // fails lists everything rather than failing the page.
  const opponentCut =
    isTeam && typeof versus === "string"
      ? getOpponentRows(workspace.active.id, user.id).then(
          ({ opponents }) => opponentMatchesCut(opponents, versus),
          (cause) => {
            console.error("[matches] could not read the opponent cut", cause);
            return null;
          },
        )
      : Promise.resolve(null);
  const scope = isTeam ? "team" : "personal";
  const canUpload = !isTeam || canUploadForProgram(workspace.active);
  const scopeKey = `${user.id}:${workspace.active.id}`;
  // Counted already, so the fallback draws the first page at its real size.
  const shape = matchesListShape(
    matches.map((m) => m.date),
    drafts.map((d) => d.matchDate),
  );
  return (
    <div className="flex w-full flex-1 bg-[var(--surface-card)]">
      {report}
      <div className="flex min-w-0 flex-1 flex-col gap-[18px] px-8 pt-5 pb-6 xl:px-14">
        <WidgetBoundary key={`title:${scopeKey}`} label="Match summary">
          <Suspense
            fallback={<MatchesTitleRow scope={scope} canUpload={canUpload} />}
          >
            <MatchesResolvedTitle
              enriched={enriched}
              scope={scope}
              canUpload={canUpload}
            />
          </Suspense>
        </WidgetBoundary>
        <WidgetBoundary key={scopeKey} label="Matches">
          <Suspense fallback={<MatchesSkeleton scope={scope} shape={shape} />}>
            <MatchesResolvedContent
              enriched={enriched}
              drafts={drafts}
              userId={user.id}
              scope={scope}
              scopeKey={scopeKey}
              opponentCut={opponentCut}
            />
          </Suspense>
        </WidgetBoundary>
      </div>
    </div>
  );
}

async function MatchesResolvedTitle({
  enriched,
  scope,
  canUpload,
}: {
  enriched: Promise<DisplayMatch[]>;
  scope: "team" | "personal";
  canUpload: boolean;
}) {
  const readyMatches = (await enriched).map((m) => ({
    id: m.id,
    status: m.analysis?.status,
    practice: isPracticeMatch(m.matchType),
    scouting: isScoutingMatch(m),
  }));
  return (
    <MatchesTitleRow
      scope={scope}
      canUpload={canUpload}
      readyMatches={readyMatches}
    />
  );
}
async function MatchesResolvedContent({
  enriched,
  drafts,
  userId,
  scope,
  scopeKey,
  opponentCut,
}: {
  enriched: Promise<DisplayMatch[]>;
  drafts: Awaited<ReturnType<typeof listMatchDrafts>>;
  userId: string;
  scope: "team" | "personal";
  scopeKey: string;
  opponentCut: Promise<OpponentMatchesCut | null>;
}) {
  const [matches, cut] = await Promise.all([enriched, opponentCut]);
  return (
    <MatchesPageContent
      key={scopeKey}
      opponentCut={cut}
      matches={matches}
      drafts={drafts}
      userId={userId}
      scope={scope}
    />
  );
}
