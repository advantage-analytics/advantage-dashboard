"use client";

import { createContext, useContext, useSyncExternalStore } from "react";
import { readIsMac } from "@/components/dashboard/ask/ask-shortcut";

/**
 * Key names off a Mac. Shortcuts are written in Mac symbols (`⌘`, `⇧`, `⌫`,
 * `↵`) everywhere in the source; under a `KeyNamesProvider` the keycaps and
 * the tooltips' keys print what a Windows or Linux keyboard prints instead.
 * Outside one nothing changes: only the label console and its guide mount it.
 */

const WINDOWS_KEYS: Readonly<Record<string, string>> = {
  "⌘": "Ctrl",
  "⇧": "Shift",
  "⌫": "Backspace",
  "↵": "Enter",
};

/** A combo's keys as Windows names them, Ctrl first as it is always written. */
export function windowsKeys(keys: readonly string[]): string[] {
  const named = keys.map((key) => WINDOWS_KEYS[key] ?? key);
  return named.includes("Ctrl")
    ? ["Ctrl", ...named.filter((key) => key !== "Ctrl")]
    : named;
}

/** A sentence that names a combo: "⇧Y gives…" is "Shift Y gives…". */
export function windowsKeyWords(text: string): string {
  return text.replace(/[⌘⇧]\s?/g, (key) => `${WINDOWS_KEYS[key.trim()]} `);
}

/** That sentence, in this keyboard's names. */
export function KeyWords({ children }: { children: string }) {
  return useWindowsKeys() ? windowsKeyWords(children) : children;
}

const WindowsKeys = createContext(false);

/** Whether to print Windows key names here. */
export const useWindowsKeys = () => useContext(WindowsKeys);

const never = () => () => {};
const readIsWindows = () => !readIsMac();

/** The server cannot know the keyboard, so it draws the Mac's symbols. */
export function KeyNamesProvider({ children }: { children: React.ReactNode }) {
  const windows = useSyncExternalStore(never, readIsWindows, () => false);
  return <WindowsKeys value={windows}>{children}</WindowsKeys>;
}
