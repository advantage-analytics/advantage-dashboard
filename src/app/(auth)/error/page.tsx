"use client";

import { Suspense, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import AuthButton from "@/components/auth/auth-button";
import AccentLine from "@/components/auth/accent-line";
import { track } from "@/lib/analytics";
import { authErrorPageReason } from "@/lib/auth/auth-error-reason";

function ErrorContent() {
  const searchParams = useSearchParams();
  const error = searchParams.get("error")?.trim();

  useEffect(() => {
    track("auth_error_shown", { reason: authErrorPageReason(error) });
  }, [error]);

  return (
    <div
      className="flex w-full max-w-[360px] flex-col gap-[24px]"
      style={{ animation: "fadeUp 0.5s ease-out" }}
    >
      <AccentLine />

      {/* Error icon */}
      <div className="flex h-[52px] w-[52px] items-center justify-center rounded-full bg-[var(--error-bg)]">
        <svg
          width="24"
          height="24"
          viewBox="0 0 24 24"
          fill="none"
          stroke="var(--error)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          <circle cx="12" cy="12" r="10" />
          <line x1="12" y1="8" x2="12" y2="12" />
          <line x1="12" y1="16" x2="12.01" y2="16" />
        </svg>
      </div>

      {/* Header */}
      <div className="flex flex-col gap-[8px]">
        <h2 className="text-[28px] leading-[1.1] font-light tracking-[-0.5px] text-[var(--ink-900)]">
          Something Went Wrong.
        </h2>
        {error ? (
          <p className="text-[13px] leading-[1.6] text-[var(--ink-600)]">
            Error:{" "}
            <span className="font-medium text-[var(--ink-900)]">{error}</span>
          </p>
        ) : (
          <p className="text-[13px] leading-[1.6] text-[var(--ink-600)]">
            An unspecified error occurred. Please try again or contact support
            if the problem persists.
          </p>
        )}
      </div>

      {/* Actions */}
      <div className="flex flex-col items-center gap-[18px]">
        <AuthButton href="/login">Back to Sign In</AuthButton>
      </div>
    </div>
  );
}

export default function Page() {
  return (
    <Suspense>
      <ErrorContent />
    </Suspense>
  );
}
