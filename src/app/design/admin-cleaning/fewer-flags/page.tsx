import { notFound } from "next/navigation";
import { FewerFlags, type FewerFlagsView } from "./fewer-flags";

export const metadata = { title: "Fewer flags, three directions" };

const VIEWS: readonly FewerFlagsView[] = ["now", "a", "b", "c"];

/**
 * The label console as it is and three shorter first lists, on one made-up
 * match: `?view=now|a|b|c`. Nothing is read or written. Gated like `/design`:
 * a 404 on the production deployment only.
 */
export default async function FewerFlagsPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string }>;
}) {
  if (process.env.VERCEL_ENV === "production") notFound();
  const { view } = await searchParams;
  return (
    <FewerFlags
      key={view}
      view={VIEWS.find((known) => known === view) ?? "now"}
    />
  );
}
