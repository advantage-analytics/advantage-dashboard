"use client";

import { useSyncExternalStore, type ReactNode } from "react";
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

/**
 * Takes the element around it out before the first paint, for who has been in
 * or for who has not. Blocked storage counts as having been, as
 * `readCheckIntroSeen` has it.
 */
function HideWhen({ seen }: { seen: boolean }) {
  const script = `(function(){var p=document.currentScript.parentElement,s=true;try{s=localStorage.getItem(${JSON.stringify(CHECK_INTRO_SEEN_STORAGE_KEY)})==="1"}catch(e){}if(s===${seen})p.style.display="none"})()`;
  return (
    <script
      suppressHydrationWarning
      dangerouslySetInnerHTML={{ __html: script }}
    />
  );
}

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
      {seen === null && <HideWhen seen />}
    </div>
  );
}

/**
 * What stands on the page only while the first-check notice does not, in the
 * server's HTML, which has to carry both: the grey notes on Statistics. It has
 * no box of its own.
 */
export function UnlessCheckFirst({ children }: { children: ReactNode }) {
  return (
    <div
      className="contents"
      data-unless-check-first=""
      suppressHydrationWarning
    >
      {children}
      <HideWhen seen={false} />
    </div>
  );
}
