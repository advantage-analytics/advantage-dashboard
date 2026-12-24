import "server-only";

import {
  LABEL_NEWS_AT,
  labelFirstRun,
  type LabelFirstRunKind,
} from "@/lib/labels/first-run";
import { createAdminClient } from "@/lib/supabase/admin";
import { createClient } from "@/lib/supabase/server";

export interface LabelFirstRunView {
  viewerId: string;
  show: LabelFirstRunKind;
}

/**
 * What the signed-in person has not been shown in the label console yet, for
 * the two console pages, or null. Never throws and answers null on any failed
 * read: a tour is not worth a page.
 *
 * `label_work_beats` has no policy for a signed-in reader, so that one row is
 * read with the service role, for the id `auth.getUser()` returned.
 */
export async function getLabelFirstRun(): Promise<LabelFirstRunView | null> {
  try {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();
    if (!user) return null;
    const [seen, before] = await Promise.all([
      supabase
        .from("users")
        .select("label_tour_done_at, label_news_seen_at")
        .eq("id", user.id)
        .maybeSingle<{
          label_tour_done_at: string | null;
          label_news_seen_at: string | null;
        }>(),
      createAdminClient()
        .from("label_work_beats")
        .select("minute")
        .eq("user_id", user.id)
        .lt("minute", LABEL_NEWS_AT)
        .limit(1),
    ]);
    if (seen.error || !seen.data || before.error) return null;
    const show = labelFirstRun({
      tourDoneAt: seen.data.label_tour_done_at,
      newsSeenAt: seen.data.label_news_seen_at,
      workedBefore: before.data.length > 0,
    });
    return show ? { viewerId: user.id, show } : null;
  } catch {
    return null;
  }
}
