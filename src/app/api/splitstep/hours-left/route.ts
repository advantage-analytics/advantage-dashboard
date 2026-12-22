/**
 * Video hours left this month for the active workspace, for the header's Beta
 * pill.
 *
 * A route rather than a browser read because a team's ledger is everybody's
 * rows and `processing_usage` RLS is per-creator. A personal workspace adds
 * the player's credits. `peekQuota()` (inside `readHoursLeft()`) is the same read `/api/splitstep/upload-url`
 * refuses on, so the pill cannot promise hours the upload will not honour.
 *
 * Advisory, like every peek: `reserveQuota()` at submit time still decides.
 */

import { pipelineLog } from "@/lib/services/splitstep/pipeline-log";
import { NextResponse } from "next/server";

import { readHoursLeft } from "@/lib/services/splitstep/hours-left-server";
import { getWorkspaceContext } from "@/lib/workspace/active-workspace-server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  // Resolves the session first; an anonymous caller never reaches the
  // service-role client.
  const context = await getWorkspaceContext();
  if (!context) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }

  try {
    const body = await readHoursLeft(context.active);
    return NextResponse.json(body, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (error) {
    pipelineLog.error("[splitstep-hours-left] could not read usage", {
      error: error instanceof Error ? error.message : String(error),
    });
    return NextResponse.json(
      { error: "Could not read usage" },
      { status: 503 },
    );
  }
}
