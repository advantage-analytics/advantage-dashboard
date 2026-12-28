import { cookies } from "next/headers";
import { readShapeCookie, SHAPE_COOKIE, type ShapeSeed } from "./shape-cookie";

/** What this browser last drew, for `ShapeSeedProvider` in a layout. */
export async function readShapeSeed(): Promise<ShapeSeed> {
  return readShapeCookie((await cookies()).get(SHAPE_COOKIE)?.value);
}
