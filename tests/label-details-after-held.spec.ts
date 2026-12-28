import { expect, test } from "@playwright/test";
import { detailsAfterHeld } from "@/components/admin/labels/label-session-console";
import { HELD_UNSENT } from "@/lib/services/labels/held-writes";

/**
 * Match details over the label console: every save waits for the console's
 * kept edits. A switch made first would have them land the old way round.
 */

function setup(flushes: boolean) {
  const order: string[] = [];
  const op = (name: string) => async () => {
    order.push(name);
    return { ok: true };
  };
  let saved = 0;
  const operations = detailsAfterHeld(
    {
      saveFields: op("fields"),
      saveEdits: op("edits"),
      switchPlayers: op("switch"),
      saveMatch: op("match"),
    },
    async () => {
      order.push("flush");
      return flushes;
    },
    () => {
      saved += 1;
    },
  );
  return { order, operations, saved: () => saved };
}

test.describe("match details wait for kept edits", () => {
  test("each save sends the kept edits first", async () => {
    const { order, operations, saved } = setup(true);
    await operations.switchPlayers("s", true);
    await operations.saveEdits("s", {});
    await operations.saveMatch?.("s", {});
    await operations.saveFields("s", {});
    expect(order).toEqual([
      "flush",
      "switch",
      "flush",
      "edits",
      "flush",
      "match",
      "flush",
      "fields",
    ]);
    expect(saved()).toBe(1);
  });

  test("nothing is saved when the kept edits cannot be sent", async () => {
    const { order, operations, saved } = setup(false);
    expect(await operations.switchPlayers("s", true)).toEqual({
      error: HELD_UNSENT,
    });
    expect(await operations.saveFields("s", {})).toEqual({
      error: HELD_UNSENT,
    });
    expect(order).toEqual(["flush", "flush"]);
    expect(saved()).toBe(0);
  });

  test("without held saves each goes straight through", async () => {
    const order: string[] = [];
    const operations = detailsAfterHeld(
      {
        saveFields: async () => ({}),
        saveEdits: async () => ({}),
        switchPlayers: async () => {
          order.push("switch");
          return {};
        },
      },
      undefined,
      () => {},
    );
    await operations.switchPlayers("s", true);
    expect(order).toEqual(["switch"]);
    expect(operations.saveMatch).toBeUndefined();
  });
});
