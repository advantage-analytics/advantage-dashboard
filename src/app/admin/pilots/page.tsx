import { listAdminPilots } from "@/lib/data/admin-pilots-server";
import { utcToday } from "@/lib/data/match-day";
import { listSchoolPilots } from "@/lib/data/school-pilots-server";
import { PilotsPageContent } from "@/components/admin/pilots-page-content";

/**
 * Admin › Pilots: the schools on a pilot (hours, last day, free-until date),
 * and the hand-picked individual players on the video pilot.
 * `?view=players` opens on the players, for the links that mean one.
 * `listAdminPilots()` also records this admin's look at the page ("New since
 * you last looked").
 *
 * `force-dynamic` for the same reason as the other admin pages: every read is
 * service-role and gated on the current session's `is_admin`.
 */
export const dynamic = "force-dynamic";

export const metadata = { title: "Pilots" };

export default async function AdminPilotsPage() {
  const [rows, schools] = await Promise.all([
    listAdminPilots(),
    listSchoolPilots(),
  ]);
  return <PilotsPageContent rows={rows} schools={schools} today={utcToday()} />;
}
