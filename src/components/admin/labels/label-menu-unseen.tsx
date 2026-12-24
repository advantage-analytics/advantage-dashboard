"use client";

import { VideoOff } from "lucide-react";
import { FloatMenuItem, type FloatMenuTone } from "@/components/ui/float-menu";
import { cn } from "@/lib/utils";

/** "Can't see this point" or game: a check where it is so, picked to undo. */
export function UnseenItem({
  label,
  chosen,
  tone,
  onSelect,
}: {
  label: string;
  chosen: boolean;
  tone: FloatMenuTone;
  onSelect: () => void;
}) {
  return (
    <FloatMenuItem
      label={label}
      chosen={chosen}
      className="items-center rounded-[var(--radius-button)]"
      icon={
        <VideoOff
          className={cn(
            "-mt-px size-3",
            tone === "dark" ? "text-white/50" : "text-[var(--ink-500)]",
          )}
          strokeWidth={1.5}
          aria-hidden="true"
        />
      }
      onSelect={onSelect}
    />
  );
}
