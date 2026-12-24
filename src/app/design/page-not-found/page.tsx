import { notFound } from "next/navigation";
import { PageNotFound } from "@/components/not-found/page-not-found";
import { PageNotFoundView } from "@/components/not-found/page-not-found-body";

export const metadata = { title: "Page not found — design" };

/**
 * The app's 404 page on a fixture account; `?signedOut=1` shows it with no
 * session. Reads no data. Gated like `/design`: a 404 on the production
 * deployment only.
 */
export default async function PageNotFoundDesign({
  searchParams,
}: {
  searchParams: Promise<{ [key: string]: string | string[] | undefined }>;
}) {
  if (process.env.VERCEL_ENV === "production") notFound();
  const { signedOut } = await searchParams;
  return (
    <PageNotFound>
      <PageNotFoundView
        account={
          signedOut === "1"
            ? null
            : { name: "Jordan Avery", email: "jordan.avery@university.edu" }
        }
      />
    </PageNotFound>
  );
}
