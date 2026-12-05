import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

import { expect, test } from "@playwright/test";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";

import type { AskQuotaView } from "@/components/dashboard/ask/ask-composer";
import {
  askThreadReducer,
  emptyAskThread,
  parseAskEvent,
  readAskRefusal,
  streamAsk,
  type AskQuestion,
  type AskThreadAction,
  type AskThreadState,
} from "@/components/dashboard/ask/use-ask-stream";
import {
  ASK_QUESTIONS_PER_MONTH,
  ASK_TEAM_QUESTIONS_PER_MONTH,
} from "@/lib/billing/plans";
import { SUPPORT_EMAIL } from "@/lib/constants";
import {
  askLimitSentence,
  askProgramArgs,
  readAskAllowance,
  readAskLimitMessage,
  type AskAllowance,
} from "@/lib/services/ask/allowance";
import { PERSONAL_ASK_SCOPE } from "@/lib/services/ask/scope";
import { createLoader } from "./fixtures/vm-modules";

/**
 * Ask's monthly limit follows the plan
 * (`docs/plans/2026-11-29-ask-plan-limits.md`). Offline.
 *
 * The figures live twice on purpose — the database must not take them from a
 * caller — so the first group holds the migration to `plans.ts`. The rest is
 * what the app does with the database's answer: the shape it reads, the
 * sentences for running out, the rail, the notice, the composer and the
 * thread's state. Player and Player Pro are sold as Unlimited, so one rule
 * runs through all of it: no fair-use figure is ever printed.
 *
 * Who pays and who is refused is the database's, in
 * `tests/database/ask-plan-limits.test.mjs`. The route's and the connector's
 * wording are in `ask-route.spec.ts` and `mcp-route.spec.ts`, the cached
 * replay in `ask-cache.spec.ts`.
 */

/** Player's and Player Pro's fair use: what must never reach a reader. */
const FAIR_USE_FIGURE = new RegExp(
  `${ASK_QUESTIONS_PER_MONTH.player}|${ASK_QUESTIONS_PER_MONTH["player-pro"]}`,
);

// ── The figures ─────────────────────────────────────────────────────────────

const MIGRATIONS = "supabase/migrations";

/** The body of the newest `ask_question_allowance()`; migrations sort by name. */
function allowanceSql(): string {
  const defines =
    /create (?:or replace )?function (?:public\.)?ask_question_allowance\s*\([\s\S]*?as (\$\w*\$)([\s\S]*?)\1/gi;
  const bodies = readdirSync(MIGRATIONS)
    .filter((file) => file.endsWith(".sql"))
    .sort()
    .flatMap((file) =>
      [...readFileSync(join(MIGRATIONS, file), "utf8").matchAll(defines)].map(
        (match) => match[2],
      ),
    );
  const last = bodies.at(-1);
  if (!last) throw new Error("no migration defines ask_question_allowance()");
  // Comments could hold a figure of their own.
  return last.replace(/--.*$/gm, "");
}

/** `case <subject> when 'a' then 1 … end` as `{ a: 1, else: n }`. */
function caseFigures(sql: string, subject: string): Record<string, number> {
  const body = new RegExp(
    `case\\s+${subject.replace(".", "\\.")}\\s([\\s\\S]*?)\\send`,
    "i",
  ).exec(sql)?.[1];
  if (!body) throw new Error(`no case over ${subject}`);
  const figures = Object.fromEntries(
    [...body.matchAll(/when\s+'([\w-]+)'\s+then\s+(\d+)/gi)].map((match) => [
      match[1],
      Number(match[2]),
    ]),
  );
  const rest = /else\s+(\d+)/i.exec(body)?.[1];
  return rest === undefined ? figures : { ...figures, else: Number(rest) };
}

test.describe("the database's figures are plans.ts's", () => {
  test("personal plans, with Free as everything else", () => {
    const { free, ...paid } = ASK_QUESTIONS_PER_MONTH;
    expect(caseFigures(allowanceSql(), "v_plan")).toEqual({
      ...paid,
      else: free,
    });
  });

  test("team pools, and no pool for a plan not named", () => {
    expect(caseFigures(allowanceSql(), "pl.plan_id")).toEqual(
      ASK_TEAM_QUESTIONS_PER_MONTH,
    );
  });

  test("every paid personal plan, and no other, hides its figure", () => {
    const hidden = /v_plan not in \(([^)]*)\)/i.exec(allowanceSql())?.[1] ?? "";
    expect(
      [...hidden.matchAll(/'([\w-]+)'/g)].map((match) => match[1]),
    ).toEqual(
      Object.keys(ASK_QUESTIONS_PER_MONTH).filter((plan) => plan !== "free"),
    );
  });
});

