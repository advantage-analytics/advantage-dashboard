/**
 * The admin's three answers on Automatic To do (`auto-todo.ts`): turn it on
 * or off, leave a workspace out, include it again. Admin-only
 * (`requireAdminActor`, refused with `ADMIN_REQUIRED`). Never throw.
 *
 * Turning it on adds nothing already analysed: only matches whose results
 * land from then on. The older ones stay in Not in To do for the admin.
 */

import type { AdminClient } from "@/lib/supabase/admin";
import {
  ADMIN_REQUIRED,
  defaultLabelWriteDependencies,
  requireAdminActor,
  type LabelWriteDependencies,
} from "./edit-session";
import { NO_SESSION } from "./label-actor";
import { parseWorkspaceKey } from "./auto-todo";

const LOG = "[labels:auto-todo]";

export type AutoTodoWriteResult = { ok: true } | { error: string };

export const AUTO_TODO_BAD_WORKSPACE = "That workspace can't be found.";

async function asAdmin(
  deps: LabelWriteDependencies,
  write: (db: AdminClient, actorId: string) => Promise<AutoTodoWriteResult>,
): Promise<AutoTodoWriteResult> {
  const actor = await requireAdminActor(deps, NO_SESSION);
  if (!actor) return { error: ADMIN_REQUIRED };
  try {
    return await write(deps.createAdminClient(), actor.id);
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    console.error(`${LOG} write threw`, { message });
    return { error: `Could not save Automatic To do: ${message}` };
  }
}

export function setAutoTodoEnabled(
  enabled: unknown,
  deps: LabelWriteDependencies = defaultLabelWriteDependencies,
): Promise<AutoTodoWriteResult> {
  return asAdmin(deps, async (db, actorId) => {
    if (typeof enabled !== "boolean") return { error: "Invalid setting." };
    const { error } = await db.from("label_auto_todo").upsert(
      {
        id: true,
        enabled,
        updated_by: actorId,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "id" },
    );
    if (error)
      return { error: `Could not save Automatic To do: ${error.message}` };
    return { ok: true };
  });
}

export function excludeAutoTodoWorkspace(
  key: unknown,
  deps: LabelWriteDependencies = defaultLabelWriteDependencies,
): Promise<AutoTodoWriteResult> {
  return asAdmin(deps, async (db, actorId) => {
    const parsed = parseWorkspaceKey(key);
    if (!parsed) return { error: AUTO_TODO_BAD_WORKSPACE };
    const { error } = await db.from("label_auto_todo_exclusions").insert({
      [parsed.column]: parsed.id,
      added_by: actorId,
    });
    // Already left out (the unique index) is the answer the admin wanted.
    if (error && error.code !== "23505") {
      return { error: `Could not leave that workspace out: ${error.message}` };
    }
    return { ok: true };
  });
}

export function includeAutoTodoWorkspace(
  key: unknown,
  deps: LabelWriteDependencies = defaultLabelWriteDependencies,
): Promise<AutoTodoWriteResult> {
  return asAdmin(deps, async (db) => {
    const parsed = parseWorkspaceKey(key);
    if (!parsed) return { error: AUTO_TODO_BAD_WORKSPACE };
    const { error } = await db
      .from("label_auto_todo_exclusions")
      .delete()
      .eq(parsed.column, parsed.id);
    if (error) {
      return { error: `Could not include that workspace: ${error.message}` };
    }
    return { ok: true };
  });
}
