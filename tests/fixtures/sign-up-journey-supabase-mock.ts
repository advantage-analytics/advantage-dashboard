/**
 * `@/lib/supabase/client` for the sign-up journey harness: the one call the
 * form makes, `auth.signUp`, recorded and answered from the harness URL.
 *
 * `?answer=` picks what the auth server says:
 *   - absent / `new` — a new account, with one identity;
 *   - `taken` — the error Supabase returns for an address it already holds;
 *   - `offline` — the request never arrives.
 * Every call lands in `window.__signUps`, so a spec can read exactly what
 * would have been sent. Nothing here reaches a network.
 */
export type SignUpCall = {
  email: string;
  password: string;
  options?: {
    emailRedirectTo?: string;
    data?: Record<string, unknown>;
  };
};

declare global {
  interface Window {
    __signUps?: SignUpCall[];
  }
}

export function createClient() {
  const answer = new URLSearchParams(window.location.search).get("answer");
  return {
    auth: {
      async signUp(call: SignUpCall) {
        (window.__signUps ??= []).push(call);
        if (answer === "offline") throw new TypeError("fetch failed");
        if (answer === "taken") {
          return {
            data: { user: null },
            error: new Error("User already registered"),
          };
        }
        return {
          data: {
            user: {
              id: "00000000-0000-4000-8000-00000000abcd",
              email: call.email,
              identities: [{ id: "identity-1" }],
            },
          },
          error: null,
        };
      },
    },
  };
}
