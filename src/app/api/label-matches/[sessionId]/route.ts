import { readLabelMatch } from "@/lib/data/label-match-server";
import { jsonResponse } from "@/lib/services/match-video/http";

/**
 * One match for the label boards' dialog: what is left on it, and its details.
 * `?as=admin` reads as an admin (any match, named); anything else reads as the
 * labeller it is assigned to, with nothing in it that names the players. Each
 * is refused by the loader's own gate (`readLabelMatch`), and a refusal, a
 * match that is not there and a failed read all answer the same 404. It writes
 * nothing.
 */
export const maxDuration = 60;

export async function GET(
  request: Request,
  { params }: { params: Promise<{ sessionId: string }> },
) {
  const { sessionId } = await params;
  const audience =
    new URL(request.url).searchParams.get("as") === "admin"
      ? "admin"
      : "labeller";
  const result = await readLabelMatch(sessionId, audience);
  return "ok" in result
    ? jsonResponse(result)
    : jsonResponse({ error: result.error, code: "match_unreadable" }, 404);
}
