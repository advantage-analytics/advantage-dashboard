"use client";

/**
 * useWizardKeys — the wizard's keyboard, lifted out of `UploadMatchFlow` so the
 * chrome (`WizardShell`) and the keys that drive it can be adopted together by
 * any step-by-step page. It owns no state: every decision it makes is handed
 * in, and `continueDisabled` is computed exactly where it always was.
 */

import { useEffect, type RefObject } from "react";

/** Radix's own mark that a dialog is open on top of the step. */
export const OPEN_DIALOG =
  '[role="alertdialog"][data-state="open"], [role="dialog"][data-state="open"]';

/**
 * Does this element own its own Enter key?
 *
 * Used by both the footer hint (which swaps to the chord while you are typing)
 * and the Enter handler (which must not submit out from under a form control).
 * One rule, because two shapes of it in one file is how they drift.
 */
export function isFormControl(el: EventTarget | null): boolean {
  const node = el as HTMLElement | null;
  if (!node) return false;
  const tag = node.tagName;
  return (
    tag === "INPUT" ||
    tag === "TEXTAREA" ||
    tag === "SELECT" ||
    node.isContentEditable ||
    node.getAttribute("role") === "combobox" ||
    // A react-aria `DateSegment` — `DateField`'s month, day and year — is a
    // `<span role="spinbutton">`, not an input, so it matched nothing above and
    // a plain Enter typed into the middle of a date advanced the whole step.
    // It owns its keyboard the way a field does; Enter inside it is not a
    // submit.
    node.getAttribute("role") === "spinbutton" ||
    // A closed popup trigger — `MenuSelect`'s button, or anything else that
    // declares `aria-haspopup` — owns its Enter the way a native `<select>`
    // does: Enter opens it. Without this the dual builder's Site cell
    // advanced the whole step on Enter (the capture-phase handler below
    // called `onContinue()` and then prevented the click that would have
    // opened the menu), a regression from the native select this replaced,
    // which the `SELECT` branch above had always covered. An OPEN one is
    // already handled below by `aria-expanded="true"`.
    node.hasAttribute("aria-haspopup")
  );
}

/**
 * Is this element a way somewhere else — a link, or one of the footer's exits?
 *
 * Plain Enter on these must do what a click does. A link navigates and Back
 * steps back; before this, the Enter handler read both as "not a field" and
 * ran Continue instead, cancelling the key's own activation — so Enter on the
 * footer's Cancel, on the last step of a new dual, CREATED the dual.
 *
 * Deliberately narrower than "any button": a provider tile or an event card is
 * a plain button whose Enter IS Continue, and `isFormControl` stays false for
 * those. `WizardShell` marks its Back with `data-wizard-exit`; Cancel is a
 * link, as is anything else in a step that leaves it.
 */
export function isWizardExit(el: EventTarget | null): boolean {
  const node = el as HTMLElement | null;
  return Boolean(node?.closest?.("a[href], [data-wizard-exit]"));
}

export interface UseWizardKeysOptions {
  /** The step content's root — the ⌘/Ctrl+Enter focus walk stays inside it. */
  contentRef: RefObject<HTMLDivElement | null>;
  /** Whether Esc has a previous step to go to. False on the first step. */
  canGoBack: boolean;
  onBack: () => void;
  continueDisabled: boolean;
  onContinue: () => void;
}

