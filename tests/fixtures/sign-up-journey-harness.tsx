import { createRoot } from "react-dom/client";

import { SignUpForm } from "@/components/auth/sign-up-form";

/**
 * The real `SignUpForm`, mounted the way `/sign-up` mounts it: `?next=` is
 * read from the address and handed down. The Supabase browser client is
 * `sign-up-journey-supabase-mock.ts`; the router is the shared history mock,
 * so the form's `router.push` shows up in the address bar.
 */
const params = new URLSearchParams(window.location.search);

createRoot(document.getElementById("root")!).render(
  <SignUpForm next={params.get("next") ?? undefined} />,
);

document.documentElement.dataset.hydrated = "true";
