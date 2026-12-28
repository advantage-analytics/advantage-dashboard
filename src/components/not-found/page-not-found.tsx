import type { ReactNode } from "react";
import Image from "next/image";
import { PageNotFoundBodyLazy } from "./page-not-found-body-lazy";

/**
 * The 404 page's frame: the wordmark, the title, and the body under it.
 * `children` replaces the live body, for the `/design` preview.
 */
export function PageNotFound({ children }: { children?: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col bg-[var(--surface-card)]">
      <header className="flex h-[var(--header-h)] shrink-0 items-center px-6">
        <Image
          src="/logos/logo4.svg"
          alt="Advantage"
          width={105}
          height={18}
          style={{ width: 105, height: 18 }}
        />
      </header>
      <main className="flex flex-1 items-center justify-center px-6 pb-[var(--header-h)]">
        <PageNotFoundBox>{children}</PageNotFoundBox>
      </main>
    </div>
  );
}

function PageNotFoundBox({ children }: { children?: ReactNode }) {
  return (
    <div className="flex w-full max-w-[360px] flex-col gap-2">
      <h1 className="text-title-lg">Page not found</h1>
      {/* The signed-in body's height, held from the first paint, so the
          title does not move when the body arrives. */}
      <div className="min-h-[168px]">
        {children ?? <PageNotFoundBodyLazy />}
      </div>
    </div>
  );
}

/**
 * The same answer under a header that is already on screen (an admin page):
 * no wordmark of its own, centred in what the header leaves.
 */
export function PageNotFoundInPage() {
  return (
    <div className="flex min-h-[calc(100dvh-var(--header-h))] w-full items-center justify-center bg-[var(--surface-card)] px-6 pb-[var(--header-h)]">
      <PageNotFoundBox />
    </div>
  );
}
