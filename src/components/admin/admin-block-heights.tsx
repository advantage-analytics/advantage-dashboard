"use client";

import { useEffect } from "react";
import {
  rememberShape,
  useRecalledShape,
} from "@/components/dashboard/loading/shape-memory";

/**
 * How tall a record page's blocks last were, for its skeleton: a program's
 * facts wrap by how many it has, and its list is as long as its people. A
 * block opts in with `data-block="<name>"`. Keyed by the record.
 */
type Heights = Record<string, number>;

const SURFACE = "admin-blocks";
/** A little past any window; what is under it is out of sight. */
const MOST = 2000;

function isHeights(value: unknown): value is Heights {
  return (
    !!value &&
    typeof value === "object" &&
    Object.values(value).every(
      (height) => typeof height === "number" && height > 0 && height <= MOST,
    )
  );
}

export function useRecalledBlockHeights(recordId: string): Heights {
  return useRecalledShape(SURFACE, recordId, isHeights) ?? {};
}

/** Rendered beside the loaded blocks. Draws nothing. */
export function RememberBlockHeights({ recordId }: { recordId: string }) {
  useEffect(() => {
    let live = true;
    void document.fonts.ready.then(() => {
      if (!live) return;
      const heights: Heights = {};
      for (const block of document.querySelectorAll<HTMLElement>(
        "[data-block]",
      )) {
        const { height } = block.getBoundingClientRect();
        if (height > 0)
          heights[block.dataset.block ?? ""] = Math.min(MOST, height);
      }
      rememberShape(SURFACE, recordId, heights);
    });
    return () => {
      live = false;
    };
  }, [recordId]);
  return null;
}
