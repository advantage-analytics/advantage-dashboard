import Link from "next/link";
import { EmptyHeaderSlot } from "@/components/dashboard/header-slot";
import { advButton } from "@/lib/ui/adv-button";

/**
 * One answer for every id that names no opponent the viewer may see: one that
 * names nobody, somebody this team has neither met nor scouted, and scouting
 * film a player on the team does not read. The page never says which.
 */
export default function OpponentProfileNotFound() {
  return (
    <div className="flex w-full flex-1 flex-col items-start gap-4 bg-[var(--surface-card)] px-10 py-12">
      <EmptyHeaderSlot />
      <h1 className="text-title-lg">No such player</h1>
      <p
        className="max-w-[56ch] text-[13px] leading-[1.6]"
        style={{ color: "var(--ink-700)" }}
      >
        There&rsquo;s no match against them that you can open.
      </p>
      <Link href="/dashboard/opponents" className={advButton("outline", "sm")}>
        Back to Opponents
      </Link>
    </div>
  );
}
