import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { ResumeUpload } from "@/components/admin/uploads/resume-upload";
import { getMatchSides } from "@/components/dashboard/matches/match-detail/use-match-sides";
import { getAdminMatchReport } from "@/lib/data/admin-matches-server";
import { getAdminUploadRecovery } from "@/lib/data/admin-upload-recovery-server";
import { playedSets } from "@/lib/ui/score-format";

export const metadata: Metadata = { title: "Upload the video again" };
export const dynamic = "force-dynamic";

/**
 * Finish a console upload that stopped: pick the video again for a match that
 * is already saved, with its trim and answers kept. Anything with nothing left
 * to upload goes to the match, which says where it is.
 */
export default async function AdminResumeUploadPage({
  params,
}: {
  params: Promise<{ matchId: string }>;
}) {
  const { matchId } = await params;
  // Guards the session before any read.
  const report = await getAdminMatchReport(matchId);
  if (!report) notFound();
  const recovery = await getAdminUploadRecovery(matchId);
  if (!recovery || recovery.retryRefusal !== null)
    redirect(`/admin/matches/${encodeURIComponent(matchId)}`);

  const sides = getMatchSides(report.detail.match, report.detail.statsResult);
  return (
    <main className="min-w-0 flex-1">
      <ResumeUpload
        matchId={report.detail.match.id}
        player={sides.you.name}
        opponent={sides.opp.name}
        sets={playedSets(sides.sets)}
        player1Name={recovery.player1Name}
        initialTopPlayerIsPlayer1={recovery.initialTopPlayerIsPlayer1}
        startSeconds={recovery.startSeconds}
        endSeconds={recovery.endSeconds}
      />
    </main>
  );
}
