import { notFound } from "next/navigation";
import { ConsoleTry } from "./console-try";

export const metadata = { title: "Label console, to try" };

/**
 * The real label console on the made-up game, saving to this page's memory
 * only: a reload starts over. Gated like `/design`: a 404 on the production
 * deployment only.
 */
export default function ConsoleTryPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <ConsoleTry />;
}
