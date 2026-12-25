/**
 * The report page's bounded box, under the admin header, which carries the way
 * back. In a plain module: the page is a server component, and a string from a
 * "use client" file is only a reference there, which cannot be joined to other
 * class names.
 */
export const ADMIN_REPORT_BOX =
  "flex h-[calc(100dvh-var(--header-h))] w-full flex-col overflow-hidden bg-[var(--surface-card)]";