// ── Reading the database's answer ───────────────────────────────────────────

test.describe("readAskAllowance", () => {
  test("Free: a count, the asker's own", () => {
    expect(
      readAskAllowance({
        used: 8,
        cap: 20,
        resets_on: "2026-12-01",
        scope: "personal",
        limit_reached: false,
      }),
    ).toEqual({ used: 8, cap: 20, payer: "personal", limitReached: false });
  });

  test("fair use: no cap, and `limit_reached` alone says it is spent", () => {
    for (const reached of [false, true]) {
      expect(
        readAskAllowance({
          used: 40,
          cap: null,
          scope: "personal",
          limit_reached: reached,
        }),
      ).toEqual({
        used: 40,
        cap: null,
        payer: "personal",
        limitReached: reached,
      });
    }
  });

  test("a team's pool", () => {
    expect(
      readAskAllowance({
        used: 1000,
        cap: 1000,
        scope: "team",
        limit_reached: true,
      }),
    ).toEqual({ used: 1000, cap: 1000, payer: "team", limitReached: true });
  });

  test("a database without the migration: the asker's own, spent at its cap", () => {
    expect(readAskAllowance({ used: 19, cap: 20 })).toEqual({
      used: 19,
      cap: 20,
      payer: "personal",
      limitReached: false,
    });
    expect(readAskAllowance({ used: 20, cap: 20 })?.limitReached).toBe(true);
    // An admin, whose cap was null there too.
    expect(readAskAllowance({ used: 77, cap: null })?.limitReached).toBe(false);
  });

  test("anything else is not an answer", () => {
    for (const value of [
      null,
      undefined,
      "20",
      7,
      [],
      {},
      { used: 3 },
      { cap: 20 },
      { used: "3", cap: 20 },
      { used: 3, cap: "20" },
    ]) {
      expect(readAskAllowance(value), JSON.stringify(value)).toBeNull();
    }
    // A scope it does not know is not a team.
    expect(readAskAllowance({ used: 0, cap: 20, scope: "club" })?.payer).toBe(
      "personal",
    );
  });
});

