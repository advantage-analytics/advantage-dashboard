"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { addAffiliate } from "@/app/admin/affiliates/actions";
import { CountPills } from "@/components/admin/admin-cells";
import { Field } from "@/components/admin/create-team-dialog";
import { PilotDialog } from "@/components/admin/pilots/pilot-dialog";
import {
  newAffiliateDefaults,
  type NewAffiliateErrors,
  type NewAffiliateInput,
  type NewAffiliateType,
} from "@/lib/services/affiliates/create";
import { actionRejectedMessage } from "@/lib/ui/action-rejected";
import { advButton } from "@/lib/ui/adv-button";
import { advField } from "@/lib/ui/adv-field";
import { cn } from "@/lib/utils";

/**
 * New affiliate (board 5a's dialog): Coach or Creator, who they are, their
 * code, and their pay, prefilled with the defaults (coach 10%, 15% from 5
 * paying; creator $50 / $100) and changeable before saving. "Their Advantage
 * account" links the row to a user by exact email, when one matches.
 */

const blank = (type: NewAffiliateType): NewAffiliateInput => ({
  type,
  name: "",
  email: "",
  organization: "",
  code: "",
  accountEmail: "",
  ...newAffiliateDefaults(type),
});

export function NewAffiliateButton() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        className={advButton("primary", "md")}
        onClick={() => setOpen(true)}
      >
        New affiliate
      </button>
      {open ? <NewAffiliateDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}

export function NewAffiliateDialog({ onClose }: { onClose: () => void }) {
  const router = useRouter();
  const [input, setInput] = useState<NewAffiliateInput>(() => blank("coach"));
  const [errors, setErrors] = useState<NewAffiliateErrors>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, startSaving] = useTransition();

  const field = (
    key: Exclude<keyof NewAffiliateInput, "type">,
    label: string,
    options: { inputMode?: "decimal" | "email" | "text"; hint?: string } = {},
  ) => (
    <Field label={label} hint={errors[key] ?? options.hint}>
      <input
        type="text"
        inputMode={options.inputMode ?? "text"}
        value={input[key] ?? ""}
        autoComplete="off"
        data-focus-ring="none"
        aria-invalid={errors[key] ? true : undefined}
        onChange={(event) => {
          setInput((current) => ({ ...current, [key]: event.target.value }));
          setErrors((current) => ({ ...current, [key]: undefined }));
          setProblem(null);
        }}
        className={cn(advField("underline"), "w-full outline-none")}
      />
    </Field>
  );

  return (
    <PilotDialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
      pending={pending}
      title="New affiliate"
      description="Their code works at once."
      problem={problem}
      submitLabel="Add affiliate"
      pendingLabel="Adding…"
      canSubmit={input.name.trim() !== "" && input.code.trim() !== ""}
      onSubmit={() => {
        setProblem(null);
        startSaving(async () => {
          const result = await addAffiliate(input).catch(actionRejectedMessage);
          if (result.ok) {
            onClose();
            router.push(`/admin/affiliates/${encodeURIComponent(result.id)}`);
            return;
          }
          if ("errors" in result) setErrors(result.errors);
          else setProblem(result.message);
        });
      }}
    >
      <CountPills
        label="Type"
        options={[
          { value: "coach", label: "Coach" },
          { value: "creator", label: "Creator" },
        ]}
        value={input.type}
        onChange={(type) => {
          // Switching type resets the pay to that type's defaults.
          setInput((current) => ({
            ...blank(type),
            name: current.name,
            email: current.email,
            organization: current.organization,
            code: current.code,
            accountEmail: current.accountEmail,
          }));
          setErrors({});
        }}
      />
      {field("name", "Name")}
      {field("email", "Email", { inputMode: "email" })}
      {field("organization", "Organization (optional)")}
      {field("code", "Code")}
      {input.type === "coach" ? (
        <div className="grid grid-cols-3 gap-4">
          {field("ratePercent", "Rate (%)", { inputMode: "decimal" })}
          {field("higherRatePercent", "Higher rate (%)", {
            inputMode: "decimal",
          })}
          {field("higherRateThreshold", "From paying", {
            inputMode: "decimal",
          })}
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-4">
          {field("bountyPlayerDollars", "Per Player ($)", {
            inputMode: "decimal",
          })}
          {field("bountyPlayerProDollars", "Per Player Verified ($)", {
            inputMode: "decimal",
          })}
        </div>
      )}
      {field("accountEmail", "Their Advantage account (optional)", {
        inputMode: "email",
        hint: "Their account's email, to show them Settings › Affiliate.",
      })}
    </PilotDialog>
  );
}