// Keyboard:
//   • Plain Enter advances the wizard when focus is outside form controls
//     (so score-entry and dropdowns keep their native Enter semantics —
//     focus chain in DetailsContent, opening selects, etc.).
//   • ⌘/Ctrl+Enter advances *focus* to the next field — same idea as Tab,
//     but reachable without the user having to retrain pinkies. Submitting
//     the wizard is reserved for the explicit Continue button so a fast-typed
//     chord can never skip a missed field.
//   • Esc steps back when there's a previous step. On the first step it does
//     nothing: leaving is a deliberate click, not a stray keypress.
export function useWizardKeys({
  contentRef,
  canGoBack,
  onBack,
  continueDisabled,
  onContinue,
}: UseWizardKeysOptions): void {
  useEffect(() => {
    const focusNextField = () => {
      // Walk forward through the step content's tabbables. When the user runs
      // out of fields, fall through to the Continue button so the terminal
      // chord lands on submit instead of silently no-op'ing.
      const root = contentRef.current;
      if (!root) return;
      // `tabindex="-1"` is excluded on every kind, not only the bare
      // `[tabindex]` clause: it is how a native control takes itself out of
      // the tab order, and this walk is the tab order. `DateField` renders a
      // visually-hidden `<input type="date" tabindex="-1">` for form
      // submission after its calendar button; without this the chord landed
      // there, on nothing visible, and needed a second press to move on.
      const list = Array.from(
        root.querySelectorAll<HTMLElement>(
          'a:not([tabindex="-1"]), button:not([disabled]):not([tabindex="-1"]), input:not([disabled]):not([tabindex="-1"]), select:not([disabled]):not([tabindex="-1"]), textarea:not([disabled]):not([tabindex="-1"]), [tabindex]:not([tabindex="-1"])',
        ),
      ).filter(
        (el) => el.offsetParent !== null || el === document.activeElement,
      );
      const idx = list.indexOf(document.activeElement as HTMLElement);
      if (idx === -1) return;
      const inFieldNext = list[idx + 1];
      if (inFieldNext) {
        inFieldNext.focus();
        // Select text inputs so the next keystroke replaces, matching the
        // behavior of tabbing into a numeric score cell.
        if (
          inFieldNext instanceof HTMLInputElement &&
          /text|number|search|email|url/i.test(inFieldNext.type || "text")
        ) {
          inFieldNext.select();
        }
        return;
      }
      // Walked past the last field — hand focus to Continue with a one-shot
      // ring pulse so the chord-to-submit handoff isn't silent.
      const cta = document.querySelector<HTMLElement>(
        "[data-wizard-continue]:not([disabled])",
      );
      if (!cta) return;
      cta.focus();
      cta.classList.remove("animate-chord-pulse");
      // Force a reflow so re-adding the class restarts the animation if it
      // was already mid-flight from a prior chord press.
      void cta.offsetWidth;
      cta.classList.add("animate-chord-pulse");
      const onEnd = () => {
        cta.classList.remove("animate-chord-pulse");
        cta.removeEventListener("animationend", onEnd);
      };
      cta.addEventListener("animationend", onEnd);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      // Cheapest test first: this listener sees EVERY keystroke on the page, and
      // only two keys can do anything below. Scanning the document for open
      // popovers before this check meant paying two full-document
      // querySelectors per character typed into the score boxes.
      if (e.key !== "Escape" && e.key !== "Enter") return;

      // An open menu owns the keyboard, and this runs in the CAPTURE phase to
      // find out. Radix dismisses its popovers from a document-level listener,
      // which fires before a window-level one — so by the time a bubble-phase
      // handler saw the event, aria-expanded had already flipped back to false
      // and Escape popped the wizard step as well as the menu it was aimed at.
      // Capturing means the question "is something open?" is asked while the
      // answer is still true, and the menu still gets its Escape afterwards.
      // An open dialog owns it for the same reason, and has no expanded
      // trigger to find: a confirm opened in code ("Start over with a different
      // player?", "Remove entered set scores?") would otherwise lose Escape to
      // Back — the step changing under a question still on screen — and Enter
      // on its focused Cancel to Continue. Keyed on Radix's `data-state`:
      // `MobileGate`'s `role="alertdialog"` is always in the DOM (hidden by CSS
      // above `md`), and a bare role match would switch these keys off for good.
      const active = document.activeElement as HTMLElement | null;
      if (
        active?.tagName === "SELECT" ||
        document.querySelector(`[aria-expanded="true"], ${OPEN_DIALOG}`)
      ) {
        return;
      }

      if (e.key === "Escape" && canGoBack) {
        e.preventDefault();
        e.stopPropagation();
        onBack();
        return;
      }
      if (e.key !== "Enter" || e.shiftKey || e.altKey) return;

      if (e.metaKey || e.ctrlKey) {
        e.preventDefault();
        focusNextField();
        return;
      }

      if (isFormControl(e.target) || isWizardExit(e.target)) return;
      if (continueDisabled) return;
      e.preventDefault();
      onContinue();
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [contentRef, continueDisabled, onContinue, canGoBack, onBack]);
}
