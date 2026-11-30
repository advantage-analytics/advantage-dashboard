/**
 * Pinned range reads against one stored video, for tools that inspect a file
 * without downloading it (`scripts/scan-video-codecs.ts`).
 *
 * SERVER ONLY. It imports `@azure/storage-blob`, which must never reach a
 * client bundle. Listed in `tests/client-bundle-boundary.spec.ts`.
 */

import { RestError } from "@azure/storage-blob";

import { videoContainerClient } from "@/lib/services/splitstep/video-url/azure-sas";

export interface StoredBlobProperties {
  /** Actual length of the stored object. Never the declared size. */
  contentLength: number;
  etag: string;
  /** What storage was told on upload. Advisory, like every declared value. */
  contentType: string | null;
}

export interface StoredBlobRangeRead {
  bytes: Uint8Array;
  /** The ETag the range was actually served from. */
  etag: string;
}

/**
 * Range reads against one blob.
 *
 * An interface rather than a `BlockBlobClient` so a caller can be exercised
 * without an Azure account. The production implementation is
 * {@link azureBlobReader}; nothing here takes a URL.
 */
export interface StoredBlobReader {
  properties(signal: AbortSignal): Promise<StoredBlobProperties>;
  read(
    start: number,
    end: number,
    ifMatchEtag: string,
    signal: AbortSignal,
  ): Promise<StoredBlobRangeRead>;
}

/** The blob was replaced: a conditional request failed, or an ETag moved. */
class BlobReplacedError extends Error {
  constructor(readonly detail: string) {
    super(`stored blob changed: ${detail}`);
    this.name = "BlobReplacedError";
  }
}

/** Storage did not answer. Nothing was learned, so a retry is valid. */
class BlobUnavailableError extends Error {
  constructor(
    readonly detail: string,
    override readonly cause: unknown,
  ) {
    super(`stored blob unavailable: ${detail}`);
    this.name = "BlobUnavailableError";
  }
}

/**
 * Turn an Azure failure into one of the two kinds this module distinguishes.
 *
 * `412 ConditionNotMet` is the whole reason every read carries `ifMatch`: it is
 * storage telling us the object is no longer the one we started reading. It is
 * a refusal, not a retry — retrying would happily read the new file.
 */
function asBlobError(
  cause: unknown,
  detail: string,
): BlobReplacedError | BlobUnavailableError {
  if (cause instanceof BlobReplacedError) return cause;
  if (cause instanceof BlobUnavailableError) return cause;
  if (cause instanceof RestError) {
    if (cause.statusCode === 412 || cause.code === "ConditionNotMet") {
      return new BlobReplacedError("condition_not_met");
    }
    if (cause.statusCode === 404) {
      return new BlobUnavailableError("blob_not_found", cause);
    }
  }
  return new BlobUnavailableError(detail, cause);
}

/**
 * The production reader: the same account-key container client the rest of the
 * video pipeline signs against, scoped to one blob name.
 *
 * Reading through the SDK rather than through a minted SAS URL is deliberate.
 * A URL is a bearer credential that has to be built, carried and eventually
 * logged somewhere; this path has no URL to leak, and it cannot be pointed
 * anywhere but the container this deployment is configured for.
 */
export function azureBlobReader(blobName: string): StoredBlobReader {
  const blob = videoContainerClient().getBlockBlobClient(blobName);

  return {
    async properties(signal) {
      try {
        const response = await blob.getProperties({ abortSignal: signal });
        return {
          contentLength: response.contentLength ?? -1,
          etag: response.etag ?? "",
          contentType: response.contentType ?? null,
        };
      } catch (cause) {
        throw asBlobError(cause, "properties_failed");
      }
    },

    async read(start, end, ifMatchEtag, signal) {
      try {
        const response = await blob.download(start, end - start, {
          conditions: { ifMatch: ifMatchEtag },
          abortSignal: signal,
        });
        const body = response.readableStreamBody;
        if (!body) {
          throw new BlobUnavailableError("no_response_body", null);
        }
        const chunks: Buffer[] = [];
        for await (const chunk of body) {
          chunks.push(Buffer.from(chunk));
        }
        const joined = Buffer.concat(chunks);
        return {
          bytes: new Uint8Array(
            joined.buffer,
            joined.byteOffset,
            joined.byteLength,
          ),
          etag: response.etag ?? "",
        };
      } catch (cause) {
        throw asBlobError(cause, "range_read_failed");
      }
    },
  };
}