test.describe("readAskLimitMessage", () => {
  test("each of the function's three refusals", () => {
    expect(
      readAskLimitMessage(
        "ask_limit_reached: 20 questions this month, resets on 2026-12-01",
      ),
    ).toEqual({ payer: "personal", cap: 20, resetsOn: "2026-12-01" });
    expect(
      readAskLimitMessage("ask_limit_reached: fair use, resets on 2026-12-01"),
    ).toEqual({ payer: "personal", cap: null, resetsOn: "2026-12-01" });
    expect(
      readAskLimitMessage(
        "ask_limit_reached: team, 2000 questions this month, resets on 2027-01-01",
      ),
    ).toEqual({ payer: "team", cap: 2000, resetsOn: "2027-01-01" });
  });

  test("the migration raises exactly the messages this reads", () => {
    const newest = readdirSync(MIGRATIONS)
      .filter((file) => file.endsWith(".sql"))
      .sort()
      .map((file) => readFileSync(join(MIGRATIONS, file), "utf8"))
      .filter((sql) =>
        /create (?:or replace )?function (?:public\.)?ask_reserve_question/i.test(
          sql,
        ),
      )
      .at(-1);
    const raised = [
      ...(newest ?? "").matchAll(/raise exception '(ask_limit_reached[^']*)'/g),
    ].map((match) => match[1]);
    expect(raised).toHaveLength(3);
    for (const template of raised) {
      // Postgres fills each `%` in turn: a count where there is one, the day.
      const message = template
        .replace("% questions", "500 questions")
        .replace("%", "2026-12-01");
      expect(readAskLimitMessage(message), template).toMatchObject({
        payer: template.includes("team") ? "team" : "personal",
        cap: template.includes("fair use") ? null : 500,
        resetsOn: "2026-12-01",
      });
    }
  });

  test("anything else carries no detail", () => {
    for (const message of [
      "",
      "ask_limit_reached",
      "ask_limit_reached: some other words, resets on 2026-12-01",
      "ask_limit_reached: 20 questions this month, resets on soon",
      "not authenticated",
      "x ask_limit_reached: fair use, resets on 2026-12-01",
    ]) {
      expect(readAskLimitMessage(message), message).toBeNull();
    }
  });
});

test.describe("askLimitSentence", () => {
  test("one sentence for each payer", () => {
    expect(askLimitSentence({ payer: "personal", cap: 20 })).toBe(
      "You have used all 20 questions for this month.",
    );
    expect(askLimitSentence({ payer: "personal", cap: null })).toBe(
      "You've reached this month's fair-use limit. Contact us if you need more.",
    );
    expect(askLimitSentence({ payer: "team", cap: 1000 })).toBe(
      "Your team has used all 1,000 questions for this month. Contact us if you need more.",
    );
    expect(askLimitSentence(null)).toBe(
      "You have used all of this month's questions.",
    );
  });

  test("fair use names no figure, from the database's own message on", () => {
    const limit = readAskLimitMessage(
      "ask_limit_reached: fair use, resets on 2026-12-01",
    );
    expect(limit).not.toBeNull();
    const sentence = askLimitSentence(limit);
    expect(sentence).not.toMatch(FAIR_USE_FIGURE);
    expect(sentence).not.toMatch(/\d/);
  });
});

test("only a team question names a program", () => {
  expect(askProgramArgs(PERSONAL_ASK_SCOPE)).toBeUndefined();
  expect(
    askProgramArgs({
      kind: "team",
      programId: "program-1",
      programName: "Westbrook College",
    }),
  ).toEqual({ p_program_id: "program-1" });
});

// ── The page's read ─────────────────────────────────────────────────────────

test.describe("getAskQuota", () => {
  function load(answer: { data: unknown; error: unknown }) {
    const calls: unknown[][] = [];
    const { getAskQuota } = createLoader({
      stubs: {
        react: { cache: (fn: unknown) => fn },
        "@/lib/supabase/server": {
          createClient: async () => ({
            rpc: async (...args: unknown[]) => {
              calls.push(args);
              return answer;
            },
          }),
        },
        "@/lib/data/match-detail-server": {},
        "@/lib/data/match-video-server": {},
        "@/lib/data/player-identity-server": {},
        "@/lib/data/personal-matches-server": {},
        "@/lib/workspace/active-workspace-server": {},
      },
    }).load("src/lib/data/ask-server.ts") as {
      getAskQuota: (programId?: string) => Promise<unknown>;
    };
    return { getAskQuota, calls };
  }

  const TEAM_ROW = {
    used: 412,
    cap: 1000,
    resets_on: "2026-12-01",
    scope: "team",
    limit_reached: false,
  };

  test("the personal page names no program, the team page its own", async () => {
    const { getAskQuota, calls } = load({ data: TEAM_ROW, error: null });
    await getAskQuota();
    expect(await getAskQuota("program-1")).toEqual({
      used: 412,
      cap: 1000,
      payer: "team",
      limitReached: false,
      resetsOn: "2026-12-01",
    });
    expect(calls).toEqual([
      ["ask_quota", undefined],
      ["ask_quota", { p_program_id: "program-1" }],
    ]);
  });

  test("an answer it cannot read is null, never a made-up count", async () => {
    const logged = console.error;
    console.error = () => {};
    try {
      for (const answer of [
        { data: null, error: { code: "42883", message: "no function" } },
        { data: { ...TEAM_ROW, used: "412" }, error: null },
        { data: { ...TEAM_ROW, resets_on: undefined }, error: null },
      ]) {
        expect(await load(answer).getAskQuota()).toBeNull();
      }
    } finally {
      console.error = logged;
    }
  });
});

