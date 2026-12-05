import { randomInt } from "node:crypto";

import type { SupabaseClient } from "@supabase/supabase-js";

import type { AffiliateRow } from "./types";

/**
 * A player's own invite code (board 3): the `affiliates` row of type
 * `player` behind their link, made the first time Settings › Plan asks for
 * it. Users can't write `affiliates`, so this is a service-role write, keyed
 * by the signed-in user's id and nothing they send. `user_id` is unique: a
 * second load (or two at once) gets the same row.
 */

const UNIQUE_VIOLATION = "23505";
const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const ATTEMPTS = 5;

/** "JORDAN-K4R2": their first name, then four characters that can't be misread. */
export function inviteCode(
  firstName: string | null,
  random: (max: number) => number = randomInt,
): string {
  const stem =
    (firstName ?? "")
      .normalize("NFKD")
      .replace(/[^A-Za-z0-9]/g, "")
      .toUpperCase()
      .slice(0, 20) || "PLAYER";
  const tail = Array.from(
    { length: 4 },
    () => ALPHABET[random(ALPHABET.length)],
  ).join("");
  return `${stem}-${tail}`;
}

export type InviteAffiliate = Pick<
  AffiliateRow,
  "id" | "code" | "type" | "active"
>;

async function readOwn(
  admin: SupabaseClient,
  userId: string,
): Promise<InviteAffiliate | null> {
  const { data, error } = await admin
    .from("affiliates")
    .select("id, code, type, active")
    .eq("user_id", userId)
    .maybeSingle<InviteAffiliate>();
  if (error) throw new Error(`invite read: ${error.message}`);
  return data;
}

/**
 * The user's `affiliates` row, made as a player invite when there is none.
 * A coach's or creator's own row comes back as it is: the caller decides.
 */
export async function ensureInviteAffiliate(params: {
  admin: SupabaseClient;
  userId: string;
  name: string;
  firstName: string | null;
  random?: (max: number) => number;
  /**
   * The row as read elsewhere in this request (null: there is none); omit
   * to read it here.
   */
  existing?: InviteAffiliate | null;
}): Promise<InviteAffiliate> {
  const { admin, userId } = params;
  const existing =
    params.existing !== undefined
      ? params.existing
      : await readOwn(admin, userId);
  if (existing) return existing;

  for (let attempt = 0; attempt < ATTEMPTS; attempt++) {
    const { data, error } = await admin
      .from("affiliates")
      .insert({
        user_id: userId,
        name: params.name.trim() || "Player",
        code: inviteCode(params.firstName, params.random),
        type: "player",
      })
      .select("id, code, type, active")
      .single<InviteAffiliate>();
    if (!error && data) return data;
    if (error?.code !== UNIQUE_VIOLATION) {
      throw new Error(`invite create: ${error?.message ?? "no row"}`);
    }
    // Either another load made theirs first, or the code is taken.
    const raced = await readOwn(admin, userId);
    if (raced) return raced;
  }
  throw new Error("invite create: no free code");
}
