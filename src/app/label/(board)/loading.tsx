import { LabelBoardSkeleton } from "@/components/label/label-board";

/**
 * `/label` reads the whole queue with the service role before it draws a lane.
 * In its own group with the page, so neither the console nor the guide shows
 * the board's lanes while it loads.
 */
export default function LabelBoardLoading() {
  return <LabelBoardSkeleton />;
}
