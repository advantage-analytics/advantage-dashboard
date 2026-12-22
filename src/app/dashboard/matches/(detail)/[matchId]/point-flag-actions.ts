"use server";

/**
 * Flag a point on a verified match (`point-flag.ts`): the caller's own
 * client proves they can read the match, the service role writes the flag.
 */

import {
  flagPoint as flag,
  unflagPoint as unflag,
  type PointFlagResult,
} from "@/lib/services/points/point-flag";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

async function clients() {
  const viewer = await createClient();
  const {
    data: { user },
  } = await viewer.auth.getUser();
  return { viewer, admin: createAdminClient(), userId: user?.id ?? null };
}

export async function flagPoint(
  matchId: string,
  pointId: string,
  note?: string,
): Promise<PointFlagResult> {
  return flag(await clients(), { matchId, pointId, note });
}

export async function unflagPoint(
  matchId: string,
  pointId: string,
): Promise<PointFlagResult> {
  return unflag(await clients(), { matchId, pointId });
}
