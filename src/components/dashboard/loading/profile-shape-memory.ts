"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import {
  isCount,
  rememberShape,
  useRecalledShape,
  useRememberShape,
} from "./shape-memory";

/**
 * What a profile page last drew around its season: how tall the rail's player
 * block was (a school line, a name on two lines), how many icon buttons the
 * title had and whether the rail ended in a button. The route's skeleton can
 * only guess those from who is reading. Keyed by the page's address, as the
 * season's own shape is (`season-shape-memory.ts`).
 */
interface ProfileFrameShape {
  block: number;
  actions: number;
  foot: boolean;
  /** Whether a school stood under the name. Absent in an older record. */
  school?: boolean;
}

const SURFACE = "profile-frame";
/** Taller than any name and list the rail draws. */
const MOST_BLOCK = 400;

function isProfileFrameShape(value: unknown): value is ProfileFrameShape {
  const shape = value as ProfileFrameShape | null;
  return (
    !!shape &&
    typeof shape.block === "number" &&
    shape.block > 0 &&
    shape.block <= MOST_BLOCK &&
    isCount(shape.actions) &&
    shape.actions <= 2 &&
    typeof shape.foot === "boolean" &&
    (shape.school === undefined || typeof shape.school === "boolean")
  );
}

export function useRecalledProfileFrame(): ProfileFrameShape | undefined {
  return useRecalledShape(SURFACE, usePathname(), isProfileFrameShape);
}

/** Called by the loaded page's title actions, which know their own number. */
export function useRememberProfileFrame(actions: number): void {
  const page = usePathname();
  useEffect(() => {
    let live = true;
    // Measured before the typeface is in, a name can wrap elsewhere.
    void document.fonts.ready.then(() => {
      const block = document.querySelector("[data-profile-block]");
      if (!live || !block?.getClientRects().length) return;
      rememberShape(SURFACE, page, {
        block: block.getBoundingClientRect().height,
        actions,
        foot: document.querySelector("[data-rail-foot]") !== null,
        school: block.querySelector("[data-school-line]") !== null,
      } satisfies ProfileFrameShape);
    });
    return () => {
      live = false;
    };
  }, [page, actions]);
}

const PICKER = "profile-picker";
const isShown = (value: unknown): value is boolean =>
  typeof value === "boolean";

/**
 * Whether this page's title last had its "N of M matches" picker: a season
 * with nothing analyzed draws none. Undefined before the page has said.
 */
export function useRecalledMatchScope(): boolean | undefined {
  return useRecalledShape(PICKER, usePathname(), isShown);
}

/** Rendered where the picker is, or would be. Draws nothing. */
export function RememberMatchScope({ shown }: { shown: boolean }) {
  useRememberShape(PICKER, usePathname(), shown);
  return null;
}
