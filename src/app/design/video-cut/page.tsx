import { notFound } from "next/navigation";
import { VideoCutCheck } from "./video-cut-check";

/**
 * A self-check for the in-browser video pipeline, reachable without signing
 * in: pick any video and it loads the video library on the page, then cuts a
 * few seconds out of the file in the worker, and says how each went.
 *
 * It exists because that pipeline can break in the deployed build alone. On
 * 2026-12-05 the production build merged Mediabunny's modules so that one ran
 * before a function it calls existed ("Cannot access 'bj' before
 * initialization"); a local build split the code differently and passed
 * every test, and the live site hung every upload on "Starting…". A Vercel
 * preview is built the way production is, so this page on a preview is the
 * check that a build's video code loads at all. Nothing is uploaded.
 *
 * Gated like `/design`: a 404 on the production deployment only.
 */
export default function VideoCutDesignPage() {
  if (process.env.VERCEL_ENV === "production") notFound();
  return <VideoCutCheck />;
}
