"use client";

import { createClient } from "@/lib/supabase/client";
import { useRouter } from "next/navigation";
import { useState } from "react";
import Link from "next/link";
import { PRIVACY_URL, TERMS_URL } from "@/lib/constants";
import { LEGAL_VERSIONS } from "@/lib/legal/versions";
import FormHeader from "./form-header";
import FormField from "./form-field";
import AuthButton from "./auth-button";
import AuthFooter, { AUTH_LINK } from "./auth-footer";
import FormError, { ErrorText } from "./form-error";
import AuthCheckbox from "./auth-checkbox";
import {
  toAuthError,
  PASSWORD_RULE,
  type AuthError,
} from "@/lib/auth/error-messages";
import {
  signUpFormRefusal,
  signUpServerReason,
} from "@/lib/auth/sign-up-refusal";
import { authHref, safeNext } from "@/lib/auth/safe-next";
import { readFormFields } from "@/lib/auth/form-fields";
import { setSignupAttribution, track } from "@/lib/analytics";

/**
 * @param next Where the confirmation mail should land — `/sign-up` reads it
 *   from `?next=`. Clamped again here rather than trusted, as `LoginForm` does:
 *   `safeNext` is idempotent, and it ends up inside a URL this form builds.
 * @param joinProgram The team `next` leads to, when it is a join link.
 */
export function SignUpForm({
  next,
  joinProgram,
}: {
  next?: string;
  joinProgram?: string | null;
}) {
  const destination = safeNext(next ?? null);
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [agree, setAgree] = useState(false);
  const [error, setError] = useState<AuthError | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const router = useRouter();

  const handleSignUp = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setError(null);

    const fields = readFormFields(e.currentTarget, [
      "email",
      "password",
      "confirm-password",
    ]);
    setEmail(fields.email);
    setPassword(fields.password);
    setConfirm(fields["confirm-password"]);

    // Each check names the field it failed on, so the message lands on that
    // field's rule rather than in one banner below the whole group.
    const refusal = signUpFormRefusal(
      {
        email: fields.email,
        password: fields.password,
        confirm: fields["confirm-password"],
      },
      agree,
    );
    if (refusal) {
      track("sign_up_refused", {
        field: refusal.field,
        reason: refusal.reason,
        ...(refusal.password_missing && {
          password_missing: refusal.password_missing,
        }),
      });
      setError({ field: refusal.field, message: refusal.message });
      return;
    }

    setIsLoading(true);
    const supabase = createClient();

    try {
      const { data: signUpData, error: signUpError } =
        await supabase.auth.signUp({
          email: fields.email,
          password: fields.password,
          options: {
            // The destination rides in the confirmation link, so the click that
            // activates the account is the one that returns to a join link.
            emailRedirectTo: `${window.location.origin}/confirm?next=${encodeURIComponent(destination)}`,
            // The versions the consent sentence linked to. There is no session
            // to insert a row with until the address is confirmed, so
            // `handle_new_user` records them as the account is created — and
            // only if they are still the current ones.
            data: {
              legal_terms_version: LEGAL_VERSIONS.terms,
              legal_privacy_version: LEGAL_VERSIONS.privacy,
            },
          },
        });
      if (signUpError) throw signUpError;
      // An address that already has an account comes back as a placeholder
      // user with no identities and an id that is not the account's: never
      // identify with it.
      const newUser = signUpData.user;
      setSignupAttribution(
        newUser && (newUser.identities?.length ?? 0) > 0 ? newUser.id : null,
      );
      router.push(authHref("/sign-up-success", destination));
    } catch (err: unknown) {
      const authError = toAuthError(err);
      track("sign_up_refused", {
        field: authError.field,
        reason: signUpServerReason(err),
      });
      setError(authError);
    } finally {
      setIsLoading(false);
    }
  };

  return (
    <form
      onSubmit={handleSignUp}
      className="flex w-full max-w-[360px] flex-col gap-[24px]"
      style={{ animation: "fadeUp 0.5s ease-out" }}
    >
      {joinProgram ? (
        <FormHeader
          eyebrow={`Joining ${joinProgram}`}
          title="Create your account."
          description="The confirmation email brings you back to the invitation. Nothing is shared until you press Join there."
        />
      ) : (
        <FormHeader
          eyebrow="Sign up"
          title="Create your account."
          description="Unlock data-driven insights and performance tracking for your game."
        />
      )}

      <div className="flex flex-col gap-[20px]">
        <FormField
          label="Email"
          id="signup-email"
          name="email"
          placeholder="name@university.edu"
          type="email"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
          autoComplete="email"
          error={error?.field === "email" ? error.message : null}
        />
        <FormField
          label="Password"
          id="signup-password"
          name="password"
          type="password"
          placeholder="••••••••••••"
          showPasswordToggle
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          required
          autoComplete="new-password"
          error={error?.field === "password" ? error.message : null}
        />
        <FormField
          label="Confirm password"
          id="signup-confirm"
          name="confirm-password"
          type="password"
          placeholder="••••••••••••"
          showPasswordToggle
          value={confirm}
          onChange={(e) => setConfirm(e.target.value)}
          required
          autoComplete="new-password"
          error={error?.field === "confirm" ? error.message : null}
        />

        {/* The rule the account has to satisfy — readable ink, not the old #AAA. */}
        <span className="text-body-sm">{PASSWORD_RULE}</span>

        <div className="flex flex-col gap-[6px]">
          <div className="flex items-start gap-[10px]">
            <AuthCheckbox
              id="consent"
              checked={agree}
              onChange={setAgree}
              aria-label="Agree to the Terms and Privacy Policy"
              aria-describedby="consent-copy"
              aria-invalid={error?.field === "consent" ? true : undefined}
            />
            <span
              id="consent-copy"
              className="text-micro max-w-[44ch]"
              style={{ color: "var(--ink-700)" }}
            >
              By signing up, you agree to our{" "}
              <a
                href={TERMS_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={AUTH_LINK}
              >
                Terms
              </a>{" "}
              and{" "}
              <a
                href={PRIVACY_URL}
                target="_blank"
                rel="noopener noreferrer"
                className={AUTH_LINK}
              >
                Privacy Policy.
              </a>
            </span>
          </div>
          {error?.field === "consent" ? (
            <ErrorText>{error.message}</ErrorText>
          ) : null}
        </div>
      </div>

      <div className="flex flex-col gap-[16px]">
        <FormError
          error={error}
          inlineFields={["email", "password", "confirm", "consent"]}
        />

        <AuthButton type="submit" disabled={isLoading}>
          {isLoading ? "Creating Account..." : "Create Account"}
        </AuthButton>

        <AuthFooter>
          <span className="text-body-sm">
            Already have an account?{" "}
            <Link href={authHref("/login", destination)} className={AUTH_LINK}>
              Sign in
            </Link>
          </span>
        </AuthFooter>
      </div>
    </form>
  );
}
