import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import { signOutToSwitchAccounts } from "@/lib/auth/switch-account";

import { createLoader } from "./fixtures/vm-modules";

/**
 * What `/oauth/consent` says, read from the shipped `ConsentView`.
 *
 * The page hands an AI app a sign-in for the person's account, so three
 * things on it are held here: a hosted app is named by this app's own word
 * for its callback and never by the name it registered; an app on the
 * person's computer is described as a claim, with the one warning; and the
 * way to use another account tells the person to connect again from the app,
 * because the link does not come back to this request.
 */
type Props = {
  connector: "claude" | "chatgpt" | "gemini" | "cursor" | "local" | null;
  clientName: string;
  email: string | undefined;
  returnsTo: string | null;
  authorizationId: string;
  action: (formData: FormData) => Promise<void>;
};

function render(props: Partial<Props>): string {
  const loader = createLoader({
    stubs: {
      "react-dom": { useFormStatus: () => ({ pending: false, data: null }) },
      "posthog-js": { __esModule: true, default: { reset() {} } },
      "@/lib/posthog-client": { isPostHogConfigured: false },
      "@/lib/supabase/client": { createClient: () => ({}) },
      "@/lib/analytics": { track() {} },
    },
  });
  const { ConsentView } = loader.load(
    "src/app/(auth)/oauth/consent/consent-view.tsx",
  ) as { ConsentView: React.ComponentType<Props> };
  const markup = renderToStaticMarkup(
    React.createElement(ConsentView, {
      connector: "chatgpt",
      clientName: "ChatGPT",
      email: "jordan.avery@university.edu",
      returnsTo: "chatgpt.com",
      authorizationId: "abc12345",
      action: async () => {},
      ...props,
    }),
  );
  // Tags out, entities back, so a sentence split across spans reads whole.
  return markup
    .replace(/<[^>]+>/g, "")
    .replace(/&#x27;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/\s+/g, " ");
}

test("a hosted app is named from its callback, not from the name it registered", () => {
  const text = render({ connector: "chatgpt", clientName: "Totally Claude" });
  expect(text).toContain("Allow ChatGPT to Use Your Account?");
  expect(text).not.toContain("Totally Claude");
  expect(text).toContain("Signed in as jordan.avery@university.edu.");
  expect(text).toContain("You'll return to chatgpt.com.");
  expect(text).not.toContain("on this computer");
});

test("an app on this computer is a claim, with the one warning and its local address", () => {
  const text = render({
    connector: "local",
    clientName: "Claude Code",
    returnsTo: "localhost:54321",
  });
  expect(text).toContain("Allow an App on This Computer?");
  expect(text).toContain("An app calling itself Claude Code wants to use");
  expect(text).toContain(
    "Only allow this if you just started it on this computer.",
  );
  expect(text).toContain("You'll return to localhost:54321, on this computer.");
});

test("using another account means connecting again from the app", () => {
  expect(render({ connector: "claude" })).toContain(
    "To use another account, switch accounts and connect again from Claude.",
  );
  expect(render({ connector: "local", clientName: "Claude Code" })).toContain(
    "To use another account, switch accounts and start it again.",
  );
});

test("an account with no email is still told it is signed in", () => {
  expect(render({ email: undefined })).toContain("You are signed in. To use");
  expect(
    render({ connector: "local", clientName: "Cursor", email: undefined }),
  ).toContain(
    "An app calling itself Cursor wants to use your Advantage account.",
  );
});

test("the page says what the app can do, the one thing it cannot, and how long it lasts", () => {
  const text = render({});
  for (const line of [
    "Reads your matches and statistics",
    "Asks questions, which use your Ask questions",
    "Edits a match's details, never its score",
    "Starts upload drafts you finish yourself",
    "Cannot delete a match or its statistics",
    "Allow only a connection you started yourself.",
    "Stays connected until you disconnect it in Settings › Connections.",
  ]) {
    expect(text).toContain(line);
  }
});

/**
 * A failed sign-out says so after the sentence, not inside it: the line is a
 * block, and beside the link it would cut "switch accounts" off from "and
 * connect again from…".
 */
test("a failed sign-out is reported after the whole sentence", () => {
  const loader = createLoader({
    stubs: {
      "posthog-js": { __esModule: true, default: { reset() {} } },
      "@/lib/posthog-client": { isPostHogConfigured: false },
      "@/lib/supabase/client": { createClient: () => ({}) },
    },
  });
  const { SwitchAccountText } = loader.load(
    "src/app/(auth)/oauth/consent/switch-account-link.tsx",
  ) as {
    SwitchAccountText: React.ComponentType<{
      then: string;
      busy: boolean;
      failed: boolean;
      onSwitch: () => void;
    }>;
  };
  const markup = renderToStaticMarkup(
    React.createElement(SwitchAccountText, {
      then: "connect again from Claude",
      busy: false,
      failed: true,
      onSwitch: () => {},
    }),
  );
  const sentenceEnd = markup.indexOf("connect again from Claude.");
  const alert = markup.indexOf('role="alert"');
  expect(sentenceEnd).toBeGreaterThan(-1);
  expect(alert).toBeGreaterThan(sentenceEnd);
  expect(markup).toContain("Couldn&#x27;t sign you out. Try again.");
  // At rest there is no alert at all.
  expect(
    renderToStaticMarkup(
      React.createElement(SwitchAccountText, {
        then: "start it again",
        busy: false,
        failed: false,
        onSwitch: () => {},
      }),
    ),
  ).not.toContain('role="alert"');
});

/** The click itself: what pressing "switch accounts" does, in order. */
test.describe("pressing switch accounts", () => {
  function deps(signOut: () => Promise<{ error: unknown }>) {
    const calls: string[] = [];
    return {
      calls,
      run: () =>
        signOutToSwitchAccounts({
          signOut: () => {
            calls.push("signOut");
            return signOut();
          },
          resetAnalytics: () => calls.push("reset"),
          goTo: (path) => calls.push(`go ${path}`),
        }),
    };
  }

  test("signs out, forgets the analytics identity, then goes to sign-in", async () => {
    const { calls, run } = deps(async () => ({ error: null }));
    expect(await run()).toBe(true);
    expect(calls).toEqual(["signOut", "reset", "go /login"]);
  });

  test("a sign-out that reports an error keeps the person here, identity intact", async () => {
    const { calls, run } = deps(async () => ({ error: new Error("offline") }));
    expect(await run()).toBe(false);
    expect(calls).toEqual(["signOut"]);
  });

  test("a sign-out that throws is a failure too, not a navigation", async () => {
    const { calls, run } = deps(async () => {
      throw new Error("network");
    });
    expect(await run()).toBe(false);
    expect(calls).toEqual(["signOut"]);
  });
});
