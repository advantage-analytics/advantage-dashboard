import { LabelPointsSkeleton } from "@/components/admin/labels/label-points-skeleton";

/**
 * A labeller's match reads the session, its points and shots, the signed video
 * and the marks before the console can mount — about two seconds, often more.
 * Without a skeleton of its own the "Assigned to you" row on `/label` gave no
 * sign the click had landed, so labellers clicked it again and again, and
 * went back to the board thinking it had failed.
 */
export default function LabelSessionLoading() {
  return <LabelPointsSkeleton labeller />;
}
