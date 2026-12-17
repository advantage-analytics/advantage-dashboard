import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import {
  ACTOR_REQUIRED,
  FROZEN,
  PRACTICE_NEVER_PUBLISHED,
  PUBLISHING,
  racedMessage,
  SUBMITTED,
} from "@/lib/services/labels/edit-session";
import type { LabelSession } from "@/lib/services/labels/session";
import { ANOTHER_SESSION_OPEN } from "@/lib/services/labels/session-status-session";
import {
  CONNECTION_DROPPED,
  labelSessionSubmittedProperties,
} from "@/lib/services/labels/session-submitted";
import {
  isBusinessRefusal,
  SUBMIT_PRACTICE_FAILED,
  SUBMIT_PUBLISH_FAILED,
} from "@/lib/services/labels/submit-session";
import { labelSessionFixture } from "./fixtures/label-session";
import { createLoader } from "./fixtures/vm-modules";

/**
 * `label_session_submitted`: one event per labeller's Publish on
 * `/label/[sessionId]`, once the submit answers, with the session id, `ok`
 * and a fixed code — never the sentence the labeller read. An admin's
 * Publish and Reopen on the same console send nothing.
 */

type Props = Record<string, unknown>;

const SESSION = labelSessionFixture().id;

test.describe("labelSessionSubmittedProperties", () => {
  test("a landed submit is ok with no code, published or practice", () => {
    for (const status of ["complete", "submitted"] as const) {
      expect(
        labelSessionSubmittedProperties(SESSION, { ok: true, status }),
      ).toEqual({ session_id: SESSION, ok: true, code: null });
    }
  });

  test("the server's failures are `failed`", () => {
    for (const error of [SUBMIT_PUBLISH_FAILED, SUBMIT_PRACTICE_FAILED]) {
      expect(isBusinessRefusal(error)).toBe(false);
      expect(labelSessionSubmittedProperties(SESSION, { error })).toEqual({
        session_id: SESSION,
        ok: false,
        code: "failed",
      });
    }
  });

  test("the publish gate's refusals are `not_published`", () => {
    const error = "Not published: there are no points to write.";
    expect(isBusinessRefusal(error)).toBe(true);
    expect(labelSessionSubmittedProperties(SESSION, { error }).code).toBe(
      "not_published",
    );
  });

  test("every other refusal the labeller reads is `refused`", () => {
    for (const error of [
      ACTOR_REQUIRED,
      FROZEN,
      SUBMITTED,
      PUBLISHING,
      PRACTICE_NEVER_PUBLISHED,
      ANOTHER_SESSION_OPEN,
      racedMessage("session"),
      racedMessage("row"),
      "Invalid session id.",
      "Session not found.",
    ]) {
      expect(isBusinessRefusal(error), error).toBe(true);
      expect(
        labelSessionSubmittedProperties(SESSION, { error }),
        error,
      ).toEqual({ session_id: SESSION, ok: false, code: "refused" });
    }
  });

  test("a call that never answered is `network`", () => {
    expect(
      labelSessionSubmittedProperties(SESSION, { error: CONNECTION_DROPPED })
        .code,
    ).toBe("network");
  });
});

/** The confirm dialog's props, newest last. */
let dialogs: Props[] = [];

/**
 * The console over the fixture session, its confirm already open on
 * `confirm`, with `track` recorded. Confirms it and waits for the write.
 */
async function confirmOnConsole(options: {
  viewerKind?: "admin" | "labeller";
  confirm: Props;
  answer: () => Promise<unknown>;
  session?: LabelSession;
}) {
  const events: { event: string; properties: unknown }[] = [];
  let writes = 0;
  const answer = () => {
    writes += 1;
    return options.answer();
  };
  dialogs = [];
  const { LabelConsole } = createLoader({
    stubs: {
      "@/components/ui/confirm-dialog": {
        ConfirmDialog: (props: Props) => {
          dialogs.push(props);
          return null;
        },
      },
      "@/lib/analytics": {
        track: (event: string, properties: unknown) =>
          events.push({ event, properties }),
      },
    },
    globals: {
      window: {
        location: { pathname: `/label/${SESSION}`, replace: () => {} },
      },
    },
  }).load("src/components/admin/labels/label-console.tsx") as {
    LabelConsole: React.ComponentType<Props>;
  };
  renderToStaticMarkup(
    React.createElement(LabelConsole, {
      onSaveShot: async () => ({ ok: true, status: "edited" }),
      onSavePoint: async () => ({ ok: true, status: "edited" }),
      session: options.session ?? labelSessionFixture(),
      video: null,
      viewerKind: options.viewerKind,
      initialLayoutMode: "overview",
      operations: {
        submitSession: answer,
        completeSession: answer,
        reopenSession: answer,
      },
      initialConfirm: options.confirm,
    }),
  );
  (dialogs.at(-1)!.onConfirm as () => void)();
  // `settle` and the write each take a turn.
  await new Promise((done) => setTimeout(done, 0));
  expect(writes, "the confirm reached the write").toBe(1);
  return events;
}

const LABELLER_PUBLISH = {
  kind: "complete-session",
  warnings: [],
  unmarked: 0,
  audience: "labeller",
};

test.describe("the console", () => {
  test("a labeller's Publish is recorded once it lands", async () => {
    const events = await confirmOnConsole({
      viewerKind: "labeller",
      confirm: LABELLER_PUBLISH,
      answer: async () => ({ ok: true, status: "complete" }),
    });
    expect(events).toEqual([
      {
        event: "label_session_submitted",
        properties: { session_id: SESSION, ok: true, code: null },
      },
    ]);
  });

  test("a refused Publish is recorded with its code, not its sentence", async () => {
    const events = await confirmOnConsole({
      viewerKind: "labeller",
      confirm: LABELLER_PUBLISH,
      answer: async () => ({ error: SUBMITTED }),
    });
    expect(events).toEqual([
      {
        event: "label_session_submitted",
        properties: { session_id: SESSION, ok: false, code: "refused" },
      },
    ]);
    expect(JSON.stringify(events)).not.toContain(SUBMITTED);
  });

  test("a Publish whose call rejected is recorded as a network failure", async () => {
    const events = await confirmOnConsole({
      viewerKind: "labeller",
      confirm: LABELLER_PUBLISH,
      answer: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    expect(events).toEqual([
      {
        event: "label_session_submitted",
        properties: { session_id: SESSION, ok: false, code: "network" },
      },
    ]);
  });

  test("a practice copy's Submit is recorded too", async () => {
    const events = await confirmOnConsole({
      viewerKind: "labeller",
      confirm: { ...LABELLER_PUBLISH, audience: "practice" },
      session: { ...labelSessionFixture(), kind: "practice" },
      answer: async () => ({ ok: true, status: "submitted" }),
    });
    expect(events).toEqual([
      {
        event: "label_session_submitted",
        properties: { session_id: SESSION, ok: true, code: null },
      },
    ]);
  });

  test("an admin's Publish sends nothing", async () => {
    const events = await confirmOnConsole({
      viewerKind: "admin",
      confirm: { kind: "complete-session", warnings: [], unmarked: 0 },
      answer: async () => ({ ok: true, status: "complete" }),
    });
    expect(events).toEqual([]);
  });
});
