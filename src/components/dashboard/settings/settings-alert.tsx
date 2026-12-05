"use client";

import { useEffect, useRef } from "react";
import { AlertCircle, CheckCircle2, Info, X } from "lucide-react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";

type AlertType = "success" | "error" | "info";

interface SettingsAlertProps {
  type: AlertType;
  message: string;
  onDismiss?: () => void;
  autoDismissMs?: number;
}

interface AlertConfig {
  icon: LucideIcon;
  bg: string;
  border: string;
  text: string;
  iconColor: string;
}

const alertConfig: Record<AlertType, AlertConfig> = {
  success: {
    icon: CheckCircle2,
    bg: "bg-[var(--success-tint-04)]",
    border: "border-[var(--success-tint-20)]",
    text: "text-[var(--success)]",
    iconColor: "text-[var(--success)]",
  },
  error: {
    icon: AlertCircle,
    bg: "bg-[var(--danger-tint-15)]",
    border: "border-[var(--danger-tint-15)]",
    text: "text-[var(--danger)]",
    iconColor: "text-[var(--danger)]",
  },
  info: {
    icon: Info,
    bg: "bg-[var(--blue-tint-08)]",
    border: "border-[var(--blue-tint-12)]",
    text: "text-[var(--blue)]",
    iconColor: "text-[var(--blue)]",
  },
};

const AUTO_DISMISS_TYPES: AlertType[] = ["success", "info"];

export function SettingsAlert({
  type,
  message,
  onDismiss,
  autoDismissMs = 4000,
}: SettingsAlertProps): React.ReactElement {
  const config = alertConfig[type];
  const Icon = config.icon;
  // Latest-value ref so the auto-dismiss timer isn't torn down and restarted
  // every time the parent passes a new onDismiss identity.
  //
  // Written in an effect, not during render: mutating a ref while rendering is
  // unsafe under concurrent rendering, where a render can be discarded or
  // replayed (react-hooks/refs). This effect is declared before the timer
  // effect below so the timer always observes the committed value; on first
  // mount useRef's initial argument already holds it.
  const onDismissRef = useRef(onDismiss);
  useEffect(() => {
    onDismissRef.current = onDismiss;
  });

  useEffect(() => {
    if (!onDismissRef.current || !AUTO_DISMISS_TYPES.includes(type)) return;

    const timer = setTimeout(() => onDismissRef.current?.(), autoDismissMs);
    return () => clearTimeout(timer);
  }, [type, autoDismissMs]);

  const isError = type === "error";

  return (
    <div
      role={isError ? "alert" : "status"}
      aria-live={isError ? "assertive" : "polite"}
      className={cn(
        "flex animate-in items-start gap-3 rounded-[var(--radius-element)] border px-4 py-3 duration-[var(--duration-hover)] fade-in slide-in-from-top-1",
        config.bg,
        config.border,
      )}
    >
      <Icon
        className={cn("mt-0.5 size-3.5 flex-shrink-0", config.iconColor)}
        strokeWidth={1.5}
        aria-hidden="true"
      />
      <p className={cn("flex-1 text-[12px] leading-relaxed", config.text)}>
        {message}
      </p>
      {onDismiss && (
        <ChromeTooltip label="Dismiss">
          <button
            onClick={onDismiss}
            aria-label="Dismiss alert"
            className={cn(
              "flex size-4 flex-shrink-0 items-center justify-center rounded transition-colors hover:bg-black/5 focus-visible:outline-none",
              config.text,
            )}
          >
            <X className="size-3" strokeWidth={1.5} />
          </button>
        </ChromeTooltip>
      )}
    </div>
  );
}
