"use client";

import { useSyncExternalStore } from "react";
import { Flag } from "lucide-react";

import {
  CHECK_INTRO_SEEN_EVENT,
  CHECK_INTRO_SEEN_STORAGE_KEY,
  readCheckIntroSeen,
} from "@/components/dashboard/matches/match-detail/film/film-room-prefs";
import {
  noteIconCls,
  noteStripCls,
} from "@/components/dashboard/matches/new-match-wizard/styles";
import { cn } from "@/lib/utils";

function subscribe(onChange: () => void) {
  window.addEventListener(CHECK_INTRO_SEEN_EVENT, onChange);
  window.addEventListener("storage", onChange);
  return () => {
    window.removeEventListener(CHECK_INTRO_SEEN_EVENT, onChange);
    window.removeEventListener("storage", onChange);
  };
}

/**
 * Whether the Check room has been opened on this browser, or null on the
 * server and while hydrating, when nobody can say.
 */
export function useCheckIntroSeen(): boolean | null {
  return useSyncExternalStore<boolean | null>(
    subscribe,
    readCheckIntroSeen,
    () => null,
  );
}

/** Takes the strip out before the first paint for who has been in. */
const HIDE_WHEN_SEEN = `(function(){var s=document.currentScript.parentElement;try{if(localStorage.getItem(${JSON.stringify(CHECK_INTRO_SEEN_STORAGE_KEY)})!=="1")return}catch(e){}s.style.display="none"})()`;

/**
 * The first-check notice's place (`check-first-notice.tsx`), for a match whose
 * owner will see it unless they have opened the Check room here before. Only
 * the browser knows that, so server HTML carries the strip and a script that
 * hides it (as `home-shape-memory.tsx` does its rows): the title under it
 * stands still for both.
 */
export function CheckFirstPending() {
  const seen = useCheckIntroSeen();
  if (seen) return null;
  return (
    <div
      aria-hidden="true"
      data-check-first-pending=""
      suppressHydrationWarning
      className={cn(noteStripCls, "shrink-0")}
    >
      <Flag className={noteIconCls} strokeWidth={1.5} />
      {/* One line, with no bars: on the strip's own grey they would not show. */}
      <span className="h-[1.6em]" />
      {seen === null && (
        <script
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: HIDE_WHEN_SEEN }}
        />
      )}
    </div>
  );
}
