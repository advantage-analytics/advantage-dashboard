/**
 * Where a bonus hour from a player invite shows (T14, board 4): the friend's
 * checkout success line and Usage line, and the inviter's Activity row and
 * Usage line. Server only.
 *
 * The hours are the viewer's own `video_credits` rows with a
 * `referral_grant_key` (`ref:<friend>:invitee|inviter`, invite-hours.ts).
 * Names are first name and last initial, never more: the inviter's friends
 * through `affiliate_referrals` (their own session), and, for the friend, the
 * one person whose invite they used, read with the service-role client by
 * the friend's own id.
 */

import type { SupabaseClient } from "@supabase/supabase-js";

import { inviteGrantKey } from "./invite-hours";
import type { AffiliateReferralRow } from "./types";

export interface ReferralHour {
  side: "invitee" | "inviter";
  /** The friend's account (the key's middle part). */
  friendId: string;
  /** "Maya K." for the inviter's row, "Jordan L." (the inviter) for the friend's. */
  name: string | null;
  createdAt: string;
  expiresAt: string;
  remainingSeconds: number;
}

export interface GrantRow {
  referral_grant_key: string | null;
  created_at: string;
  expires_at: string;
  remaining_seconds: number;
}

const KEY = /^ref:(.+):(invitee|inviter)$/;

/** "Jordan L.": first name and last initial, as `my_referrals()` says it. */
export function firstAndInitial(
  first: string | null | undefined,
  last: string | null | undefined,
): string {
  const given = (first ?? "").trim() || "Player";
  const initial = (last ?? "").trim().charAt(0).toUpperCase();
  return initial ? `${given} ${initial}.` : given;
}

async function readGrantRows(
  client: SupabaseClient,
  userId: string,
): Promise<GrantRow[]> {
  const { data, error } = await client
    .from("video_credits")
    .select("referral_grant_key, created_at, expires_at, remaining_seconds")
    .eq("user_id", userId)
    .like("referral_grant_key", "ref:%")
    .returns<GrantRow[]>();
  if (error) throw new Error(`referral hours read: ${error.message}`);
  return data ?? [];
}

