import { notFound } from "next/navigation";
import { ConsoleTry } from "./console-try";

export const metadata = { title: "Label console, to try" };

/**
 * The real label console on the made-up game, saving to this page's memory
 * only: a reload starts over. Gated like `/design`: a 404 on the production
 * deployment only. `?last=1` stops it a point short of its entered score,
 * so the row asking for the missing point shows.
 */
export default async function ConsoleTryPage({
  searchParams,
}: {
  searchParams: Promise<{ last?: string }>;
}) {
  if (process.env.VERCEL_ENV === "production") notFound();
  const { last } = await searchParams;
  return <ConsoleTry shortLastGame={last === "1"} />;
}
