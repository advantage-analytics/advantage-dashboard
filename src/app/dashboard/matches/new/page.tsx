import type { Metadata } from "next";
import { UploadMatchFlow } from "@/components/dashboard/matches/new-match-wizard/UploadMatchFlow";
import { AttachmentWizardRoute } from "@/components/dashboard/matches/match-video-attachment/AttachmentWizardRoute";
import {
  draftBelongsToWorkspace,
  draftWorkspaceRefusal,
} from "@/components/dashboard/matches/new-match-wizard/subject-eligibility";
import { loadMatchDraft } from "@/lib/wizard/actions";
import { redirect } from "next/navigation";
import { getAddVideoTarget } from "@/lib/data/add-video-server";
import {
  getScoutingRefillTarget,
  scoutingRefillProps,
} from "@/lib/data/scouting-refill-server";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";
import { rosterSubjectFor } from "@/lib/data/roster-subject-server";
import { isProviderSupported, type ProviderId } from "@/lib/services/upload";
import { isMatchVideoMode } from "@/lib/match-video/types";
import { providerForRecordingSource } from "@/app/onboarding/answers";
import {
  classifyNewMatchVisit,
  wizardReturnTarget,
  type NewMatchSearchParams,
} from "@/lib/matches/new-match-visit";
import {
  attachmentWizardStorageDeps,
  resolveAttachmentWizardTarget,
  supabaseAttachmentSourceRows,
  supabaseAttachmentSummary,
  MATCHES_LIST_HREF,
} from "@/lib/data/match-video-attachment-server";
import { matchVideoAccessDeps } from "@/lib/services/match-video/access";
import { lazyAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";
import { loginRedirectPath } from "@/lib/auth/request-path";

/**
 * "New match" everywhere but an attachment visit, which is not one.
 *
 * `generateMetadata` replaces the static export because the title is the only
 * chrome outside the page that names the task, and a tab reading "New match"
 * while the page says "Replace the match video" is the kind of small lie that
 * makes someone close the wrong tab. The mode is read but never authorized
 * here: a title is not a disclosure — every id in it came from the caller's own
 * URL — and running the ladder twice would double every read.
 */
export async function generateMetadata({
  searchParams,
}: {
  searchParams: Promise<NewMatchSearchParams>;
}): Promise<Metadata> {
  const visit = classifyNewMatchVisit(await searchParams);
  if (visit.kind !== "attach" || !isMatchVideoMode(visit.mode)) {
    return { title: "New match" };
  }
  return {
    title: {
      add: "Add match video",
      replace: "Replace match video",
      align: "Adjust match video",
    }[visit.mode],
  };
}

/**
 * Whether the viewer has never created a match — the trim step's first-upload
 * caption under "{who} at the start" keys off it.
 *
 * "Owns zero matches" means **no `matches` row with `created_by = viewer`, in
 * any workspace**. The caption explains a question a player meets on their
 * first ever upload, so a coach who has filed team matches has met it already
 * and a personal-only scope would show it to them again. One `head: true`
 * count through the cookie client, so RLS bounds it to rows the viewer may
 * see anyway.
 *
 * Failure-safe by construction: an error, a missing count or a throw all read
 * as `false` — the caption is a nicety, and a broken read must never cost the
 * page its wizard.
 */
async function viewerHasNoMatches(viewerId: string): Promise<boolean> {
  try {
    const supabase = await createClient();
    const { count, error } = await supabase
      .from("matches")
      .select("id", { count: "exact", head: true })
      .eq("created_by", viewerId);
    return !error && count === 0;
  } catch {
    return false;
  }
}

/**
 * The wizard, fresh — or resumed from a draft the Matches table offered
 * (`?draft=`).
 *
 * `?source=` preselects the Source field for a link that already named one —
 * Home's day-zero page sends SwingVision importers here. `?player=` answers
 * the For field for the roster's "Upload for this player" shortcut, and
 * `?subject=scouting` answers it with Scouting for the team's staff
 * (`linkScoutingSubject()`). None of them
 * skips step one: that step asks three things, and one of them decides
 * `matches.player1_id`, where a wrong value hands read access to the wrong
 * person and attributes every statistic to them. A link may answer a question
 * on that step; it may not answer them all and move on.
 *
 * `?match=` adds a video to a match that already exists — see
 * `getAddVideoTarget()` for which matches the wizard takes and where the rest
 * are sent. That one DOES skip step one, because the match already answered it.
 *
 * `?videoFor=&mode=` is a different wizard entirely: the SwingVision video
 * attachment flow, which creates no match, no draft and no processing job. It
 * is resolved FIRST, before any of the branches below, so that nothing on the
 * creation path can run for a visit that was never about creating anything —
 * and a URL carrying both readings is refused rather than ranked. See
 * `classifyNewMatchVisit()` and `resolveAttachmentWizardTarget()`.
 *
 * All are validated rather than trusted: an unknown or retired provider id
 * falls through to the wizard's own default, and a player id that names nobody
 * on the ACTIVE program's roster opens an unseeded wizard.
 */
export default async function NewMatchPage({
  searchParams,
}: {
  searchParams: Promise<NewMatchSearchParams>;
}): Promise<React.JSX.Element> {
  const params = await searchParams;
  const { draft: draftId, source, player, match, subject } = params;

  // FIRST, before any branch that can insert a match. An attachment visit and
  // a creation visit are different products sharing one URL, and the only safe
  // order is the one where the creation path is never entered by accident.
  const visit = classifyNewMatchVisit(params);
  if (visit.kind === "refuse") redirect(MATCHES_LIST_HREF);
  if (visit.kind === "attach") {
    const supabase = await createClient();
    // Lazy: a refused visit — and every check in the ladder runs before the
    // attachment row is read — never constructs a service-role client.
    const storage = attachmentWizardStorageDeps(lazyAdminClient());

    const target = await resolveAttachmentWizardTarget(
      visit.matchId,
      visit.mode,
      {
        ...matchVideoAccessDeps({
          supabase,
          workspaceContext: getWorkspaceContext,
        }),
        ...storage,
        loadSummary: supabaseAttachmentSummary(supabase),
        loadSourceRows: supabaseAttachmentSourceRows(supabase),
      },
    );
    if (target.kind === "redirect") redirect(target.href);
    // Rendered as the page's own root, exactly as `UploadMatchFlow` is below:
    // both are a `WizardShell`, and the sticky footer pins against the same
    // dashboard scroll container because nothing here wraps one and not the
    // other.
    //
    // `AttachmentWizardRoute` is the flow's client boundary. It adds no markup
    // and no navigation of its own: the flow settles on a "Video saved" screen
    // whose "Watch the film" returns to this match's Film view.
    return <AttachmentWizardRoute {...target.props} />;
  }

  if (match) {
    const context = await getWorkspaceContext();
    if (!context) redirect(await loginRedirectPath("/dashboard"));
    const target = await getAddVideoTarget(
      match,
      context.viewer.id,
      context.active.kind,
    );
    if (target.kind === "redirect") redirect(target.href);
    return <UploadMatchFlow preset={target.preset} />;
  }

  // Independent reads, so they overlap. The workspace is always resolved now:
  // besides naming a `?player=` and checking a `?draft=` belongs here, it
  // carries the viewer's onboarding answer that preselects Source. It is
  // `cache()`d and the dashboard layout has already paid for it, so asking
  // costs nothing.
  const [loadedDraft, workspace] = await Promise.all([
    draftId ? loadMatchDraft(draftId) : null,
    getWorkspaceContext(),
  ]);

  // A draft belongs to the workspace it was saved in, and resume is where that
  // gets checked: `match_drafts` is RLS-scoped to its author, not to a
  // program, so the author's own link opens in whatever workspace is active —
  // including one the draft's event line, opponent pool and roster context
  // have no relationship to. Refused rather than re-homed; see
  // `draftWorkspaceRefusal()` for why a silent switch is not the answer.
  const resumable =
    loadedDraft === null ||
    (workspace !== null &&
      draftBelongsToWorkspace(loadedDraft.programId, workspace.active));
  const draft = resumable ? loadedDraft : null;
  const draftRefusal =
    loadedDraft !== null && !resumable
      ? draftWorkspaceRefusal(
          workspace?.available.find((option) =>
            draftBelongsToWorkspace(loadedDraft.programId, option),
          )?.name ?? null,
        )
      : null;

  // A draft of a scouting match's re-upload fills that match or opens nothing:
  // as a new upload it would save a second one.
  const refill =
    draft?.scoutingMatchId && workspace
      ? await getScoutingRefillTarget(
          workspace.active,
          workspace.viewer.id,
          draft.scoutingMatchId,
        )
      : null;
  if (draft?.scoutingMatchId && !refill) redirect(MATCHES_LIST_HREF);

  const initialProvider: ProviderId | null =
    source && isProviderSupported(source) ? (source as ProviderId) : null;
  // How the viewer said they record, asked once at onboarding. The weakest
  // signal the wizard takes — below the link and below a choice already made
  // in the picker (see `resolveStartingProvider`) — and, like `?source=`, it
  // preselects Source without skipping step one.
  const preferredProvider: ProviderId | null = providerForRecordingSource(
    workspace?.viewer.recordingSource,
  );
  // Only a team workspace has a roster to name, and only there does the wizard
  // ask For at all — in a personal one the uploader IS the player, so a
  // `?player=` has nowhere to land.
  // Independent of each other, so they overlap too.
  const [initialSubject, firstUpload] = await Promise.all([
    // A link's `?player=` outranks the draft's saved answer, and a miss on
    // either falls through to the next — see `resolveRosterSubject()`. All of
    // them are looked up, never trusted.
    workspace?.active.kind === "team"
      ? rosterSubjectFor(
          workspace.active.id,
          // `?subject=scouting` — "Upload scouting film". Honoured only for
          // a viewer the For menu offers Scouting to; ignored otherwise.
          { linkPlayerId: player, draft, linkSubject: subject },
          // A draft saved as scouting resumes as scouting, re-checked
          // against this viewer's role rather than against the roster.
          workspace.active,
        )
      : null,
    workspace ? viewerHasNoMatches(workspace.viewer.id) : false,
  ]);

  return (
    <UploadMatchFlow
      draft={draft}
      draftRefusal={draftRefusal}
      initialProvider={initialProvider}
      preferredProvider={preferredProvider}
      initialSubject={initialSubject}
      {...scoutingRefillProps(refill)}
      firstUpload={firstUpload}
      // `?return=ask`: Ask handed this visit off and wants it back.
      returnTo={wizardReturnTarget(params)}
    />
  );
}
