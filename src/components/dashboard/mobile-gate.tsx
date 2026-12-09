"use client";

import { useEffect, useRef } from "react";
import Image from "next/image";
import { usePathname } from "next/navigation";
import { motion, useReducedMotion } from "framer-motion";
import { Monitor, Tablet } from "lucide-react";
import { cn } from "@/lib/utils";
import { useNarrowViewport, usePhoneDevice } from "@/hooks/use-phone-device";
import { mobileGateRoute, mobileGateSurface, track } from "@/lib/analytics";

/**
 * MobileGate
 *
 * Advantage's data surfaces (court maps, shot plots, dense stat tables) need
 * horizontal room to read accurately, so the dashboard is desktop/tablet only.
 *
 * This is a pure-CSS viewport gate: `md:hidden` means it is rendered (and covers
 * everything) below 768px, and is `display: none` at 768px and up. Tablets in
 * portrait (>=768px) pass straight through; phones get this screen instead. No
 * user-agent sniffing, so there is no SSR/client hydration mismatch.
 *
 * Width alone let phones through in landscape and in "Request desktop site"
 * mode (both report a viewport over 768px), so after hydration
 * `usePhoneDevice()` also checks the physical screen and keeps the gate up on
 * a phone at any width.
 *
 * It mounts last in the dashboard layout with a high z-index so it sits over the
 * sidebar, header, and content. A shared match report (`/m/[token]`) does not
 * mount it: a phone gets `SharedPhoneReport` there instead, the match and the
 * ways to open it on a bigger screen, on the same devices this gate covers.
 * `subject` stays for any page whose reader has no dashboard to open.
 * `/admin` and `/label` mount it with `mountOnlyWhenShown`, for the reason
 * that prop gives.
 */
export function MobileGate({
  subject = "the dashboard",
  mountOnlyWhenShown = false,
}: {
  /** What the copy tells a phone reader to open on a bigger screen. */
  subject?: string;
  /**
   * Leave the gate out of the DOM unless it is covering the screen. The label
   * console treats any `[role='alertdialog']` in the document as an open
   * layer and stops answering its keys (`keysAreSpoken`, label-console.tsx),
   * so the always-mounted, CSS-hidden gate the dashboard uses would switch
   * every labelling shortcut off at desktop widths. The cost is that the gate
   * appears only after hydration there, which is fine for internal pages.
   */
  mountOnlyWhenShown?: boolean;
}) {
  const shouldReduceMotion = useReducedMotion();
  const pathname = usePathname();
  const isPhone = usePhoneDevice();
  const isNarrow = useNarrowViewport();
  // Ask is built for a phone (its rail folds into a sheet and the composer
  // sits at the foot below 768px — ask-frame.tsx), so it is the one
  // dashboard page the gate lets through.
  const isAsk =
    pathname === "/dashboard/ask" || pathname === "/dashboard/team/ask";
  // Covering the screen: the markup's own test (`md:hidden` unless a phone)
  // in JavaScript. Both hooks are false until hydration, so a desktop never
  // reports it.
  const shown = !isAsk && (isPhone || isNarrow);
  const reported = useRef(false);
  useEffect(() => {
    if (!shown || reported.current) return;
    reported.current = true;
    track("mobile_gate_shown", {
      surface: mobileGateSurface(pathname),
      route: mobileGateRoute(pathname),
      is_phone: isPhone,
    });
  }, [shown, pathname, isPhone]);
  if (isAsk) return null;
  if (mountOnlyWhenShown && !isPhone && !isNarrow) return null;

  return (
    <div
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="mobile-gate-title"
      aria-describedby="mobile-gate-desc"
      className={cn(
        "fixed inset-0 z-[100] flex flex-col overflow-y-auto overscroll-contain bg-[#FAFAFA]",
        !isPhone && "md:hidden",
      )}
    >
      {/* Wordmark */}
      <div className="px-7 pt-10">
        <Image
          src="/logos/logo4.svg"
          alt="Advantage"
          width={129}
          height={22}
          style={{ width: 129, height: 22 }}
          priority
        />
      </div>

      {/* Message */}
      <div className="flex flex-1 flex-col justify-center px-7 pb-4">
        <motion.div
          initial={shouldReduceMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.23, 1, 0.32, 1] }}
          className="max-w-[320px]"
        >
          {/* Focal: where the dashboard belongs */}
          <div className="flex size-14 items-center justify-center rounded-[var(--radius-card)] border border-[#F3F3F3] bg-white shadow-[0px_2px_8px_0px_rgba(0,0,0,0.06)]">
            <Monitor
              className="size-6 text-[#0D0D0D]"
              strokeWidth={1.5}
              aria-hidden="true"
            />
          </div>

          {/* Eyebrow + hairline rule (system signature) */}
          <div className="mt-8 flex items-center gap-3">
            <span className="eyebrow">Desktop &amp; Tablet</span>
            <span className="h-px flex-1 bg-[#F3F3F3]" />
          </div>

          <h1
            id="mobile-gate-title"
            className="mt-4 text-[30px] leading-[36px] font-light tracking-[-0.6px] text-[#0D0D0D]"
          >
            Built for the bigger screen
          </h1>

          <p
            id="mobile-gate-desc"
            className="mt-3 text-[13px] leading-[1.5] text-[#525252]"
          >
            Advantage&rsquo;s court maps, shot plots, and stat tables need room
            to read clearly. Open {subject} on a desktop or tablet for the full
            picture.
          </p>

          {/* Supported surfaces */}
          <div className="mt-8 flex items-center gap-6 border-t border-[#F3F3F3] pt-6">
            <div className="flex items-center gap-2 text-[#525252]">
              <Monitor
                className="size-4 text-[#71717A]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span className="text-[12px]">Desktop</span>
            </div>
            <div className="flex items-center gap-2 text-[#525252]">
              <Tablet
                className="size-4 text-[#71717A]"
                strokeWidth={1.5}
                aria-hidden="true"
              />
              <span className="text-[12px]">Tablet</span>
            </div>
          </div>
        </motion.div>
      </div>

      {/* Precision footnote */}
      <div className="px-7 pb-9">
        <p className="text-[11px] text-[var(--ink-600)] tabular-nums">
          Optimized for screens 768px and wider
        </p>
      </div>
    </div>
  );
}
