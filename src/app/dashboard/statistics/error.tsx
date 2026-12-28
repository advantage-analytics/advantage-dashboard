"use client";

import { useEffect, useTransition } from "react";
import { AlertCircle } from "lucide-react";
import { ErrorState } from "@/components/dashboard/matches/error-state";
import { SUPPORT_EMAIL } from "@/lib/constants";
import { useReportBoundaryError } from "@/lib/ui/report-boundary-error";

function buildSupportMailto(digest: string | undefined) {
  const subject = "Statistics error";
  const lines = [
    "Hi team,",
    "",
    "I hit an error loading my Statistics page. Details below:",
    "",
    digest ? `Error ID: ${digest}` : undefined,
    "",
    "(Please describe what you were doing when this happened.)",
  ].filter(Boolean);
  return `mailto:${SUPPORT_EMAIL}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(lines.join("\n"))}`;
}

// The personal season's reads fail closed — a matches read or
// `my_player_ids()` that errors throws rather than reading as "0 matches"
// (`personal-season-server.ts`). Without this boundary that throw reached
// `global-error.tsx` and replaced the whole dashboard. `retry`, not `reset`:
// the failure is in the Server Component's fetch, and only `retry()`
// re-fetches the segment (as on the roster profile's `error.tsx`).
export default function Error({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  const [isPending, startTransition] = useTransition();

  useEffect(() => {
    console.error("statistics error", { error });
  }, [error]);
  useReportBoundaryError(error);

  const meta: { label: string; value: string; copyable?: boolean }[] = [];
  if (error.digest)
    meta.push({ label: "Error", value: error.digest, copyable: true });

  return (
    <ErrorState
      icon={AlertCircle}
      title="Your statistics couldn't load"
      description="Something went wrong on our end. Try again — if it keeps happening, share the error ID below."
      primaryAction={{
        type: "button",
        label: "Try again",
        loading: isPending,
        onClick: () => startTransition(() => retry()),
      }}
      secondaryAction={{
        label: "View your matches",
        href: "/dashboard/matches",
      }}
      meta={meta.length > 0 ? meta : undefined}
      helpLink={{
        label: "Email support",
        href: buildSupportMailto(error.digest),
      }}
    />
  );
}
