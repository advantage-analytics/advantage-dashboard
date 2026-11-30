import { createContext, useContext, useEffect, type ReactNode } from "react";

/**
 * Stripe's React checkout bindings and its loader, for a browser harness: the
 * real payment form runs on these. `window.__stripe` scripts each `confirm`
 * and records every session the provider was given.
 */

declare global {
  interface Window {
    __stripe: {
      /** What each `confirm` does, in order. */
      confirms: Array<"throw" | "success" | "decline" | "hang">;
      secrets: string[];
    };
  }
}

const Secret = createContext("");

export const loadStripe = () => Promise.resolve(null);

export function CheckoutElementsProvider({
  options,
  children,
}: {
  options: { clientSecret: Promise<string> };
  children: ReactNode;
}) {
  useEffect(() => {
    void Promise.resolve(options.clientSecret).then(
      (secret) => window.__stripe.secrets.push(secret),
      () => {},
    );
  }, [options.clientSecret]);
  return <Secret.Provider value="mounted">{children}</Secret.Provider>;
}

const money = (cents: number) => ({ minorUnitsAmount: cents });
const checkout = {
  email: "player@example.com",
  total: {
    subtotal: money(3500),
    discount: money(0),
    taxExclusive: money(0),
    total: money(3500),
  },
  tax: { status: "ready" },
  confirm: async () => {
    const next = window.__stripe.confirms.shift() ?? "success";
    if (next === "hang") return new Promise<never>(() => {});
    if (next === "throw") throw new Error("socket hang up");
    return next === "decline"
      ? { type: "error", error: { message: "Your card was declined." } }
      : { type: "success" };
  },
};

export function useCheckoutElements() {
  useContext(Secret);
  return { type: "success", checkout };
}

export function PaymentElement() {
  return <input aria-label="Card number" />;
}

export function BillingAddressElement() {
  return <input aria-label="Address" />;
}
