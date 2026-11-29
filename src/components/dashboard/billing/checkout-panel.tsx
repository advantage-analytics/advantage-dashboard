"use client";

import Image from "next/image";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowLeft } from "lucide-react";
import { LiveDots } from "@/components/ui/live-dots";
import type { PaymentSummary } from "@/lib/billing/payment-summary";

/**
 * The order being paid for, on the brand gradient. Beside the form from 960px
 * up; below that it is the dialog's top band, with the figure and the lines
 * side by side, and one column on a phone.
 */
export function CheckoutPanel({
  summary,
  onBack,
}: {
  summary: PaymentSummary;
  /** Left out while a payment is being made or recorded. */
  onBack?: () => void;
}) {
  const row = "flex items-baseline justify-between gap-6 text-[13px]";
  return (
    <div className="brand-mesh-gradient relative flex min-h-0 flex-col overflow-hidden px-6 py-6 text-white sm:px-8 min-[60rem]:overflow-y-auto min-[60rem]:px-7 min-[60rem]:py-7 min-[75rem]:p-8">
      <LiveDots />
      <Image
        src="/logos/logo.svg"
        alt="Advantage"
        width={320}
        height={57}
        className="relative h-[18px] w-auto self-start brightness-0 invert"
      />
      <div className="relative grid flex-1 gap-x-8 gap-y-5 pt-6 sm:grid-cols-[1fr_1.15fr] min-[60rem]:flex min-[60rem]:flex-col min-[60rem]:gap-0 min-[60rem]:pt-8">
        <div className="min-[60rem]:border-b min-[60rem]:border-white/25 min-[60rem]:pb-5">
          <DialogPrimitive.Title className="text-[13px] font-normal text-white/90">
            {summary.name}
          </DialogPrimitive.Title>
          <p className="mt-1 text-[44px] leading-[52px] font-light tracking-[-1px] tabular-nums">
            {summary.amount}
          </p>
          <DialogPrimitive.Description className="text-[13px] text-white/90">
            {summary.after}
          </DialogPrimitive.Description>
        </div>
        <div className="flex flex-col gap-2 tabular-nums sm:border-l sm:border-white/25 sm:pl-8 min-[60rem]:gap-3 min-[60rem]:border-l-0 min-[60rem]:pt-5 min-[60rem]:pl-0">
          {summary.lines.map((line) => (
            <div key={line.label}>
              <div className={row}>
                <span className="text-white">{line.label}</span>
                <span className="text-white/90">{line.amount}</span>
              </div>
              {line.detail && (
                <p className="mt-0.5 text-[12px] leading-[18px] text-white/85">
                  {line.detail}
                </p>
              )}
            </div>
          ))}
          <div className={row}>
            <span className="text-white">Tax</span>
            <span className="text-white/90" aria-live="polite">
              {summary.tax}
            </span>
          </div>
          <div className="mt-1.5 flex items-baseline justify-between gap-6 border-t border-white/25 pt-3.5 text-[14px] font-medium min-[60rem]:mt-2 min-[60rem]:pt-5">
            <span>Due today</span>
            <span aria-live="polite">{summary.due}</span>
          </div>
        </div>
        <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-2 sm:col-span-2 min-[60rem]:mt-auto min-[60rem]:flex-col min-[60rem]:pt-7">
          {onBack && (
            <button
              type="button"
              onClick={onBack}
              className="inline-flex cursor-pointer items-center gap-1.5 text-[12px] text-white hover:text-white/80 touch:hit-area"
            >
              <ArrowLeft className="size-3.5" strokeWidth={1.5} aria-hidden />
              {summary.back}
            </button>
          )}
          <p className="text-[12px] leading-[18px] text-pretty text-white/85">
            {summary.note}
          </p>
        </div>
      </div>
    </div>
  );
}
