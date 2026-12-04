"use client";

import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";

import { advButton } from "@/lib/ui/adv-button";

/**
 * A link in a grey pill with Copy beside it (affiliate boards 5b and 7).
 * `link` has no scheme; the copy carries `https://`. A refused clipboard
 * leaves the link on screen to select.
 */
export function CopyLink({
  link,
  icon = false,
}: {
  link: string;
  /** Settings' Copy carries the copy glyph; the admin page's doesn't. */
  icon?: boolean;
}) {
  const [copied, setCopied] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <div className="flex items-center gap-2">
      <span className="mono flex h-[34px] min-w-0 flex-1 items-center truncate rounded-[var(--radius-element)] border border-[var(--border-hairline)] bg-[var(--surface-subtle)] px-3 text-[12px] text-[var(--ink-700)]">
        {link}
      </span>
      <button
        type="button"
        aria-live="polite"
        className={advButton("outline", "sm")}
        onClick={async () => {
          try {
            await navigator.clipboard.writeText(`https://${link}`);
            setCopied(true);
            clearTimeout(timer.current);
            timer.current = setTimeout(() => setCopied(false), 2000);
          } catch {
            // The link is on screen and selectable.
          }
        }}
      >
        {icon &&
          (copied ? (
            <Check className="size-3.5" strokeWidth={2} aria-hidden="true" />
          ) : (
            <Copy className="size-3.5" strokeWidth={1.5} aria-hidden="true" />
          ))}
        {copied ? "Copied" : "Copy"}
      </button>
    </div>
  );
}
