import { notFound } from "next/navigation";
import { ConsoleTry } from "../console/console-try";

export const metadata = { title: "Analyst tour and What’s new, to try" };

/**
 * What a first login (`?show=tour`) and a returning analyst (What's new) see
 * over the real label console, on the made-up game. Gated like `/design`: a
 * 404 on the production deployment only.
 */
export default async function FirstRunPage({
  searchParams,
}: {
  searchParams: Promise<{ show?: string }>;
}) {
  if (process.env.VERCEL_ENV === "production") notFound();
  const { show } = await searchParams;
  return <ConsoleTry show={show === "tour" ? "tour" : "news"} />;
}
