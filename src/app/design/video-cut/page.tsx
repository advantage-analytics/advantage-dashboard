import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { VideoCutCheck } from "./video-cut-check";

export const metadata = { title: "Video cut check" };

/**
 * A self-check for the in-browser video pipeline, reachable without signing
 * in: pick any video and it loads the video library on the page, then cuts a
 * few seconds out of the file in the worker, and says how each went.
 *
 * It exists because that pipeline can break in the deployed build alone. On
 * 2026-12-05 the production build merged Mediabunny's modules so that one ran
 * before a function it calls existed ("Cannot access 'bj' before
 * initialization"); a local build split the code differently and passed
 * every test, and the live site hung every upload on "Starting…". Only a
 * build Vercel made shows it, so this page on a deployment is the check that
 * the build's video code loads at all. Nothing is uploaded.
 *
 * Unlike the rest of `/design`, a production build serves it too, on its own
 * deployment address (`….vercel.app`) and nowhere else. A production build is
 * made after the merge and is not the preview that was checked, so it has to
 * be checkable before it is promoted to the live domain, where this is a 404.
 */
export default async function VideoCutDesignPage() {
  if (process.env.VERCEL_ENV === "production") {
    const requested = await headers();
    const host = requested.get("x-forwarded-host") ?? requested.get("host");
    if (!isDeploymentHost(host)) notFound();
  }
  return <VideoCutCheck />;
}

/** A Vercel deployment's own address, never a custom domain. */
function isDeploymentHost(host: string | null): boolean {
  return host !== null && host.split(":")[0].endsWith(".vercel.app");
}
