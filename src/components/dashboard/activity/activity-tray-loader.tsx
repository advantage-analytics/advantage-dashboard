import { Activity } from "lucide-react";
import { createClient } from "@/lib/supabase/server";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import {
  getActivityFeed,
  getElsewhereWork,
  getRecentJoins,
  getReferralNews,
} from "@/lib/data/activity-server";
import {
  getApprovedInviteIds,
  getPendingInvites,
} from "@/lib/data/pending-invites-server";
import { readOwnReferralGrants } from "@/lib/data/own-rows-server";
import { getSetupSteps } from "@/lib/data/setup-progress-server";
import { loadMatchNews, NO_NEWS } from "@/lib/data/match-news";
import { getSupportUnread } from "@/lib/data/support-server";
import { NO_SUPPORT, type SupportUnread } from "@/lib/data/support-view";
import { ActivityTray } from "./activity-tray";

/**
 * The tray's data, fetched off the shell's critical path.
 *
 * The dashboard layout used to `await` this feed before returning any JSX at
 * all, so the sidebar, the header and the page content each waited on a query
 * that exists to fill a popover which is closed by default. Rendered inside a
 * `<Suspense>` instead, the shell paints immediately and this streams in.
 *
 * `getWorkspaceContext()` is React-`cache()`d, so resolving the workspace here
 * rather than threading it down costs nothing beyond the layout's own call —
 * and it keeps the feed's workspace scope next to the fetch that needs it.
 *
 * Pending invitations ride along on the same stream because they are scoped to
 * the signed-in ADDRESS rather than to a workspace: an invitation to a program
 * you have not joined belongs to no workspace at all, so it has to show in
 * whichever one happens to be active or it shows nowhere. `getPendingInvites`
 * returns `[]` on a read failure, so this second query cannot take the header
 * down with it — and the reads run together rather than in sequence, since the
 * tray needs all of them before it renders any.
 *
 * The third read is the other workspaces' in-flight counts. The feed is scoped
 * to the active workspace on purpose; this is what lets the tray say "1 upload
 * running in Personal" from inside a program instead of showing nothing at
 * all. See `getElsewhereWork` for the cost.
 *
 * The fourth is who joined the program lately — staff of a team workspace
 * only, empty for everyone else without a query. Approval notices follow the
 * invitations, since they only mean anything on an invitation's row.
 *
 * The fifth is the setup steps still open in this workspace — see
 * `getSetupSteps`. It answers `[]` on a failed read, like the rest.
 *
 * The sixth is the viewer's "Message Advantage" thread — its newest staff
 * note and whether it is unread. Like the invitations it belongs to the
 * person, not the workspace (one thread per player, RLS as the player), so it
 * shows in whichever workspace is active. `getSupportUnread` throws on a
 * failed read; here that answers "no thread", so a messaging outage costs the
 * tray one row rather than the header.
 *
 * The seventh is the bonus hours the viewer's invites earned lately (board 4
 * of the affiliate plan): news, personal workspace only, `[]` on a failure.
 *
 * The eighth is what people did on the team's matches: playlists shared with
 * the viewer, notes they have not read (`match_news`). A personal workspace
 * has one person in it, so it is not asked.
 */
export async function ActivityTrayLoader() {
  const workspace = await getWorkspaceContext();
  if (!workspace) return <ActivityTrayFallback />;

  const supabase = await createClient();
  // Approval ids only depend on `invites`, so its query is chained off that
  // promise rather than awaited after the whole group settles — it still
  // overlaps with whichever of the other three takes longest.
  const invitesPromise = getPendingInvites(supabase);
  const approvedInviteIdsPromise = invitesPromise.then((invites) =>
    getApprovedInviteIds(
      supabase,
      invites.map((invite) => invite.id),
    ),
  );
  const [
    feed,
    invites,
    elsewhere,
    joins,
    approvedInviteIds,
    setup,
    support,
    referrals,
    news,
  ] = await Promise.all([
    getActivityFeed(supabase, workspace.active),
    invitesPromise,
    getElsewhereWork(supabase, workspace.active, workspace.available),
    getRecentJoins(supabase, workspace.active),
    approvedInviteIdsPromise,
    getSetupSteps(supabase, workspace.active, workspace.viewer),
    getSupportUnread(supabase).catch((): SupportUnread => NO_SUPPORT),
    getReferralNews(
      supabase,
      workspace.active,
      workspace.viewer.id,
      undefined,
      () => readOwnReferralGrants(workspace.viewer.id),
    ),
    workspace.active.kind === "team"
      ? loadMatchNews(supabase, { programId: workspace.active.id }).catch(
          () => NO_NEWS,
        )
      : NO_NEWS,
  ]);

  return (
    <ActivityTray
      feed={feed}
      invites={invites}
      approvedInviteIds={approvedInviteIds}
      elsewhere={elsewhere}
      joins={joins}
      setup={setup}
      support={support}
      referrals={referrals}
      news={news}
    />
  );
}

/**
 * The trigger, inert, at exactly the size the real one occupies.
 *
 * Same box so the header does not reflow when the feed arrives. No badge: a
 * count that appears and then changes reads worse than one that simply
 * appears.
 */
export function ActivityTrayFallback() {
  return (
    <span
      aria-hidden="true"
      className="flex size-7 items-center justify-center rounded-[var(--radius-element)]"
    >
      {/* Resting ink-700, the same as the real trigger, so the glyph does not
          brighten when the feed arrives. */}
      <Activity
        className="size-[15px] text-[var(--ink-700)]"
        strokeWidth={1.5}
      />
    </span>
  );
}
