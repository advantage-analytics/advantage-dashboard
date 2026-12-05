/**
 * The `AskModel` the orchestrator is handed, built from the adapter.
 *
 * One observability context per question, so the plan, pattern and answer
 * calls (and any retry) land under one PostHog trace, each named by its
 * stage; a model per stage from the environment, since the planner needs
 * SQL accuracy and the writer only prose; and the caller's abort signal, so
 * a closed tab or a spent deadline stops the provider request too. The
 * route (`/api/ask`) and the arrival path (`arrival.ts`) both build theirs
 * here, so the two cannot drift.
 */

import {
  createLLMObservabilityContext,
  type LLMServed,
  getLLMStream,
  getLLMToolTurn,
  isLLMConfigured,
  resolvedLLMModel,
} from "@/lib/llm/adapter";
import type { AskModel } from "@/lib/services/ask/ask";

/** The model ids the environment asks for per stage; undefined (an empty value too) for the provider's default. */
function requestedStageModels(): {
  plan: string | undefined;
  answer: string | undefined;
} {
  return {
    plan: process.env.ASK_PLAN_MODEL || undefined,
    answer: process.env.ASK_ANSWER_MODEL || undefined,
  };
}

/**
 * The model each stage runs on, for ask_runs and the `ask_run` event: the
 * adapter's own resolution, so a substituted provider default is recorded as
 * what is configured to run. Null in mock mode. A provider failover is not
 * known here: the run record takes the model that answered from
 * `AskModel.servedModel()` once a stage has run, and this is its fallback.
 */
export function askStageModels(): {
  plan: string | null;
  answer: string | null;
} {
  const requested = requestedStageModels();
  return {
    plan: resolvedLLMModel(requested.plan),
    answer: resolvedLLMModel(requested.answer),
  };
}

/**
 * Whether the planner rewrites each question to stand alone
 * (`ASK_STANDALONE_QUESTION_RULE`). On when the plan stage runs on Claude;
 * on Gemini Flash Lite the same rule lost four or five follow-ups of the
 * eval (docs/plans/2026-11-25-ask-follow-up-context.md, step 3).
 * `ASK_STANDALONE_QUESTION` set to `1` or `0` forces it either way, so the
 * eval can measure both on one model.
 */
export function askRewritesStandaloneQuestion(): boolean {
  const forced = process.env.ASK_STANDALONE_QUESTION?.trim().toLowerCase();
  if (forced === "1" || forced === "true" || forced === "on") return true;
  if (forced === "0" || forced === "false" || forced === "off") return false;
  return askStageModels().plan?.startsWith("claude-") ?? false;
}

/**
 * A reply cut off by an abort, as an error. Both SDKs end an aborted stream
 * quietly, so half an answer would read as a whole one and be saved and paid
 * for.
 */
async function* failIfAborted(
  chunks: AsyncIterable<string>,
  signal: AbortSignal,
): AsyncIterable<string> {
  for await (const chunk of chunks) yield chunk;
  if (signal.aborted) throw signal.reason;
}

export function askAdapterModel(input: {
  /** Whose question: the trace's distinct id. */
  userId: string;
  signal?: AbortSignal;
}): AskModel {
  const observability = createLLMObservabilityContext(input.userId);
  const stage = requestedStageModels();
  // Who answered each stage. A failover sticks: one failed-over call in a
  // stage is the thing ask_runs should show, even if a later call in it
  // reached the configured provider again.
  const served: { plan?: LLMServed; answer?: LLMServed } = {};
  const record = (key: "plan" | "answer") => (answered: LLMServed) => {
    if (!served[key]?.failover) served[key] = answered;
  };
  return {
    configured: isLLMConfigured(),
    standaloneQuestion: askRewritesStandaloneQuestion(),
    stream: async (systemPrompt, messages, call) => {
      const chunks = await getLLMStream(systemPrompt, messages, observability, {
        span: call ? `ask.${call.stage}` : "ask",
        model: call?.stage === "answer" ? stage.answer : stage.plan,
        temperature: call?.temperature,
        maxTokens: call?.maxTokens,
        // Claude only: the answer is prose over numbers already computed,
        // every other stage writes or checks SQL.
        effort: call?.stage === "answer" ? "low" : "medium",
        jsonSchema: call?.jsonSchema,
        staticPrefixLength: call?.staticPrefixLength,
        onFailover: call?.onFailover,
        signal: input.signal,
        onServed: record(call?.stage === "answer" ? "answer" : "plan"),
      });
      return input.signal ? failIfAborted(chunks, input.signal) : chunks;
    },
    // Agent mode's turns (`agent.ts`) run on the plan stage's model: they
    // write the plan. The loop's deadline aborts a turn beside the request.
    toolTurn: (systemPrompt, messages, tools, call) =>
      getLLMToolTurn(systemPrompt, messages, tools, observability, {
        span: "ask.agent",
        model: stage.plan,
        temperature: 0,
        toolChoice: call.toolChoice,
        staticPrefixLength: call.staticPrefixLength,
        signal:
          input.signal && call.signal
            ? AbortSignal.any([input.signal, call.signal])
            : (call.signal ?? input.signal),
        onServed: record("plan"),
      }),
    servedModel: (key) => served[key]?.model,
  };
}
