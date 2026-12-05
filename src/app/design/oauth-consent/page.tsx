import { notFound } from "next/navigation";
import { ConsentView } from "@/app/(auth)/oauth/consent/consent-view";

export const metadata = { title: "Connect an app — design" };

/** The harness decides nothing: its buttons post here and nothing happens. */
async function decideNothing(): Promise<void> {
  "use server";
}

/**
 * `/oauth/consent` on fixtures: the shipped `ConsentView` inside the real
 * (auth) layout, for a hosted app (ChatGPT) or, with `?app=local`, an app on
 * the person's own computer. Reads no data and needs no session. Gated like
 * `/design`: a 404 on the production deployment only.
 */
export default async function OAuthConsentDesignPage({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  if (process.env.VERCEL_ENV === "production") notFound();
  const { app } = await searchParams;
  const local = app === "local";
  return (
    <ConsentView
      connector={local ? "local" : "chatgpt"}
      clientName={local ? "Claude Code" : "ChatGPT"}
      email="jordan.avery@university.edu"
      returnsTo={local ? "localhost:54321" : "chatgpt.com"}
      authorizationId="design-fixture"
      action={decideNothing}
    />
  );
}