/** The viewer's referral hours, newest first. */
export async function readReferralHours(params: {
  /** The viewer's own session. */
  client: SupabaseClient;
  /** Service role, only for the friend's inviter's name; omit to skip it. */
  admin?: SupabaseClient;
  userId: string;
  /**
   * The viewer's `ref:` rows read elsewhere in this request
   * (`readOwnReferralGrants`, own-rows-server.ts); omit to read them here.
   */
  readGrants?: () => Promise<GrantRow[]>;
}): Promise<ReferralHour[]> {
  const { client, userId } = params;
  const rows = params.readGrants
    ? await params.readGrants()
    : await readGrantRows(client, userId);

  const hours = rows.flatMap((row): ReferralHour[] => {
    const match = KEY.exec(row.referral_grant_key ?? "");
    if (!match) return [];
    return [
      {
        side: match[2] as ReferralHour["side"],
        friendId: match[1],
        name: null,
        createdAt: row.created_at,
        expiresAt: row.expires_at,
        remainingSeconds: row.remaining_seconds,
      },
    ];
  });
  if (hours.length === 0) return [];

  if (hours.some((hour) => hour.side === "inviter")) {
    const { data: friends } = await client
      .from("affiliate_referrals")
      .select("user_id, display_name")
      .in(
        "user_id",
        hours.filter((h) => h.side === "inviter").map((h) => h.friendId),
      )
      .returns<Pick<AffiliateReferralRow, "user_id" | "display_name">[]>();
    const names = new Map(
      (friends ?? []).map((row) => [row.user_id, row.display_name]),
    );
    for (const hour of hours) {
      if (hour.side === "inviter") hour.name = names.get(hour.friendId) ?? null;
    }
  }

  if (params.admin && hours.some((hour) => hour.side === "invitee")) {
    const inviter = await readInviterName(params.admin, userId);
    for (const hour of hours) {
      if (hour.side === "invitee") hour.name = inviter;
    }
  }

  return hours.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

interface OwnReferral {
  referred_by_affiliate_id: string | null;
}

/**
 * The name on the player invite this account signed up with, or null when
 * it came through no invite (or a coach's or creator's code: those give no
 * hour). `live` also drops an invite that has since been ended: it grants
 * no hour any more. Keyed by the viewer's own id only.
 */
export async function readInviterName(
  admin: SupabaseClient,
  userId: string,
  options: {
    live?: boolean;
    /** The viewer's `users` row read elsewhere in this request. */
    readMe?: () => Promise<OwnReferral | null>;
  } = {},
): Promise<string | null> {
  const me = options.readMe
    ? await options.readMe()
    : (
        await admin
          .from("users")
          .select("referred_by_affiliate_id")
          .eq("id", userId)
          .maybeSingle<OwnReferral>()
      ).data;
  if (!me?.referred_by_affiliate_id) return null;
  const { data: affiliate } = await admin
    .from("affiliates")
    .select("type, user_id, active")
    .eq("id", me.referred_by_affiliate_id)
    .maybeSingle<{ type: string; user_id: string | null; active: boolean }>();
  if (
    affiliate?.type !== "player" ||
    (options.live && !affiliate.active) ||
    !affiliate.user_id
  ) {
    return null;
  }
  const { data: inviter } = await admin
    .from("users")
    .select("first_name, last_name")
    .eq("id", affiliate.user_id)
    .maybeSingle<{ first_name: string | null; last_name: string | null }>();
  return inviter
    ? firstAndInitial(inviter.first_name, inviter.last_name)
    : null;
}

/**
 * Usage's words for where the extra hours came from: "from inviting Maya
 * K.", "from Jordan L.'s invite", "from 2 invites"; null without one still
 * left to use.
 */
export function referralSource(
  hours: readonly ReferralHour[],
  now: Date,
): string | null {
  const live = hours.filter(
    (hour) =>
      hour.remainingSeconds > 0 && Date.parse(hour.expiresAt) > now.getTime(),
  );
  if (live.length === 0) return null;
  if (live.length > 1) return `from ${live.length} invites`;
  const [hour] = live;
  if (hour.side === "inviter") {
    return hour.name ? `from inviting ${hour.name}` : "from an invite";
  }
  return hour.name ? `from ${hour.name}'s invite` : "from an invite";
}

const DAY_MS = 24 * 60 * 60 * 1000;

/**
 * The name for the checkout success line: the inviter, while this account's
 * own hour is still to come or came in the last day. Null for an account
 * that came through no player invite, or had its hour long ago (a later
 * plan change earns nothing more).
 */
export async function readCheckoutInviter(
  admin: SupabaseClient,
  userId: string,
  now: Date = new Date(),
  /** Rows read elsewhere in this request (own-rows-server.ts). */
  own: {
    readMe?: () => Promise<OwnReferral | null>;
    readGrants?: () => Promise<GrantRow[]>;
  } = {},
): Promise<string | null> {
  // An ended invite grants no hour (the webhook stops at `affiliate_ended`),
  // so the success line must not promise one.
  const name = await readInviterName(admin, userId, {
    live: true,
    readMe: own.readMe,
  });
  if (!name) return null;
  const key = inviteGrantKey(userId, "invitee");
  const data = own.readGrants
    ? ((await own.readGrants()).find((row) => row.referral_grant_key === key) ??
      null)
    : (
        await admin
          .from("video_credits")
          .select("created_at")
          .eq("user_id", userId)
          .eq("referral_grant_key", key)
          .maybeSingle<{ created_at: string }>()
      ).data;
  if (data && now.getTime() - Date.parse(data.created_at) > DAY_MS) {
    return null;
  }
  return name;
}
