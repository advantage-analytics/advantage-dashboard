import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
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
  type LabelSubmitReason,
} from "@/lib/services/labels/session-submitted";
import { scoreMismatchSentence } from "@/lib/services/labels/set-scores";
import {
  isBusinessRefusal,
  LABELLER_REFUSALS,
  SUBMIT_PRACTICE_FAILED,
  SUBMIT_PUBLISH_FAILED,
} from "@/lib/services/labels/submit-session";
import { labelSessionFixture } from "./fixtures/label-session";
import { createLoader } from "./fixtures/vm-modules";

/**
 * `label_session_submitted`: one event per labeller's Publish on
 * `/label/[sessionId]`, once the submit answers, with the session id, `ok`,
 * a fixed code and the finer reason — never the sentence the labeller read.
 * An admin's Publish and Reopen on the same console send nothing.
 */

type Props = Record<string, unknown>;

const SESSION = labelSessionFixture().id;

test.describe("labelSessionSubmittedProperties", () => {
  test("a landed submit is ok with no code, published or practice", () => {
    for (const status of ["complete", "submitted"] as const) {
      expect(
        labelSessionSubmittedProperties(SESSION, { ok: true, status }),
      ).toEqual({ session_id: SESSION, ok: true, code: null, reason: null });
    }
  });

  test("the server's failures are `failed`, each with its reason", () => {
    for (const [error, reason] of [
      [SUBMIT_PUBLISH_FAILED, "publish_failed"],
      [SUBMIT_PRACTICE_FAILED, "practice_failed"],
    ] as const) {
      expect(isBusinessRefusal(error)).toBe(false);
      expect(labelSessionSubmittedProperties(SESSION, { error })).toEqual({
        session_id: SESSION,
        ok: false,
        code: "failed",
        reason,
      });
    }
  });

  /** apply-session.ts's publish-gate refusals, as it writes them. */
  const GATE: [string, LabelSubmitReason][] = [
    [
      `Not published: ${scoreMismatchSentence({
        setNumber: 2,
        labelled: "4–5",
        entered: "4–6",
        firstPointId: null,
        reasons: [{ kind: "unfinished", gameInSet: 5, score: "30–40" }],
      } as Parameters<
        typeof scoreMismatchSentence
      >[0])}. Fix the set, mark the video as ending early, or correct the match record.`,
      "score_mismatch",
    ],
    ["Not published: there are no points to write.", "no_points"],
    [
      "Not published: the match's video job is gone, so the backup would have nowhere to be recorded.",
      "video_job_gone",
    ],
    [
      "Not published: the match holds 1 imported point, and providers are never mixed.",
      "imported_points",
    ],
    [
      "Not published: the match holds 12 imported points, and providers are never mixed.",
      "imported_points",
    ],
    ["Not published: a gate sentence not yet named.", "gate_other"],
  ];

  test("the gate sentences above are the ones apply-session.ts writes", () => {
    // Read from the source, since the gate's sentences are not exported: a
    // reworded one would otherwise read `gate_other` with nothing failing.
    const source = readFileSync(
      "src/lib/services/labels/apply-session.ts",
      "utf8",
    );
    for (const written of [
      '"Not published: there are no points to write."',
      `"Not published: the match's video job is gone, so the backup would have nowhere to be recorded."`,
      "`Not published: ${scoreMismatchSentence(",
      ". Fix the set, mark the video as ending early, or correct the match record.`",
      "`Not published: the match holds ${",
      ", and providers are never mixed.`",
    ]) {
      expect(source, written).toContain(written);
    }
  });

  test("the publish gate's refusals are `not_published`, each with its reason", () => {
    for (const [error, reason] of GATE) {
      expect(isBusinessRefusal(error), error).toBe(true);
      expect(
        labelSessionSubmittedProperties(SESSION, { error }),
        error,
      ).toEqual({
        session_id: SESSION,
        ok: false,
        code: "not_published",
        reason,
      });
    }
  });

  /** Every other refusal the labeller's submit reads as written. */
  const REFUSED: [string, LabelSubmitReason][] = [
    [ACTOR_REQUIRED, "no_access"],
    [FROZEN, "published"],
    [SUBMITTED, "submitted"],
    [PUBLISHING, "publishing"],
    [PRACTICE_NEVER_PUBLISHED, "practice"],
    [ANOTHER_SESSION_OPEN, "another_session_open"],
    [racedMessage("session"), "raced_session"],
    [racedMessage("row"), "raced_row"],
    ["Invalid session id.", "invalid_session"],
    ["Session not found.", "session_not_found"],
  ];

  test("every other refusal the labeller reads is `refused`, each with its own reason", () => {
    for (const [error, reason] of REFUSED) {
      expect(isBusinessRefusal(error), error).toBe(true);
      expect(
        labelSessionSubmittedProperties(SESSION, { error }),
        error,
      ).toEqual({ session_id: SESSION, ok: false, code: "refused", reason });
    }
    // One reason per sentence, so no two refusals read alike.
    const reasons = REFUSED.map(([, reason]) => reason);
    expect(new Set(reasons).size).toBe(reasons.length);
    // And these are all of them: a refusal added to the submit path's list
    // fails here until it is given its own reason.
    expect(REFUSED.map(([error]) => error).sort()).toEqual(
      [...LABELLER_REFUSALS].sort(),
    );
  });

  test("a sentence named nowhere is `refused` with reason `unknown`", () => {
    expect(
      labelSessionSubmittedProperties(SESSION, { error: "Something new." }),
    ).toEqual({
      session_id: SESSION,
      ok: false,
      code: "refused",
      reason: "unknown",
    });
  });

  test("a call that never answered is `network`", () => {
    expect(
      labelSessionSubmittedProperties(SESSION, { error: CONNECTION_DROPPED }),
    ).toEqual({
      session_id: SESSION,
      ok: false,
      code: "network",
      reason: "network",
    });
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
    globals: { window: { location: { replace: () => {} } } },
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
        properties: {
          session_id: SESSION,
          ok: true,
          code: null,
          reason: null,
        },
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
        properties: {
          session_id: SESSION,
          ok: false,
          code: "refused",
          reason: "submitted",
        },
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
        properties: {
          session_id: SESSION,
          ok: false,
          code: "network",
          reason: "network",
        },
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
        properties: {
          session_id: SESSION,
          ok: true,
          code: null,
          reason: null,
        },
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
