import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "@playwright/test";

/**
 * Esc with the Invite dialog's "For" list open closes the list, not the dialog.
 *
 * The dialog hears Esc before anything inside it, so the list's own key handler
 * cannot stop it: the dialog has to consume that press. Source-pinned, like
 * `invite-join-link-tab.spec.ts`.
 */

const read = (path: string) => readFileSync(join(process.cwd(), path), "utf8");

const INVITE = read("src/components/dashboard/team/roster-invite-dialog.tsx");
const SHELL = read("src/components/dashboard/team/dialog-shell.tsx");

test("the shell hands Esc to the dialog that asks for it", () => {
  expect(SHELL).toContain("onEscapeKeyDown={onEscapeKeyDown}");
  // The Close tooltip takes Esc while open, so it asks first too.
  expect(SHELL).toMatch(
    /onEscapeKeyDown\?\.\(event\);\s*if \(!event\.defaultPrevented\) onOpenChange\(false\);/,
  );
});

test("the invite dialog consumes Esc only while its list is on screen", () => {
  expect(INVITE).toContain("const listOpen = pickerOpen && showPicker;");
  expect(INVITE).toMatch(
    /if \(!listOpen\) return;\s*event\.preventDefault\(\);\s*setPickerOpen\(false\);/,
  );
  expect(INVITE).toMatch(/\{showPicker && \(\s*<InviteTargetPicker/);
});
