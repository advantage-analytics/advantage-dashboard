"use client";

import { useEffect, useMemo, useState } from "react";
import {
  loadStripe,
  type Appearance,
  type Stripe,
  type StripeCheckoutSession,
} from "@stripe/stripe-js";
import {
  BillingAddressElement,
  CheckoutElementsProvider,
  PaymentElement,
  useCheckoutElements,
} from "@stripe/react-stripe-js/checkout";
import { Loader2 } from "lucide-react";
import { CheckoutFormPending } from "@/components/dashboard/billing/checkout-form-pending";
import { afterStripeConfirm } from "@/lib/billing/checkout-view";
import type { CheckoutTotals } from "@/lib/billing/payment-summary";
import { advButton } from "@/lib/ui/adv-button";
import { cn } from "@/lib/utils";

/**
 * The payment step's form: Stripe's own card and address fields (each in
 * Stripe's frame, so no card number reaches our page) with our Pay button and
 * terms under them. Loaded with `next/dynamic`, so Stripe's script and React
 * bindings reach the browser only once someone presses Continue.
 *
 * It never redirects: cards only, and a bank's verification opens over the
 * page. `onPaid` is called once Stripe says the checkout is complete, or
 * when its answer was lost and it may be; a declined card stays here, with
 * Stripe's sentence above the button.
 */

let stripePromise: Promise<Stripe | null> | null = null;
function getStripe(): Promise<Stripe | null> {
  stripePromise ??= loadStripe(
    process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY ?? "",
  );
  return stripePromise;
}

/** The page's own tokens: Stripe's frames cannot read our custom properties. */
function appearance(): Appearance {
  const css = getComputedStyle(document.documentElement);
  const token = (name: string) => css.getPropertyValue(name).trim();
  // 16px under a finger: iOS zooms the page into any smaller field.
  const touch = window.matchMedia("(pointer: coarse)").matches;
  return {
    theme: "stripe",
    variables: {
      fontFamily: "Inter, sans-serif",
      fontSizeBase: touch ? "16px" : "14px",
      colorPrimary: token("--blue"),
      colorText: token("--ink-900"),
      colorDanger: token("--error"),
      borderRadius: "8px",
      spacingUnit: "4px",
    },
    rules: {
      ".Input": {
        boxShadow: "none",
        border: `1px solid ${token("--border-field")}`,
        padding: touch ? "12px" : "11px 12px",
      },
      ".Label": { fontSize: "12px", color: token("--ink-600") },
    },
  };
}

/** The receipt figures of Stripe's session, in cents. */
export function totalsOf(
  session: Pick<StripeCheckoutSession, "total" | "tax">,
): CheckoutTotals {
  const { total, tax } = session;
  return {
    subtotalCents: total.subtotal.minorUnitsAmount,
    discountCents: Math.abs(total.discount.minorUnitsAmount),
    taxCents:
      tax.status === "ready" ? total.taxExclusive.minorUnitsAmount : null,
    totalCents: total.total.minorUnitsAmount,
  };
}

type FormProps = {
  pay: string;
  terms: string;
  onTotals: (totals: CheckoutTotals) => void;
  /** The payment is being made: no way out until it answers. */
  onPaying: (paying: boolean) => void;
  /**
   * `unsure`: Stripe's answer was lost, so the charge may not be made. Answers
   * with a sentence when it was not and this same form can be paid again.
   */
  onPaid: (unsure: boolean) => Promise<string | null>;
  /** What the form opens under: the last try on this session was not made. */
  initialProblem?: string | null;
  /** The form could not open at all. */
  onFailed: () => void;
};

export default function CheckoutPaymentForm({
  clientSecret,
  ...form
}: FormProps & { clientSecret: Promise<string> }) {
  // One options object per session: the provider must not see it change.
  const options = useMemo(
    () => ({
      clientSecret,
      elementsOptions: {
        appearance: appearance(),
        fonts: [
          {
            cssSrc:
              "https://fonts.googleapis.com/css2?family=Inter:wght@400;500&display=swap",
          },
        ],
      },
    }),
    [clientSecret],
  );
  return (
    <CheckoutElementsProvider stripe={getStripe()} options={options}>
      <PaymentForm {...form} />
    </CheckoutElementsProvider>
  );
}

