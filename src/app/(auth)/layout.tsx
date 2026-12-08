import type { ReactNode } from "react";
import type { Viewport } from "next";
import Image from "next/image";
import BrandPanel from "@/components/auth/brand-panel";
import { MARKETING_SITE_URL } from "@/lib/constants";

/**
 * The 50/50 auth split, unchanged from the shipped layout — the v2 set spec
 * keeps it. Surfaces now name the v2 tokens directly (`--surface-page`,
 * `--surface-card`) rather than the legacy `--color-bg-*` aliases, which
 * resolve to the same two hexes.
 *
 * Vertical pane padding is 48px, not the 64px the spec quotes for a resting
 * page. The column is vertically centered, so the gutter is only reachable by
 * the tallest form in the set — sign-up, three fields deep — which is exactly
 * the case the spec drops to 48px for. A flat 48 reproduces both numbers.
 *
 * Below `lg` (phones, small tablets) the pane is a column instead: the logo
 * sits in the flow at the top and the form starts a fixed distance under it.
 * The logo used to be absolutely positioned over a vertically centered form,
 * which put sign-up's eyebrow 12px under it on a 667px-tall phone (and under
 * it outright with a join eyebrow or an error), left the notch inset
 * unaccounted for under `viewportFit: "cover"`, and moved the whole form when
 * the keyboard resized the viewport. Top-aligned, the leftover height falls
 * below the form, where a phone expects it. Safe-area insets pad both ends.
 */
/**
 * White, not the root's page grey: on a phone the white form pane is the
 * whole screen, so Safari's toolbar should match it rather than band it.
 */
export const viewport: Viewport = { themeColor: "#FFFFFF" };

export default function AuthLayout({ children }: { children: ReactNode }) {
  return (
    <div data-auth-shell className="flex h-dvh w-full bg-[var(--surface-card)]">
      {/* Brand panel — desktop only */}
      <div className="hidden lg:flex lg:flex-1">
        <BrandPanel />
      </div>

      {/* Form panel */}
      <div className="flex h-full w-full flex-1 flex-col items-center overflow-y-auto bg-[var(--surface-card)] px-6 pt-[max(24px,env(safe-area-inset-top))] pb-[max(32px,env(safe-area-inset-bottom))] lg:px-16 lg:py-12">
        {/* Mobile logo — in the flow, so the form can never run under it. */}
        <div className="flex w-full max-w-[360px] shrink-0 items-center lg:hidden">
          <a
            href={MARKETING_SITE_URL}
            aria-label="Advantage Analytics — Home"
            className="-my-[12px] flex items-center py-[12px]"
          >
            <Image
              src="/logos/logo.svg"
              alt="Advantage"
              width={100}
              height={20}
              priority
              className="h-5 w-auto"
            />
          </a>
        </div>

        {/* Phone: the form starts 40–64px under the logo (scaling with the
            screen's height) and the rest of the height falls below it.
            Desktop: `flex-1` + centering keeps the shipped vertically
            centered column. Grows past the pane when the form is taller, so
            the pane scrolls instead of clipping the top. */}
        <div className="flex w-full flex-1 justify-center pt-[clamp(40px,7dvh,64px)] lg:items-center lg:pt-0">
          {children}
        </div>
      </div>
    </div>
  );
}
