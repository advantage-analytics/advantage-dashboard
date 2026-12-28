import { Suspense } from "react";
import { notFound } from "next/navigation";
import { WhatsNewTry } from "./whats-new-try";

export const metadata = { title: "What's new and its tours" };

/**
 * The real match page and account menu on the made-up game: `?as=coach` for a
 * team's coach, `?show=playlists|player-views|check-match` for a tour. Gated
 * like `/design`: a 404 on the production deployment only.
 */
export default function WhatsNewTryPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return (
    <Suspense>
      <WhatsNewTry />
    </Suspense>
  );
}
