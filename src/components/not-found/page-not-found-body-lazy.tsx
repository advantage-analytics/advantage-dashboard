"use client";

import dynamic from "next/dynamic";

/**
 * The body, fetched only when a 404 is on screen. The root `not-found.tsx`
 * ships with every page of the app, so importing the body directly would put
 * the Supabase and PostHog clients in every page's bundle.
 */
export const PageNotFoundBodyLazy = dynamic(
  () => import("./page-not-found-body").then((mod) => mod.PageNotFoundBody),
  { ssr: false },
);
