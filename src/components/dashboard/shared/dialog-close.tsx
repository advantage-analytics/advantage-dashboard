"use client";

import { useRef, type ComponentProps } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { X } from "lucide-react";
import { ChromeTooltip } from "@/components/dashboard/shared/chrome-tooltip";

/**
 * A Radix dialog's close X with its dark label.
 *
 * An open tooltip is the topmost dismissable layer, so Radix hands it Esc and
 * the dialog under it never hears the key. Esc therefore presses the X, which
 * is what the reader asked for.
 */
export function DialogClose(
  props: Omit<ComponentProps<typeof DialogPrimitive.Close>, "children">,
) {
  const ref = useRef<HTMLButtonElement>(null);
  return (
    <ChromeTooltip label="Close" onEscapeKeyDown={() => ref.current?.click()}>
      <DialogPrimitive.Close ref={ref} aria-label="Close" {...props}>
        <X className="size-3.5" strokeWidth={1.5} aria-hidden />
      </DialogPrimitive.Close>
    </ChromeTooltip>
  );
}
