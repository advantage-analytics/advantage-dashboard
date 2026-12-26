import type { checkWindow } from "./check-window";
import type { CleanBar } from "./clean-bar";
import type { CleanCourtOverlay } from "./clean-court-overlay";
import type { cleanCallOf } from "./clean-edits";
import type { CleanGuide, cleanGuide, nextAfterCheck } from "./clean-flags";
import type { CleanPageBar } from "./clean-page-bar";
import type { CleanRail, cleanPermissions } from "./clean-rail";
import type { CleanAutosave } from "./use-clean-autosave";
import type { CleanSession } from "./use-clean-session";

/**
 * Check match, handed to the film room as a value.
 *
 * Types only, on purpose. The cleaning model, its list, rail, bar and court
 * overlay are most of the film room's code, and only a match's checker (its
 * owner, or an admin) ever uses them. So neither `film-tab.tsx` nor
 * `film-fullscreen.tsx` imports any of it: `film-tab-clean.tsx`, a chunk
 * loaded only for a viewer who may check, builds this kit and passes it down
 * as props. A viewer who cannot check gets `null` and downloads none of it.
 *
 * The pieces travel WITH the session so the room never has a session without
 * the parts that draw it: there is no second load to wait on, and nothing in
 * the room renders a frame behind the cleaner's edits.
 */
export interface CleanUi {
  Rail: typeof CleanRail;
  Bar: typeof CleanBar;
  /** The same bar under the report's own points list. */
  PageBar: typeof CleanPageBar;
  CourtOverlay: typeof CleanCourtOverlay;
  permissions: typeof cleanPermissions;
  guide: typeof cleanGuide;
  nextAfterCheck: typeof nextAfterCheck;
  checkWindow: typeof checkWindow;
  callOf: typeof cleanCallOf;
  /** The points drawer's width while cleaning (`CLEAN_LIST_WIDTH`). */
  listWidth: number;
}

export interface CleanKit {
  session: CleanSession;
  ui: CleanUi;
  /**
   * What is left to check, with no point open. Null on a match Verified by
   * Advantage, unless it is being compared.
   */
  guide: CleanGuide | null;
  /** The ball calls are in, or will not come: `guide` counts everything. */
  counted: boolean;
  /** Checking saves as it goes: where that is, and how to stop checking. */
  saving: CleanAutosave;
  /**
   * The room opened or closed: on a verified match, whose page counts
   * nothing, the vendor's ball calls are fetched the first time it opens.
   */
  onRoomOpen: (open: boolean) => void;
  /** Checking began or stopped: the time it takes is counted while it runs. */
  onCleaning: (cleaning: boolean) => void;
}