function PaymentForm({
  pay,
  terms,
  onTotals,
  onPaying,
  onPaid,
  onFailed,
  initialProblem = null,
}: FormProps) {
  const state = useCheckoutElements();
  const [paying, setPaying] = useState(false);
  const [problem, setProblem] = useState<string | null>(initialProblem);
  const [email, setEmail] = useState("");

  const failed = state.type === "error";
  useEffect(() => {
    if (failed) onFailed();
  }, [failed, onFailed]);

  const totals = state.type === "success" ? totalsOf(state.checkout) : null;
  const { subtotalCents, discountCents, taxCents, totalCents } = totals ?? {};
  useEffect(() => {
    if (
      subtotalCents === undefined ||
      discountCents === undefined ||
      taxCents === undefined ||
      totalCents === undefined
    ) {
      return;
    }
    onTotals({ subtotalCents, discountCents, taxCents, totalCents });
  }, [subtotalCents, discountCents, taxCents, totalCents, onTotals]);

  if (state.type !== "success") return <CheckoutFormPending />;
  const { checkout } = state;

  const submit = async () => {
    if (paying) return;
    setProblem(null);
    setPaying(true);
    onPaying(true);
    let outcome: Parameters<typeof afterStripeConfirm>[0];
    try {
      const result = await checkout.confirm({
        redirect: "if_required",
        returnUrl: window.location.href,
        ...(checkout.email ? {} : { email: email.trim() }),
      });
      outcome = { result };
    } catch (thrown) {
      outcome = { thrown };
    }
    onPaying(false);
    const next = afterStripeConfirm(outcome);
    const message =
      next.kind === "refused"
        ? next.message
        : await onPaid(next.kind === "unsure");
    // Recorded, or pending: this form is done with.
    if (message === null) return;
    setProblem(message);
    setPaying(false);
  };

  const heading = "mb-3.5 text-[14px] font-medium text-[var(--ink-900)]";
  return (
    <form
      noValidate
      className="contents"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <div className="min-h-0 flex-1 px-6 pt-6 pb-5 max-[59.99rem]:min-h-[620px] sm:px-8 min-[60rem]:overflow-y-auto min-[60rem]:pt-0 min-[75rem]:px-12">
        {!checkout.email && (
          <label className="mb-5 block text-[12px] text-[var(--ink-600)]">
            Email for the receipt
            <input
              type="email"
              autoComplete="email"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="mt-1 block h-10 w-full rounded-[var(--radius-element)] border border-[var(--border-field)] px-3 text-[14px] text-[var(--ink-900)]"
            />
          </label>
        )}
        <h3 className={heading}>Card</h3>
        <PaymentElement
          options={{
            layout: "tabs",
            wallets: { link: "never", applePay: "never", googlePay: "never" },
            terms: { card: "never" },
            fields: { billingDetails: { address: "never" } },
          }}
        />
        <h3 className={cn(heading, "mt-5")}>Billing address</h3>
        <BillingAddressElement options={{ display: { name: "full" } }} />
      </div>
      <div className="sticky bottom-0 bg-[var(--surface-card)] px-6 pt-3.5 pb-4 sm:px-8 min-[75rem]:px-12">
        {problem && (
          <p
            role="alert"
            className="mb-2.5 text-[12px] leading-[1.6] text-[var(--error)]"
          >
            {problem}
          </p>
        )}
        <button
          type="submit"
          disabled={paying}
          className={cn(advButton("primary", "lg"), "w-full")}
        >
          {paying && (
            <Loader2
              className="size-4 motion-safe:animate-spin"
              strokeWidth={1.5}
              aria-hidden
            />
          )}
          {paying ? "Paying…" : pay}
        </button>
        <p className="mt-2.5 text-center text-[12px] leading-[18px] text-balance text-[var(--ink-600)]">
          {terms}
        </p>
      </div>
    </form>
  );
}
