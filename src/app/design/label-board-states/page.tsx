import { notFound } from "next/navigation";
import { LabelBoardStates } from "./states-preview";

export const metadata = { title: "Label board and match states" };

/**
 * `/design/label-board-states?scene=…`: the Labels board (admin and labeller)
 * and an open match, today's real components beside a proposal, on made-up
 * data. Mockups to choose from, not product code. Nothing is read or written.
 * Gated like `/design`: a 404 on the production deployment only.
 */
export default async function LabelBoardStatesPage({
  searchParams,
}: {
  searchParams: Promise<{ scene?: string }>;
}) {
  if (process.env.VERCEL_ENV === "production") notFound();
  const { scene } = await searchParams;
  return <LabelBoardStates scene={scene ?? "index"} />;
}
