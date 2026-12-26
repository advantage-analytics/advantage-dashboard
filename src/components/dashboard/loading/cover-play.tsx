import { Play } from "lucide-react";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

/**
 * The All points and playlist cards' Play, loaded (`film-point-card.tsx`) and
 * pending. Its own file, so a loading chunk does not pull in the card.
 */
export const COVER_PLAY_CLASS = cn(advButton("primary", "sm"), "gap-1.5");

export function CoverPlayFace() {
  return (
    <>
      <Play
        className="size-3"
        fill="currentColor"
        strokeWidth={1.5}
        aria-hidden="true"
      />
      Play
    </>
  );
}
