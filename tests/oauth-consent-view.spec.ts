import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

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
