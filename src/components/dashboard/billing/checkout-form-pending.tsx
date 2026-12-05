import {
  PendingBar,
  PendingRegion,
} from "@/components/dashboard/loading/pending";

/** One labelled field: Stripe's label line, then its box. */
function CheckoutFieldPending() {
  return (
    <div className="flex flex-col">
      <span className="flex h-[18px] items-center">
        <PendingBar className="h-2.5 w-20" />
      </span>
      <PendingBar className="h-10 rounded-[var(--radius-element)]" />
    </div>
  );
}

/**
 * The payment form while Stripe's fields load: its own headings, then the card
 * row, the three address fields and the Pay button at their loaded heights, so
 * nothing moves when they land. No Stripe import, so it can stand in for the
 * form's chunk too.
 */
export function CheckoutFormPending() {
  const heading = "mb-3.5 text-[14px] font-medium text-[var(--ink-900)]";
  return (
    <PendingRegion
      label="the payment form"
      className="flex min-h-0 flex-1 flex-col"
      innerClassName="flex flex-1 flex-col"
    >
      <div className="flex-1 px-6 pt-6 pb-5 max-[59.99rem]:min-h-[620px] sm:px-8 min-[60rem]:pt-0 min-[75rem]:px-12">
        <p className={heading}>Card</p>
        <div className="grid grid-cols-[2fr_1fr_1fr] gap-3">
          <CheckoutFieldPending />
          <CheckoutFieldPending />
          <CheckoutFieldPending />
        </div>
        <p className={`${heading} mt-5`}>Billing address</p>
        <div className="flex flex-col gap-3">
          <CheckoutFieldPending />
          <CheckoutFieldPending />
          <CheckoutFieldPending />
        </div>
      </div>
      <div className="px-6 pt-3.5 pb-4 sm:px-8 min-[75rem]:px-12">
        <PendingBar className="h-11 rounded-[var(--radius-element)]" />
        <span className="mt-2.5 flex h-[18px] items-center justify-center">
          <PendingBar className="h-2.5 w-2/3" />
        </span>
      </div>
    </PendingRegion>
  );
}
