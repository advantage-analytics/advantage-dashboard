/**
 * The undo step a fix of the console's own joins. The console puts right what
 * follows from an edit (servers, sets, game ends) in writes of its own; filed
 * under the edit's step, one Undo takes back the edit and its fixes together,
 * and one Redo brings both back. `undo_label_op` rewinds a step's rows newest
 * first however many requests wrote them.
 *
 * Read only: the write that follows makes its own access check. The session is
 * the browser's word, so it counts only when it is the one the write's rows
 * belong to, read as that check reads it.
 */

import { isUuid } from "@/lib/admin/validation";
import { createAdminClient, type AdminClient } from "@/lib/supabase/admin";
import type { LabelOp } from "@/lib/supabase/op-context";
import { resolveLabelSessionId, type LabelActorTarget } from "./label-actor";

/** The session's newest step; null with none, or when it cannot be read. */
export async function newestLabelOp(
  sessionId: unknown,
  target: LabelActorTarget,
  createClient: () => AdminClient = createAdminClient,
): Promise<LabelOp | null> {
  if (typeof sessionId !== "string" || !isUuid(sessionId)) return null;
  try {
    const db = createClient();
    const written = await resolveLabelSessionId(db, target);
    if (written?.toLowerCase() !== sessionId.toLowerCase()) return null;
    const { data, error } = await db
      .from("label_row_history")
      .select("op_id, action")
      .eq("session_id", sessionId)
      .order("id", { ascending: false })
      .limit(1)
      .maybeSingle<{ op_id: string; action: string }>();
    // The fix is still worth making: it is then a step of its own.
    if (error || !data) return null;
    return { id: data.op_id, action: data.action };
  } catch {
    return null;
  }
}
