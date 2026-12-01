"use client";

import type { ReactNode } from "react";
import Image from "next/image";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { LiveDots } from "@/components/ui/live-dots";
import { cn } from "@/lib/utils";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";

/**
 * The wide plan dialog's shape: a brand panel beside its column from 960px,
 * and on top of it below that, where the whole dialog scrolls.
 */
export const SIDE_PANEL_DIALOG =
  "top-[clamp(16px,6dvh,72px)] grid max-h-[calc(100dvh-clamp(16px,6dvh,72px)-24px)] w-[680px] grid-cols-[minmax(0,1fr)] overflow-y-auto min-[60rem]:w-[min(1120px,calc(100vw-64px))] min-[60rem]:grid-cols-[clamp(290px,33vw,400px)_minmax(0,1fr)] min-[60rem]:grid-rows-[minmax(0,1fr)] min-[60rem]:overflow-hidden";

/** The gradient panel with the logo at its head. */
export function SidePanel({ children }: { children: ReactNode }) {
  return (
    <div className="focus-on-mesh brand-mesh-gradient relative flex min-h-0 flex-col overflow-hidden px-6 py-6 text-white sm:px-8 min-[60rem]:overflow-y-auto min-[60rem]:px-7 min-[60rem]:py-7 min-[75rem]:p-8">
      <LiveDots />
      <Image
        src="/logos/logo.svg"
        alt="Advantage"
        width={320}
        height={57}
        className="relative h-[18px] w-auto self-start brightness-0 invert"
      />
      {children}
    </div>
  );
}

/** White over the panel while it is the top band, ink over the column beside it. */
export function SidePanelClose({ hidden = false }: { hidden?: boolean }) {
  return (
    <ChromeTooltip label="Close">
      <DialogPrimitive.Close
        aria-label="Close"
        hidden={hidden}
        className={cn(
          "absolute top-4 right-4 z-10 flex size-7 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-white/75 transition-colors outline-none hover:bg-white/15 hover:text-white max-[59.99rem]:[--focus-ring:var(--focus-ring-on-mesh)] max-[59.99rem]:focus-visible:bg-white/20 max-[59.99rem]:focus-visible:text-white",
          "min-[60rem]:text-[var(--ink-500)] min-[60rem]:hover:bg-[var(--surface-subtle)] min-[60rem]:hover:text-[var(--ink-900)] touch:hit-area",
        )}
      >
        <X className="size-3.5" strokeWidth={1.5} aria-hidden />
      </DialogPrimitive.Close>
    </ChromeTooltip>
  );
}
