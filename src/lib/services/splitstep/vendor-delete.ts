import {
  readVendorDelete,
  VENDOR_DELETE_TIMEOUT_MS,
  type VendorDeleteOutcome,
} from "@/app/api/splitstep/jobs/[jobId]/cancel/handler";
import { resolveSplitstepVendorApiConfig } from "./deployment-config";

/**
 * `DELETE {SPLITSTEP_API_URL}/{externalJobId}` — take a job out of the
 * vendor's queue. Server-only: it sends the vendor key.
 *
 * The request the uploader's cancel route makes, for the admin's cancel. The
 * answer is read by that route's `readVendorDelete`, so both callers agree on
 * what "removed", "refused" and "unreachable" mean.
 */
export async function deleteJobAtVendor(
  externalJobId: string,
): Promise<VendorDeleteOutcome> {
  const config = resolveSplitstepVendorApiConfig();
  if (!config.ok) {
    return { kind: "unreachable", reason: `unconfigured: ${config.missing}` };
  }
  const url = `${config.apiUrl.replace(/\/$/, "")}/${encodeURIComponent(externalJobId)}`;
  try {
    const response = await fetch(url, {
      method: "DELETE",
      headers: { "X-Api-Key": config.apiKey },
      signal: AbortSignal.timeout(VENDOR_DELETE_TIMEOUT_MS),
      cache: "no-store",
    });
    const text = await response.text().catch(() => "");
    return readVendorDelete(response.status, text);
  } catch (error) {
    const name = error instanceof Error ? error.name : "unknown";
    return {
      kind: "unreachable",
      reason: name === "TimeoutError" ? "timeout" : `network_${name}`,
    };
  }
}
