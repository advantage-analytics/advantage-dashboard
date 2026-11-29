import Link from "next/link";
import { advButton } from "@/lib/ui/adv-button";

/**
 * One answer for every id `scouted_player()` returns no row for: an id that
 * names nobody, a player nobody here has scouted, and a viewer who is not
 * staff. The page never says which.
 */
export default function ScoutedPlayerNotFound() {
  return (
    <div className="flex w-full flex-1 flex-col items-start gap-4 bg-[var(--surface-card)] px-10 py-12">
      <h1 className="text-title-lg">No such player</h1>
      <p
        className="max-w-[56ch] text-[13px] leading-[1.6]"
        style={{ color: "var(--ink-700)" }}
      >
        There&rsquo;s no scouting film of them that you can open.
      </p>
      <Link href="/dashboard/opponents" className={advButton("outline", "sm")}>
        Back to Opponents
      </Link>
    </div>
  );
}
