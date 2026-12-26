/**
 * `GET /api/cron/shared-playlist-mail` — email players the playlists a coach
 * has shared with them. The work is `sendSharedPlaylistMail`
 * (`services/notifications/shared-playlist-mail.ts`); this file is the wiring.
 *
 * Called by Postgres every five minutes, only when somebody is due (the
 * `schedule_shared_playlist_mail` migration), with the same
 * `Authorization: Bearer $CRON_SECRET` as the other crons. The service-role
 * client is built only after the bearer has matched.
 */

import { NextResponse } from "next/server";

import { authorizeCronRequest } from "@/lib/services/cron-auth";
import { sendSharedPlaylistMail } from "@/lib/services/notifications/shared-playlist-mail";
import { createAdminClient } from "@/lib/supabase/admin";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
/** At most 25 short emails a run; the caller gives up after 30 seconds. */
export const maxDuration = 60;

export async function GET(request: Request) {
  const auth = authorizeCronRequest(request, process.env.CRON_SECRET);
  if (!auth.ok) {
    if (auth.refusal === "secret_not_configured") {
      console.error(
        "[shared-playlist-mail] CRON_SECRET is not set — refusing every call",
      );
    } else {
      console.warn("[shared-playlist-mail] refused", { refusal: auth.refusal });
    }
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const result = await sendSharedPlaylistMail(createAdminClient());
  if (result.sent) console.info("[shared-playlist-mail] sent", { ...result });
  return NextResponse.json(result);
}
