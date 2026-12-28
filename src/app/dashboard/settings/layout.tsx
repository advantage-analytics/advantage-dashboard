import type { Metadata } from "next";
import type { ReactNode } from "react";

import { SettingsShell } from "@/components/dashboard/settings/settings-shell";
import { isSettingsAffiliate } from "@/lib/data/affiliate-server";

// "Teams" or "Account" alone does not say which part of the app a tab is on.
export const metadata: Metadata = {
  title: { default: "Settings", template: "%s · Settings · Advantage" },
};

/**
 * Settings' frame (`SettingsShell`). The server's one job here is the rail's
 * Affiliate row: shown only to a coach or creator affiliate, read with the
 * viewer's own session.
 */
export default async function SettingsLayout({
  children,
}: {
  children: ReactNode;
}) {
  return (
    <SettingsShell isAffiliate={await isSettingsAffiliate()}>
      {children}
    </SettingsShell>
  );
}
