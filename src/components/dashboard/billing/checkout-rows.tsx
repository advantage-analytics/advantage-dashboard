"use client";

import { Check } from "lucide-react";
import { PendingBar } from "@/components/dashboard/loading/pending";
import { StatePill } from "@/components/ui/state-pill";
import type { CheckoutRowView } from "@/lib/billing/checkout-view";
import { cn } from "@/lib/utils";

/**
 * The rows and the pills the plan dialogs choose with: the checkout's, and a
 * college program's plans.
 */

const rowCls = (on: boolean) =>
  cn(
    "flex w-full items-center gap-3.5 rounded-[10px] border px-4 py-3 text-left transition-colors duration-200",
    on
      ? "border-[var(--blue)] bg-[var(--blue-pressed)] shadow-[0_0_0_1px_var(--blue)]"
      : "border-[var(--border-field)]",
  );

function RadioMark({ on }: { on: boolean }) {
  return (
    <span
      className={cn(
        "flex size-4 shrink-0 items-center justify-center rounded-full",
        on ? "bg-[var(--blue)]" : "border border-[var(--ink-300)]",
      )}
      aria-hidden
    >
      {on && <Check className="size-2.5 text-white" strokeWidth={3} />}
    </span>
  );
}

export function CheckoutRow({
  row,
  radio,
  onChoose,
}: {
  /** Any list's row: only "current" is drawn differently. */
  row: Omit<CheckoutRowView, "id"> & { id: string };
  /** One of several ways to pay; false for the single extra-hours row. */
  radio: boolean;
  onChoose: () => void;
}) {
  const body = (
    <>
      {radio &&
        (row.selectable ? (
          <RadioMark on={row.selected} />
        ) : (
          <span className="size-4 shrink-0" aria-hidden />
        ))}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="inline-flex items-center gap-2 text-[13px] font-medium text-[var(--ink-900)]">
          {row.name}
          {row.pill && <StatePill>{row.pill}</StatePill>}
        </span>
        {row.pending ? (
          <PendingBar className="mt-1 inline-block h-2.5 w-44" />
        ) : (
          <span className="text-[11px] text-[var(--ink-500)]">{row.line}</span>
        )}
      </span>
      <span className="flex w-[112px] shrink-0 flex-col items-end leading-tight">
        {row.pending ? (
          <PendingBar className="my-1.5 inline-block h-3 w-14" />
        ) : (
          <span className="flex items-baseline gap-1.5">
            {row.was && (
              <s className="text-[12px] text-[var(--ink-400)]">{row.was}</s>
            )}
            <span
              className={cn(
                "text-[16px] leading-6 tabular-nums",
                row.id === "current"
                  ? "text-[var(--ink-500)]"
                  : "text-[var(--ink-900)]",
              )}
            >
              {row.price}
            </span>
          </span>
        )}
        {row.then && (
          <span className="text-[11px] whitespace-nowrap text-[var(--ink-500)]">
            {row.then}
          </span>
        )}
      </span>
    </>
  );

  return (
    <>
      {row.caption && (
        <span className="mt-2 mb-0.5 text-[11px] text-[var(--ink-500)]">
          {row.caption}
        </span>
      )}
      {radio && row.selectable ? (
        <button
          type="button"
          role="radio"
          aria-checked={row.selected}
          onClick={onChoose}
          className={cn(
            rowCls(row.selected),
            "cursor-pointer focus-visible:shadow-[0_0_0_2px_var(--blue)] focus-visible:outline-none",
            !row.selected && "hover:bg-[var(--surface-subtle)]",
          )}
        >
          {body}
        </button>
      ) : (
        <div
          className={rowCls(!radio)}
          {...(row.pending
            ? { role: "status", "aria-label": `${row.line}…` }
            : {})}
        >
          {body}
        </div>
      )}
    </>
  );
}

/**
 * The 28px view pills (`CountPills` in the admin console, same classes):
 * mutually exclusive, so `radio` roles.
 */
export function ChoicePills<T extends string>({
  options,
  value,
  onChange,
  label,
}: {
  options: { value: T; label: string }[];
  value: T;
  onChange: (value: T) => void;
  label: string;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      className="flex flex-wrap items-center gap-1.5"
    >
      {options.map((option) => {
        const on = option.value === value;
        return (
          <button
            key={option.value}
            type="button"
            role="radio"
            aria-checked={on}
            onClick={() => onChange(option.value)}
            className={cn(
              "h-7 cursor-pointer rounded-full border px-3 text-[12px] whitespace-nowrap tabular-nums transition-colors duration-200 focus-visible:shadow-[0_0_0_2px_var(--blue)] focus-visible:outline-none",
              on
                ? "border-[var(--border-medium)] bg-[var(--surface-subtle)] font-medium text-[var(--ink-900)]"
                : "border-[var(--border-hairline)] bg-[var(--surface-card)] text-[var(--ink-600)] hover:text-[var(--ink-900)]",
            )}
          >
            {option.label}
          </button>
        );
      })}
    </div>
  );
}
