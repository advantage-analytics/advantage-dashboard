"use client";

import { useEffect, useRef } from "react";
import { Tag } from "lucide-react";

import type { CodeStripView } from "@/lib/billing/checkout-code-view";
import { cn } from "@/lib/utils";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";

/**
 * "Have a code?", the field, or the strip a code folds into (board 2b). Draws
 * `CodeStripView` and holds no copy of its own.
 */
export function CheckoutCodeStrip({
  view,
  onOpen,
  onEdit,
  onBlur,
  onApply,
  onRemove,
}: {
  view: CodeStripView;
  onOpen: () => void;
  onEdit: (value: string) => void;
  onBlur: () => void;
  onApply: () => void;
  onRemove: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const isField = view.kind === "field";
  // Focus jumps to the field when it opens.
  useEffect(() => {
    if (isField) inputRef.current?.focus();
  }, [isField]);

  if (view.kind === "link") {
    return (
      <button
        type="button"
        onClick={onOpen}
        className={cn(TEXT_ACTION_CLASS, "self-start text-[12px]")}
      >
        {view.label}
      </button>
    );
  }

  if (view.kind === "strip") {
    return (
      <div className="flex items-center gap-2.5 border-b border-[var(--border-hairline)] pb-2.5 text-[12px] leading-[1.6] text-[var(--ink-600)]">
        <Tag
          className="size-3.5 shrink-0 text-[var(--ink-300)]"
          strokeWidth={1.5}
          aria-hidden
        />
        <span className="flex-1">
          <span className="font-medium text-[var(--ink-900)]">{view.name}</span>{" "}
          · {view.detail}
        </span>
        {view.removable && (
          <button
            type="button"
            onClick={onRemove}
            className={cn(TEXT_ACTION_CLASS, "text-[12px]")}
          >
            Remove
          </button>
        )}
      </div>
    );
  }

  const errorId = "checkout-code-error";
  return (
    <div className="flex flex-col gap-1.5">
      <form
        className={cn(
          "flex items-center gap-3 pb-[9px]",
          view.error
            ? "border-b-2 border-[var(--error)]"
            : "border-b-2 border-[var(--blue)]",
        )}
        onSubmit={(event) => {
          event.preventDefault();
          if (!view.applyDisabled) onApply();
        }}
      >
        <label className="sr-only" htmlFor="checkout-code">
          {view.label}
        </label>
        <input
          ref={inputRef}
          id="checkout-code"
          name="code"
          autoComplete="off"
          autoCapitalize="characters"
          spellCheck={false}
          maxLength={40}
          value={view.value}
          placeholder={view.placeholder}
          readOnly={view.apply !== "Apply"}
          aria-invalid={view.error ? true : undefined}
          aria-describedby={view.error ? errorId : undefined}
          onChange={(event) => onEdit(event.target.value)}
          onBlur={onBlur}
          // The underline turns blue at focus: that is the field's one mark.
          data-focus-ring="none"
          className="min-w-0 flex-1 bg-transparent text-[14px] tracking-[0.4px] text-[var(--ink-900)] outline-none placeholder:tracking-normal placeholder:text-[var(--ink-500)]"
        />
        <button
          type="submit"
          disabled={view.applyDisabled}
          // Pressing Apply must not blur an empty field shut first.
          onMouseDown={(event) => event.preventDefault()}
          className={cn(
            TEXT_ACTION_CLASS,
            "text-[12px] disabled:cursor-default disabled:text-[var(--ink-500)]",
          )}
        >
          {view.apply}
        </button>
      </form>
      {view.error && (
        <p
          id={errorId}
          role="alert"
          className="text-[11px] leading-[1.5] text-[var(--error)]"
        >
          {view.error}
        </p>
      )}
    </div>
  );
}