// ── What is drawn ───────────────────────────────────────────────────────────

function LinkStub({
  href,
  children,
}: {
  href: string;
  children?: React.ReactNode;
}) {
  return React.createElement("a", { href }, children);
}

const passThrough = (props: { children?: React.ReactNode }) =>
  React.createElement(React.Fragment, null, props.children);

const loader = createLoader({
  stubs: {
    "next/link": { __esModule: true, default: LinkStub },
    "@/components/dashboard/shared/chrome-tooltip": {
      ChromeTooltip: passThrough,
    },
    "@/components/ui/tooltip": { TooltipProvider: passThrough },
    "@/components/dashboard/ask/ask-analytics": { trackAskFlight: () => {} },
    "@/components/dashboard/ask/ask-feedback": { ASK_FEEDBACK_KEPT: "" },
  },
  globals: { URL, Intl },
});

const { AskRail } = loader.load(
  "src/components/dashboard/ask/ask-rail.tsx",
) as {
  AskRail: React.ComponentType<Record<string, unknown>>;
};
const { AskComposer } = loader.load(
  "src/components/dashboard/ask/ask-composer.tsx",
) as { AskComposer: React.ComponentType<Record<string, unknown>> };
const { AskLimitNotice, showsAskLimitNotice } = loader.load(
  "src/components/dashboard/ask/ask-limit-notice.tsx",
) as {
  AskLimitNotice: React.ComponentType<{ quota: AskQuotaView }>;
  showsAskLimitNotice: (quota: AskQuotaView | null) => boolean;
};

const view = (
  allowance: Partial<AskAllowance>,
  resetsOn: string | null = "2026-12-01",
): AskQuotaView => ({
  used: 0,
  cap: 20,
  payer: "personal",
  limitReached: false,
  resetsOn,
  ...allowance,
});

const FREE = view({ used: 8 });
const FREE_SPENT = view({ used: 20, limitReached: true });
const PAID = view({ used: 37, cap: null });
const FAIR_USE = view({ used: 300, cap: null, limitReached: true });
const ADMIN = view({ used: 77, cap: null });
const POOL = view({ used: 412, cap: 1000, payer: "team" });
const POOL_SPENT = view({
  used: 1000,
  cap: 1000,
  payer: "team",
  limitReached: true,
});

/** The rail's foot alone: the rest of the rail is `ask-rail.spec.ts`'s. */
function railLimit(quota: AskQuotaView | null): string {
  const html = renderToStaticMarkup(
    React.createElement(AskRail, {
      quota,
      conversations: [],
      activeConversationId: null,
      onNewQuestion: () => {},
      onDeleteConversation: async () => true,
      onRenameConversation: async () => true,
      onPinConversation: async () => true,
    }),
  );
  const at = html.indexOf('<div data-ask-rail="limit"');
  return at === -1 ? "" : html.slice(at);
}

