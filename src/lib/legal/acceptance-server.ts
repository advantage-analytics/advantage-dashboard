import type { SupabaseClient } from "@supabase/supabase-js";
import {
  LEGAL_VERSIONS,
  missingLegalDocuments,
  requiredLegalDocuments,
  type LegalDocument,
} from "./versions";

/**
 * Which legal documents the signed-in account has not agreed to at their
 * current version.
 *
 * Read through the SESSION client: `legal_acceptances` lets an account read
 * its own rows and nothing else (`20261026061004_legal_acceptances.sql`).
 *
 * A failed read answers "nothing missing", the opposite of the pilot terms'
 * fail-closed read, and on purpose. That check guards one action (creating a
 * team); this one guards the whole dashboard, and a lookup that errors —
 * including the window between a deploy and its migration — must not lock
 * every account out of its matches. The miss is logged, and the screen asks
 * on the next visit that reads cleanly.
 */
export async function readMissingLegalDocuments(
  supabase: SupabaseClient,
  userId: string,
  role: string | null,
): Promise<LegalDocument[]> {
  return missingFromAcceptances(
    await readCurrentAcceptances(supabase, userId),
    role,
  );
}

/** One account's acceptances at a current version, or null on a failed read. */
export type CurrentAcceptances = { document: string; version: string }[] | null;

/**
 * The read half of `readMissingLegalDocuments`, for a caller that knows the
 * account before it knows the role (the dashboard layout, which starts this
 * beside the workspace lookup rather than after it). It asks for every
 * document's current version, since which ones the account needs depends on
 * the role; `missingFromAcceptances` narrows it.
 */
export async function readCurrentAcceptances(
  supabase: SupabaseClient,
  userId: string,
): Promise<CurrentAcceptances> {
  const { data, error } = await supabase
    .from("legal_acceptances")
    .select("document, version")
    .eq("user_id", userId)
    .in("version", [...new Set(Object.values(LEGAL_VERSIONS))]);

  if (error) {
    console.error("[legal] could not read acceptances", {
      message: error.message,
    });
    return null;
  }
  return data ?? [];
}

/** What `role` still has to agree to. A failed read answers "nothing". */
export function missingFromAcceptances(
  acceptances: CurrentAcceptances,
  role: string | null,
): LegalDocument[] {
  if (!acceptances) return [];
  return missingLegalDocuments(requiredLegalDocuments(role), acceptances);
}

/**
 * Record a current-version acceptance of each of `documents` for the
 * signed-in account. The insert policy takes the current version and the one
 * before it (`legal_version_accepted()`), so the migration goes live first and
 * the literal written here must be one of the two.
 */
export async function insertLegalAcceptances(
  supabase: SupabaseClient,
  userId: string,
  documents: readonly LegalDocument[],
): Promise<{ ok: boolean }> {
  if (documents.length === 0) return { ok: true };
  const { error } = await supabase.from("legal_acceptances").insert(
    documents.map((document) => ({
      user_id: userId,
      document,
      version: LEGAL_VERSIONS[document],
    })),
  );
  if (error) {
    console.error("[legal] could not record acceptance", {
      message: error.message,
    });
    return { ok: false };
  }
  return { ok: true };
}
