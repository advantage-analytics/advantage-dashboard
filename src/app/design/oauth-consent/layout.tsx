import type { ReactNode } from "react";
import AuthLayout from "@/app/(auth)/layout";

/** The real (auth) split, so the page is judged in the frame it ships in. */
export default function OAuthConsentDesignLayout({
  children,
}: {
  children: ReactNode;
}) {
  return <AuthLayout>{children}</AuthLayout>;
}
