// Stands in for `plan-checkout-env.ts` when the checkout harness runs on
// Stripe's real bindings: the publishable key is the test-mode one the spec
// put on the page before the bundle loaded. Imported first, because the
// payment form reads the key as its module loads.
declare global {
  interface Window {
    __stripeTestPublishableKey?: string;
  }
}

process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY =
  window.__stripeTestPublishableKey ?? "";

export {};
