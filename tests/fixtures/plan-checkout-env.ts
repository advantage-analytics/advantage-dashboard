// Imported first: the dialog reads the key as its module loads.
process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY = "pk_test_harness";
window.__stripe = { confirms: [], secrets: [] };

export {};
