import "./plan-checkout-env";
import { useState } from "react";
import { createRoot } from "react-dom/client";
import { PlanCheckoutDialog } from "@/components/dashboard/billing/plan-checkout-dialog";
import type { CheckoutResult } from "@/lib/billing/checkout-view";

/** The dialog under a parent that latches a pending payment, as both do. */
const query = new URLSearchParams(window.location.search);
const plan = query.has("plan");
/** `?plan&code`: an account that may type a code (board 2b). */
const code = query.has("code");

function Harness() {
  const [open, setOpen] = useState(true);
  const [pending, setPending] = useState(false);
  const [done, setDone] = useState<CheckoutResult | null>(null);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Buy hours
      </button>
      {/* What a parent does when its own figures move. */}
      <button type="button" onClick={() => setPending(false)}>
        Figures moved
      </button>
      <output data-testid="state">
        {JSON.stringify({ open, pending, done })}
      </output>
      <PlanCheckoutDialog
        open={open}
        onOpenChange={setOpen}
        mode={plan ? { kind: "choose" } : { kind: "hours" }}
        account={{
          plan: plan ? "free" : "player",
          period: plan ? null : "monthly",
          planLeftSeconds: 0,
          extraSeconds: 0,
          resetsOn: "May 14",
          firstMonthEligible: false,
          ...(code ? { code: { kind: "entry" as const } } : {}),
        }}
        paymentPending={pending}
        onPaymentPending={() => setPending(true)}
        onPaymentReleased={() => setPending(false)}
        onDone={(result) => {
          setPending(false);
          setOpen(false);
          setDone(result);
        }}
      />
    </>
  );
}

createRoot(document.getElementById("root")!).render(<Harness />);
