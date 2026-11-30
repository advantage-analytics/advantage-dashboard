"use client";

import { useState } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowUpRight } from "lucide-react";
import {
  CheckoutRow,
  ChoicePills,
} from "@/components/dashboard/billing/checkout-rows";
import {
  SIDE_PANEL_DIALOG,
  SidePanel,
  SidePanelClose,
} from "@/components/dashboard/billing/side-panel";
import {
  FEATURED_COLLEGE_PLAN,
  buildCollegePlans,
} from "@/lib/billing/college-plans-view";
import {
  PLAN_TERM_LABELS,
  type CollegePlanId,
  type PlanTerm,
} from "@/lib/billing/plans";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

const TERMS: PlanTerm[] = ["spring", "full_year"];

/**
 * A college program's plans, side by side with what the chosen one holds. The
 * payment step's shape, and nothing to pay: the button books the call the plan
 * is set up on, carrying the choice, and opens in a new tab.
 */
export function CollegePlansDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [planId, setPlanId] = useState<CollegePlanId>(FEATURED_COLLEGE_PLAN);
  const [term, setTerm] = useState<PlanTerm>("spring");
  const view = buildCollegePlans(planId, term);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[rgba(13,13,13,0.4)] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          className={cn(
            "fixed left-1/2 z-[51] max-w-[calc(100vw-32px)] -translate-x-1/2 rounded-[var(--radius-card)] bg-[var(--surface-card)] outline-none data-[state=open]:animate-in data-[state=open]:duration-300 data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-top-2 motion-reduce:data-[state=open]:slide-in-from-top-0",
            SIDE_PANEL_DIALOG,
            "min-[60rem]:min-h-[min(520px,calc(100dvh-clamp(16px,6dvh,72px)-24px))]",
          )}
          style={{ boxShadow: "var(--shadow-floating)" }}
        >
          <SidePanel>
            <div className="relative grid flex-1 gap-x-8 gap-y-5 pt-6 sm:grid-cols-[1fr_1.15fr] min-[60rem]:flex min-[60rem]:flex-col min-[60rem]:gap-0 min-[60rem]:pt-8">
              <div
                aria-live="polite"
                className="min-[60rem]:border-b min-[60rem]:border-white/25 min-[60rem]:pb-5"
              >
                <p className="text-[13px] text-white/90">{view.name}</p>
                <p className="mt-1 text-[40px] leading-[48px] font-light tracking-[-1px] tabular-nums">
                  {view.price}
                </p>
                <p className="text-[13px] text-white/90">{view.after}</p>
              </div>
              <dl className="flex flex-col gap-2 text-[13px] tabular-nums sm:border-l sm:border-white/25 sm:pl-8 min-[60rem]:gap-3 min-[60rem]:border-l-0 min-[60rem]:pt-5 min-[60rem]:pl-0">
                {view.lines.map((line) => (
                  <div
                    key={line.label}
                    className="flex items-baseline justify-between gap-6"
                  >
                    <dt className="text-white">{line.label}</dt>
                    <dd className="text-right text-white/90">{line.value}</dd>
                  </div>
                ))}
              </dl>
              <p className="text-[12px] leading-[18px] text-pretty text-white/85 sm:col-span-2 min-[60rem]:mt-auto min-[60rem]:pt-7">
                {view.note}
              </p>
            </div>
          </SidePanel>

          <div className="flex min-h-0 min-w-0 flex-col px-6 pt-6 pb-5 sm:px-8 min-[60rem]:overflow-y-auto min-[60rem]:pt-11 min-[75rem]:px-12">
            <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3">
              <DialogPrimitive.Title className="text-[16px] font-medium text-[var(--ink-900)]">
                How much of your season?
              </DialogPrimitive.Title>
              <ChoicePills
                label="Term"
                value={term}
                onChange={setTerm}
                options={TERMS.map((value) => ({
                  value,
                  label: PLAN_TERM_LABELS[value],
                }))}
              />
            </div>
            <div
              role="radiogroup"
              aria-label="Plan"
              className="mt-4 flex flex-col gap-2"
            >
              {view.rows.map((row) => (
                <CheckoutRow
                  key={row.id}
                  row={row}
                  radio
                  onChoose={() => setPlanId(row.id)}
                />
              ))}
            </div>
            <DialogPrimitive.Description className="mt-4 max-w-[60ch] text-[12px] leading-[1.6] text-pretty text-[var(--ink-500)]">
              {view.aside}
            </DialogPrimitive.Description>
            <div className="mt-auto flex flex-wrap items-center justify-between gap-x-4 gap-y-3 pt-6">
              <a
                href={view.email.href}
                className="text-[12px] text-[var(--blue)] hover:text-[var(--blue-hover)]"
              >
                {view.email.label}
              </a>
              <a
                href={view.book.href}
                target="_blank"
                rel="noreferrer"
                className={advButton("primary", "lg")}
              >
                {view.book.label}
                <span className="sr-only"> (opens in a new tab)</span>
                <ArrowUpRight
                  className="size-3.5"
                  strokeWidth={1.5}
                  aria-hidden
                />
              </a>
            </div>
          </div>
          <SidePanelClose />
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