const textOf = (html: string) =>
  html
    .replace(/<[^>]+>/g, "|")
    .replace(/\|+/g, "|")
    .replace(/&#x27;/g, "'");

test.describe("the rail's limit", () => {
  test("Free keeps its twenty segments and its words", () => {
    const html = railLimit(FREE);
    expect(html.match(/data-ask-unit="used"/g)).toHaveLength(8);
    expect(html.match(/data-ask-unit="left"/g)).toHaveLength(12);
    expect(html).toContain('aria-label="8 of 20 questions used"');
    expect(textOf(html)).toContain("12 questions left");
    expect(textOf(html)).toContain("8 / 20");
    expect(textOf(html)).toContain("|Resets on the 1st|");
    expect(html).not.toContain("data-ask-bar");
    expect(html).not.toContain("Shared by the team");
  });

  test("a paid plan, and an admin, read Unlimited with no meter", () => {
    for (const quota of [PAID, ADMIN]) {
      const html = railLimit(quota);
      expect(textOf(html)).toContain("Unlimited questions");
      expect(textOf(html)).toContain(`${quota.used} asked this month`);
      expect(html).not.toContain('role="img"');
      expect(html).not.toContain("data-ask-count");
      expect(html).not.toContain("Resets");
    }
  });

  test("a paid plan at its fair use says so, and never Unlimited beside it", () => {
    const html = railLimit(FAIR_USE);
    expect(textOf(html)).toContain("Fair-use limit reached");
    expect(textOf(html)).toContain("Resets on the 1st");
    expect(html).not.toContain("Unlimited");
    expect(html).not.toContain("asked this month");
    expect(html).not.toContain('role="img"');
    expect(html).not.toMatch(FAIR_USE_FIGURE);
  });

  test("a team's pool is one bar with its count, and whose it is", () => {
    const html = railLimit(POOL);
    expect(textOf(html)).toContain("588 questions left");
    expect(textOf(html)).toContain("412 / 1,000");
    expect(html).toContain(
      'aria-label="412 of 1,000 questions used by the team"',
    );
    expect(html).toContain("data-ask-bar");
    expect(Number(/width:([\d.]+)%/.exec(html)?.[1])).toBeCloseTo(41.2);
    expect(html).not.toContain("data-ask-unit");
    expect(textOf(html)).toContain("Shared by the team · Resets on the 1st");
  });

  test("a spent pool is a full bar, and one past its cap is no fuller", () => {
    for (const used of [1000, 1007]) {
      const html = railLimit({ ...POOL_SPENT, used });
      expect(textOf(html)).toContain("0 questions left");
      expect(textOf(html)).toContain("1,000 / 1,000");
      expect(html).toContain("width:100%");
      expect(textOf(html)).toContain("Shared by the team");
    }
  });

  test("the largest pool draws one bar, not a segment a question", () => {
    const html = railLimit({
      ...POOL,
      cap: ASK_TEAM_QUESTIONS_PER_MONTH.elite,
    });
    expect(textOf(html)).toContain("412 / 2,000");
    expect(html).not.toContain("data-ask-unit");
  });

  test("a count that could not be read draws nothing", () => {
    expect(railLimit(null)).toBe("");
  });
});

test.describe("the notice over the composer", () => {
  const notice = (quota: AskQuotaView) =>
    renderToStaticMarkup(React.createElement(AskLimitNotice, { quota }));
  const contact = `mailto:${SUPPORT_EMAIL}?subject=More%20Ask%20questions`;

  test("a team's spent pool: its count, the day, and Contact us", () => {
    expect(showsAskLimitNotice(POOL_SPENT)).toBe(true);
    const html = notice(POOL_SPENT);
    expect(textOf(html)).toContain(
      "Your team has used this month’s 1,000 questions",
    );
    expect(textOf(html)).toContain(
      "They come back on Dec 1. Need more this month?",
    );
    expect(html).toContain(`href="${contact}"`);
    expect(textOf(html)).toContain("|Contact us|");
    expect(html).toContain('role="status"');
  });

  test("fair use: no figure, the day, and Contact us", () => {
    expect(showsAskLimitNotice(FAIR_USE)).toBe(true);
    const html = notice(FAIR_USE);
    expect(textOf(html)).toContain(
      "You’ve reached this month’s fair-use limit",
    );
    expect(textOf(html)).toContain("Ask comes back on Dec 1.");
    expect(html).toContain(`href="${contact}"`);
    expect(textOf(html)).toContain("|Contact us|");
    expect(html).not.toMatch(FAIR_USE_FIGURE);
  });

  test("with no reset day it says the 1st", () => {
    expect(textOf(notice({ ...FAIR_USE, resetsOn: null }))).toContain(
      "Ask comes back on the 1st.",
    );
  });

  test("Free, an admin, and any month not spent have none", () => {
    for (const quota of [null, FREE, FREE_SPENT, PAID, ADMIN, POOL]) {
      expect(showsAskLimitNotice(quota), JSON.stringify(quota)).toBe(false);
    }
  });
});

test.describe("the composer", () => {
  function composer(quota: AskQuotaView | null) {
    const html = renderToStaticMarkup(
      React.createElement(AskComposer, {
        value: { text: "How is my second serve?", tags: [] },
        onChange: () => {},
        onSubmit: () => {},
        tagOptions: { matches: [], opponents: [], players: [] },
        quota,
        pending: false,
      }),
    );
    const send = /<button[^>]*aria-label="Send question"[^>]*>/.exec(html);
    expect(send).not.toBeNull();
    return { html, disabled: / disabled=""/.test(send![0]) };
  }

  test("sends while there is a question left, and stops at each limit", () => {
    for (const quota of [null, FREE, PAID, ADMIN, POOL]) {
      expect(composer(quota).disabled, JSON.stringify(quota)).toBe(false);
    }
    for (const quota of [FREE_SPENT, FAIR_USE, POOL_SPENT]) {
      expect(composer(quota).disabled, JSON.stringify(quota)).toBe(true);
    }
  });

  test("`limitReached` decides, never the two numbers", () => {
    expect(composer(view({ used: 20, limitReached: false })).disabled).toBe(
      false,
    );
    expect(composer(view({ used: 0, limitReached: true })).disabled).toBe(true);
  });

  test("a paid plan has no count, at its fair use or before it", () => {
    for (const quota of [PAID, FAIR_USE]) {
      const { html } = composer(quota);
      expect(html).not.toContain("data-ask-count");
      expect(html).not.toMatch(FAIR_USE_FIGURE);
    }
  });

  test("a pool's count reads in thousands, with its reset day once spent", () => {
    expect(textOf(composer(POOL).html)).toContain("412 / 1,000");
    expect(textOf(composer(POOL_SPENT).html).replace(/\|/g, "")).toContain(
      "1,000 / 1,000 · Resets Dec 1",
    );
  });
});

// ── The thread ──────────────────────────────────────────────────────────────

const QUESTION: AskQuestion = { text: "How is my second serve?", tags: [] };

const FAIR_USE_429 = {
  error:
    "You've reached this month's fair-use limit. Contact us if you need more.",
  code: "ask_limit_reached",
  detail: {
    payer: "personal",
    used: null,
    cap: null,
    resets_on: "2026-12-01",
    limit_reached: true,
  },
};

/** Ask `QUESTION` from `from` and have the route refuse it with `body`. */
async function refuse(body: unknown, from: AskThreadState) {
  let state = askThreadReducer(
    { ...from, draft: QUESTION },
    { type: "asked", id: "asked-1", question: QUESTION },
  );
  await streamAsk(
    { conversationId: from.conversationId, question: QUESTION },
    (action: AskThreadAction) => {
      state = askThreadReducer(state, action);
    },
    {
      fetch: (async () =>
        Response.json(body, { status: 429 })) as unknown as typeof fetch,
    },
  );
  return state;
}

test.describe("the thread's state", () => {
  test("a `done` that spent the last question flips the view", () => {
    const asked = askThreadReducer(emptyAskThread(), {
      type: "asked",
      id: "asked-1",
      question: QUESTION,
    });
    const state = askThreadReducer(asked, {
      type: "event",
      event: {
        type: "done",
        conversationId: "conversation-1",
        used: 40,
        cap: null,
        payer: "personal",
        limitReached: true,
      },
    });
    expect(state.usage).toEqual({
      used: 40,
      cap: null,
      payer: "personal",
      limitReached: true,
    });
    const quota = { ...state.usage!, resetsOn: "2026-12-01" };
    expect(showsAskLimitNotice(quota)).toBe(true);
    expect(textOf(railLimit(quota))).toContain("Fair-use limit reached");
    // The answer itself landed.
    expect(state.exchanges[0].answer.status).toBe("done");
    expect(state.refusal).toBeNull();
  });

  test("a `done` line off the wire keeps its payer and its limit", () => {
    const event = {
      type: "done",
      conversationId: "conversation-1",
      used: 1000,
      cap: 1000,
      payer: "team",
      limitReached: true,
    };
    expect(parseAskEvent(JSON.stringify(event))).toEqual(event);
    // A server from before the fields: the asker's own, spent at its cap.
    expect(
      parseAskEvent(
        JSON.stringify({
          type: "done",
          conversationId: "conversation-1",
          used: 20,
          cap: 20,
        }),
      ),
    ).toMatchObject({ payer: "personal", limitReached: true });
    // A count that could not be read leaves the answer saved and the meter as
    // it was.
    expect(
      parseAskEvent(
        JSON.stringify({ type: "done", conversationId: "c", used: 1 }),
      ),
    ).toEqual({ type: "done", conversationId: "c" });
  });

  test("a refused fair-use question flips the view and changes nothing else", async () => {
    const before: AskThreadState = {
      ...emptyAskThread({ conversationId: "conversation-1" }),
      usage: { used: 40, cap: null, payer: "personal", limitReached: false },
    };
    const state = await refuse(FAIR_USE_429, before);

    expect(state.usage).toMatchObject({
      cap: null,
      payer: "personal",
      limitReached: true,
    });
    expect({ ...state, usage: null, refusal: null }).toEqual({
      ...before,
      usage: null,
      // The question went back to the composer.
      draft: QUESTION,
    });
    expect(state.refusal).toEqual({
      message: FAIR_USE_429.error,
      code: "ask_limit_reached",
      status: 429,
    });

    const quota = { ...state.usage!, resetsOn: "2026-12-01" };
    expect(showsAskLimitNotice(quota)).toBe(true);
    const html = railLimit(quota);
    expect(textOf(html)).toContain("Fair-use limit reached");
    expect(html).not.toContain("asked this month");
  });

  test("a refused team question takes the team's count", async () => {
    const state = await refuse(
      {
        error: askLimitSentence({ payer: "team", cap: 500 }),
        code: "ask_limit_reached",
        detail: {
          payer: "team",
          used: 500,
          cap: 500,
          resets_on: "2026-12-01",
          limit_reached: true,
        },
      },
      emptyAskThread(),
    );
    expect(state.usage).toEqual({
      used: 500,
      cap: 500,
      payer: "team",
      limitReached: true,
    });
  });

  test("a refusal that says nothing of the limit leaves the count alone", async () => {
    const usage: AskAllowance = {
      used: 9,
      cap: 20,
      payer: "personal",
      limitReached: false,
    };
    const state = await refuse(
      {
        error: "You have used all of this month's questions.",
        code: "ask_limit_reached",
        detail: "month_spent",
      },
      { ...emptyAskThread(), usage },
    );
    expect(state.usage).toEqual(usage);

    const { usage: read } = await readAskRefusal(
      Response.json(
        { error: "No.", code: "rate_limited", detail: { used: 3, cap: 20 } },
        { status: 429 },
      ),
    );
    expect(read).toBeNull();
  });
});
