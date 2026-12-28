import type { Metadata } from "next";
import type { ReactNode } from "react";

// Only the tab title: each design page draws its own frame.
export const metadata: Metadata = {
  title: { default: "Design", template: "%s · Design · Advantage" },
};

export default function DesignLayout({ children }: { children: ReactNode }) {
  return children;
}
