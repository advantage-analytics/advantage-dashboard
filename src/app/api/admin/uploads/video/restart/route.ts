import { adminJson } from "@/lib/admin/uploads/http";
import { restartAdminMatchVideo } from "@/lib/services/programs/admin-video-restart";

export const runtime = "nodejs";
export async function POST(request: Request) {
  return adminJson(
    await restartAdminMatchVideo(await request.json().catch(() => null)),
  );
}
