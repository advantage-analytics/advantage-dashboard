import { expect, test } from "@playwright/test";
import { createLoader } from "./fixtures/vm-modules";

/**
 * Opening "Message Advantage" is a URL change, never a navigation: through
 * the router the whole page was rendered on the server again first.
 */
test("the dialog opens and closes without a navigation, keeping the page's params", () => {
  const writes: unknown[][] = [];
  const { showMessages } = createLoader({
    markUnknown: true,
    globals: {
      URLSearchParams,
      window: {
        location: {
          pathname: "/dashboard/matches/m-1",
          search: "?tab=film&messages=open",
        },
        history: { replaceState: (...args: unknown[]) => writes.push(args) },
      },
    },
  }).load("src/components/dashboard/support/support-dialog-mount.tsx") as {
    showMessages: (open: boolean) => void;
  };

  showMessages(true);
  showMessages(false);
  // Null state: Next syncs `useSearchParams()` only for a write without its own.
  expect(writes).toEqual([
    [null, "", "/dashboard/matches/m-1?tab=film&messages=open"],
    [null, "", "/dashboard/matches/m-1?tab=film"],
  ]);
});
