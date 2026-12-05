import { expect, test } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

/**
 * Mediabunny cuts every match video in the uploader's browser, and a version
 * change has failed real matches both ways (2026-12-04):
 *
 * - 1.56.2 threw "Timestamps cannot be smaller than the largest timestamp of
 *   the previous GOP" on Save My Play stream recordings (Watson Dong v Sean
 *   Park), whose keyframes are stamped a few ms before the frame ahead of
 *   them. The cut failed and the whole 5.6 GB, 9-hour file went up. 1.65.1
 *   drops those frames instead.
 * - 1.66.5 cut the same file but, in some windows, stamped one audio packet
 *   about 25 hours late and dropped every packet after it: 92% of a 4.5-hour
 *   window's audio was gone, with nothing on screen to say so.
 *
 * 1.65.2 cut nine real match files identically to 1.56.2, and both Save My
 * Play files with all their audio. Move off it only after cutting long real
 * matches with the new version and comparing video AND audio packet counts.
 */
test("mediabunny stays pinned to the version checked against real matches", () => {
  const pkg = JSON.parse(
    readFileSync(resolve(__dirname, "../package.json"), "utf8"),
  ) as { dependencies: Record<string, string> };
  expect(pkg.dependencies.mediabunny).toBe("1.65.2");
  // `npm ci` installs what the lockfile says, whatever package.json asks for.
  const lock = JSON.parse(
    readFileSync(resolve(__dirname, "../package-lock.json"), "utf8"),
  ) as { packages: Record<string, { version?: string }> };
  expect(lock.packages["node_modules/mediabunny"]?.version).toBe("1.65.2");
});
