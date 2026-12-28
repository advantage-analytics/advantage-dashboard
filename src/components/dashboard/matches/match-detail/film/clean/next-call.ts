import type { LabelShotResult } from "@/lib/services/labels/session";

/** C's round: a let, or no call yet, starts from in. */
export function nextCall(call: LabelShotResult | null): "in" | "out" | "net" {
  return call === "in" ? "out" : call === "out" ? "net" : "in";
}
