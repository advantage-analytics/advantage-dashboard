"use client";

import { Loader2 } from "lucide-react";
import {
  advButton,
  type AdvButtonSize,
  type AdvButtonVariant,
} from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

type Size = Exclude<AdvButtonSize, "lg">;

/**
 * The button the settings pages use: `advButton()` as a component, with a
 * spinner while `loading`. It draws nothing of its own, so a settings page and
 * every other page share one button, its touch area and its focus ring.
 */
export function SettingsButton({
  children,
  variant = "primary",
  size = "md",
  loading = false,
  disabled,
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: AdvButtonVariant;
  size?: Size;
  loading?: boolean;
}) {
  const isDisabled = disabled || loading;

  return (
    <button
      type="button"
      disabled={isDisabled}
      className={cn(advButton(variant, size), className)}
      {...props}
    >
      {loading && (
        <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
      )}
      {children}
    </button>
  );
}

/**
 * A square icon-only button: the month stepper's chevrons and the roster's
 * remove ×. `tone="danger"` only changes the hover ink — the resting state of a
 * destructive icon should be as quiet as its neighbours.
 */
export function SettingsIconButton({
  label,
  tone = "default",
  className,
  children,
  ...props
}: Omit<React.ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & {
  label: string;
  tone?: "default" | "danger";
}) {
  return (
    <button
      type="button"
      aria-label={label}
      className={cn(
        "flex size-5 items-center justify-center rounded-[var(--radius-element)] transition-colors duration-[var(--duration-fast)]",
        "focus-visible:outline-none",
        "disabled:cursor-not-allowed disabled:opacity-40",
        tone === "danger"
          ? "text-[var(--ink-300)] hover:bg-[var(--surface-subtle)] hover:text-[var(--danger)]"
          : "text-[var(--ink-600)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-700)]",
        "enabled:cursor-pointer",
        className,
      )}
      {...props}
    >
      {children}
    </button>
  );
}
