import { expect, test } from "@playwright/test";

import { createLoader } from "./fixtures/vm-modules";

/**
 * `useLiveMatchAnalysis` must open its own realtime channel every time.
 *
 * The browser Supabase client is one per page, and realtime-js's
 * `channel(topic)` returns the channel already registered under that topic
 * (`RealtimeClient.channel`), whose `.on()` throws once it has subscribed
 * ("cannot add `postgres_changes` callbacks for realtime:… after
 * `subscribe()`"). On /dashboard/matches the activity tray and the matches
 * list both follow `{ by: "user" }` for the same viewer, and production threw
 * that for every render that mounted the second one (PostHog issue
 * 01a24931-3990-79d3-b8a3-e30bc6ece88c).
 *
 * The fake below keeps realtime-js's two rules — reuse by topic, and no `.on()`
 * after `.subscribe()` — and `removeChannel` never settles, as a round trip
 * still in flight would not have.
 */

interface FakeChannel {
  topic: string;
  subscribed: boolean;
  callbacks: number;
}

function fakeClient() {
  const channels: FakeChannel[] = [];
  const errors: string[] = [];
  const client = {
    auth: {
      getSession: async () => ({
        data: { session: { access_token: "token" } },
      }),
    },
    realtime: { setAuth: async () => {} },
    channel(topic: string) {
      const realtimeTopic = `realtime:${topic}`;
      let chan = channels.find((c) => c.topic === realtimeTopic);
      if (!chan) {
        chan = { topic: realtimeTopic, subscribed: false, callbacks: 0 };
        channels.push(chan);
      }
      const target = chan;
      const api = {
        on() {
          if (target.subscribed) {
            const message = `cannot add \`postgres_changes\` callbacks for ${target.topic} after \`subscribe()\`.`;
            errors.push(message);
            throw new Error(message);
          }
          target.callbacks += 1;
          return api;
        },
        subscribe() {
          target.subscribed = true;
          return api;
        },
      };
      return api;
    },
    // A removal still waiting on the server: the channel stays registered.
    removeChannel: () => new Promise(() => {}),
  };
  return { client, channels, errors };
}

function loadHook(client: unknown) {
  const effects: Array<() => void | (() => void)> = [];
  const loader = createLoader({
    stubs: {
      "@/lib/supabase/client": { createClient: () => client },
      react: {
        useState: (init: () => unknown) => [init(), () => {}],
        useEffect: (effect: () => void | (() => void)) => {
          effects.push(effect);
        },
      },
    },
  });
  // Renamed: called outside a component, with React's hooks stubbed above.
  const { useLiveMatchAnalysis: follow } = loader.load(
    "src/hooks/use-live-match-analysis.ts",
  ) as {
    useLiveMatchAnalysis: (filter: {
      by: "user" | "match";
      userId?: string;
      matchId?: string;
    }) => unknown;
  };
  /** Render once and run the effect, as a mount would. */
  const mount = (filter: Parameters<typeof follow>[0]) => {
    follow(filter);
    const cleanup = effects.pop()!();
    return typeof cleanup === "function" ? cleanup : () => {};
  };
  return mount;
}

// The effect authenticates the socket before it subscribes.
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

test.describe("useLiveMatchAnalysis channel topics", () => {
  test("two followers of the same user each get their own channel", async () => {
    const { client, channels, errors } = fakeClient();
    const mount = loadHook(client);

    // The activity tray and the matches list, on the same page.
    mount({ by: "user", userId: "u1" });
    mount({ by: "user", userId: "u1" });
    await settle();

    expect(errors).toEqual([]);
    expect(channels).toHaveLength(2);
    expect(new Set(channels.map((c) => c.topic)).size).toBe(2);
    for (const channel of channels) {
      expect(channel.topic).toContain("processing-jobs:user:u1");
      expect(channel.callbacks).toBe(1);
      expect(channel.subscribed).toBe(true);
    }
  });

  test("a re-run before the last removal finished opens a fresh channel", async () => {
    const { client, channels, errors } = fakeClient();
    const mount = loadHook(client);

    const cleanup = mount({ by: "match", matchId: "m1" });
    await settle();
    cleanup();
    mount({ by: "match", matchId: "m1" });
    await settle();

    expect(errors).toEqual([]);
    expect(channels).toHaveLength(2);
    expect(channels.every((c) => c.callbacks === 1 && c.subscribed)).toBe(true);
  });

  test("no key opens no channel", async () => {
    const { client, channels } = fakeClient();
    const mount = loadHook(client);

    mount({ by: "user", userId: undefined });
    await settle();

    expect(channels).toEqual([]);
  });
});
