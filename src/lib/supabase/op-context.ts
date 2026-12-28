import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

/**
 * One labeller action, as the database sees it.
 *
 * The labelling console's Undo is a journal kept by row triggers
 * (`label_row_history`, migration `label_row_history_undo`). A trigger cannot
 * tell which of several PostgREST requests belong to one click, so the server
 * action says so: every request made inside `withLabelOp` carries the same
 * `x-label-op` id and the action's name, and the triggers file each row's
 * before-image under that id. A write made outside one — seeding, a script —
 * carries no header and is never journaled, so Undo cannot take it back.
 *
 * `createAdminClient()` reads the headers when it builds a client, which is
 * why the scope must be open before the action's service builds its own.
 */
const store = new AsyncLocalStorage<Record<string, string>>();

/** An undo step already on the journal, for later writes to be filed under. */
export interface LabelOp {
  id: string;
  action: string;
}

/**
 * A header takes plain characters only: `fetch` throws on a curly apostrophe
 * or a dash, before the write is sent, and the action never saves.
 */
const headerSafe = (action: string) =>
  action.replace(/[‘’]/g, "'").replace(/[^\x20-\x7e]/g, "");

/**
 * Run one console action with its writes grouped as one undo step: its own,
 * or `joined`, the step a fix of the console's own followed from
 * (labels/joined-op.ts), so one Undo takes both back.
 */
export function withLabelOp<T>(
  action: string,
  run: () => Promise<T>,
  joined: LabelOp | null = null,
): Promise<T> {
  return store.run(
    {
      "x-label-op": joined?.id ?? randomUUID(),
      "x-label-action": headerSafe(joined?.action ?? action),
    },
    run,
  );
}

/** The headers of the action in flight, or none. */
export function opHeaders(): Record<string, string> | undefined {
  return store.getStore();
}
