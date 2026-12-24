"use client";

import { useEffect, useRef, useState } from "react";
import { usePathname } from "next/navigation";
import Image from "next/image";
import Link from "next/link";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { ArrowRight } from "lucide-react";
import { useServerHoursLeft } from "@/components/dashboard/hours-left-provider";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { DialogClose } from "@/components/dashboard/shared/dialog-close";
import { ConfirmAside } from "@/components/ui/confirm-dialog";
import { LiveDots } from "@/components/ui/live-dots";
import { UPLOAD_HREF } from "@/lib/billing/plan-copy";
import {
  ASK_QUESTIONS_PER_MONTH,
  FREE_MATCH_HOURS,
  plansHaveBegun,
} from "@/lib/billing/plans";
import { PLAN_HREF } from "@/lib/services/credits/packs";
import type { HoursLeft } from "@/lib/services/splitstep/quota";
import { advButton } from "@/lib/ui/adv-button";
import { TEXT_ACTION_CLASS } from "@/lib/ui/text-action";
import { isPaidPlan } from "@/lib/user/plan";
import { cn } from "@/lib/utils";
import type { Workspace } from "@/lib/workspace/types";

/**
 * One flag per account, as the beta's welcome keeps. The bare prefix, never
 * written by the app, counts as seen for every account: the screenshot and
 * speed scripts set it, because they do not know the account's id.
 */
const SEEN_KEY = "adv:free-match-welcome-seen";
const seenKey = (userId: string) => `${SEEN_KEY}:${userId}`;

const SAMPLE_HREF = "/dashboard/matches/sample";

const ROWS = [
  { label: "SwingVision imports", value: "Unlimited" },
  { label: "Match report and stats", value: "With every match" },
  {
    label: "Ask about your game",
    value: `${ASK_QUESTIONS_PER_MONTH.free} questions a month`,
  },
] as const;

/**
 * "Your next match is on us." The beta welcome's successor once plans begin:
 * the same brand band over fact rows, for a Free player whose one free match
 * is unused. The words match the Home card, the plan page's gift tile and the
 * upload step, which offer the same match.
 *
 * It is news to people who have been here for months as well as to someone who
 * signed up today, so it never says "welcome".
 */
export function FreeMatchWelcomeDialog({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const primaryRef = useRef<HTMLAnchorElement>(null);

  return (
    <DialogPrimitive.Root open={open} onOpenChange={onOpenChange}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Overlay className="fixed inset-0 z-50 bg-[rgba(13,13,13,0.4)] data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:fade-in-0" />
        <DialogPrimitive.Content
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            primaryRef.current?.focus();
          }}
          className="fixed top-24 left-1/2 z-50 max-h-[calc(100dvh-112px)] -translate-x-1/2 overflow-x-hidden overflow-y-auto bg-[var(--surface-card)] outline-none data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:animate-in data-[state=open]:duration-[var(--duration-enter)] data-[state=open]:fade-in-0 data-[state=open]:slide-in-from-top-2 motion-reduce:data-[state=open]:slide-in-from-top-0"
          style={{
            width: "520px",
            maxWidth: "calc(100vw - 32px)",
            borderRadius: "var(--radius-card)",
            boxShadow: "var(--shadow-dropdown)",
          }}
        >
          <div className="focus-on-mesh brand-mesh-gradient relative overflow-hidden p-6 text-white">
            <LiveDots />
            <div className="relative flex items-center justify-between">
              <Image
                src="/logos/logo.svg"
                alt="Advantage"
                width={320}
                height={57}
                className="h-[18px] w-auto brightness-0 invert"
              />
              <DialogClose className="flex size-7 shrink-0 cursor-pointer items-center justify-center rounded-[var(--radius-element)] text-white/75 transition-colors hover:bg-white/15 hover:text-white focus-visible:bg-white/20 focus-visible:text-white touch:hit-area" />
            </div>

            <DialogPrimitive.Title className="relative mt-9 text-[40px] leading-[1.02] font-light tracking-[-1px]">
              Your next match
              <br />
              is on us.
            </DialogPrimitive.Title>
            <DialogPrimitive.Description className="relative mt-3 max-w-[40ch] text-[13px] leading-[1.6] text-white">
              Upload a match video and Advantage Intelligence charts every
              point.
            </DialogPrimitive.Description>

            <div className="relative mt-7 flex items-end gap-3 border-t border-white/25 pt-5">
              <span className="tabular text-[56px] leading-[0.85] font-light tracking-[-1.5px]">
                1
              </span>
              <span className="pb-1 text-[13px] leading-[1.35] text-white">
                free match,
                <br />
                up to {FREE_MATCH_HOURS} hours of video
              </span>
            </div>
          </div>

          <div className="flex flex-col gap-[18px] px-6 pt-6 pb-5">
            <div className="flex flex-col gap-1">
              <h3 className="eyebrow">Also free</h3>
              <dl className="flex flex-col">
                {ROWS.map((row, i) => (
                  <div
                    key={row.label}
                    className={cn(
                      "flex items-baseline gap-6 py-3.5",
                      i > 0 && "border-t border-[var(--border-hairline)]",
                    )}
                  >
                    <dt className="min-w-0 flex-1 text-[12px] text-[var(--ink-700)]">
                      {row.label}
                    </dt>
                    <dd className="tabular shrink-0 text-[13px] font-medium text-[var(--ink-900)]">
                      {row.value}
                    </dd>
                  </div>
                ))}
              </dl>
            </div>

            <ConfirmAside>
              No card or plan needed. After this match, choose a plan or buy
              hours as you go.
            </ConfirmAside>

            <div className="flex items-center justify-between gap-2.5">
              <Link
                href={PLAN_HREF}
                onClick={() => onOpenChange(false)}
                className={TEXT_ACTION_CLASS}
              >
                See plans
              </Link>
              <Link
                ref={primaryRef}
                href={UPLOAD_HREF}
                onClick={() => onOpenChange(false)}
                className={advButton("primary", "md")}
              >
                Upload a match
                <ArrowRight
                  className="size-3.5"
                  strokeWidth={1.5}
                  aria-hidden
                />
              </Link>
            </div>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}

/**
 * Whether this workspace, with these hours, has a free match to announce:
 * plans have begun, it is the player's own workspace on Free, and the server
 * says the match is unused. A failed read (`null`) or an answer for another
 * workspace announces nothing; the next page load asks again.
 */
export function announcesFreeMatch(
  workspace: Pick<Workspace, "id" | "kind" | "plan">,
  hours: Pick<HoursLeft, "workspaceId" | "freeMatchSeconds"> | null,
  now: Date = new Date(),
): boolean {
  return (
    plansHaveBegun(now) &&
    workspace.kind === "personal" &&
    !isPaidPlan(workspace.plan) &&
    hours?.workspaceId === workspace.id &&
    (hours.freeMatchSeconds ?? 0) > 0
  );
}

function readSeen(userId: string): boolean {
  try {
    return (
      localStorage.getItem(seenKey(userId)) === "1" ||
      localStorage.getItem(SEEN_KEY) === "1"
    );
  } catch {
    // Storage unavailable: show it; closing it lasts the visit.
    return false;
  }
}

/**
 * The dialog, opened once per account. It reads the hours the layout already
 * fetched for the header pill, so it costs no request of its own.
 *
 * Never over the upload wizard or the sample match, and not again on a visit
 * that went through the wizard: the layout's figure is from before it, and the
 * free match may just have been spent. The next page load has a new one.
 */
export function FreeMatchWelcome() {
  const { active, viewer } = useWorkspace();
  const hours = useServerHoursLeft();
  const pathname = usePathname();
  const inWizard = pathname.startsWith(UPLOAD_HREF);
  const quiet = inWizard || pathname.startsWith(SAMPLE_HREF);
  const wentThroughWizard = useRef(false);
  const closed = useRef(false);
  const [openFor, setOpenFor] = useState<string | null>(null);

  useEffect(() => {
    if (inWizard) wentThroughWizard.current = true;
    if (quiet || wentThroughWizard.current || closed.current || !hours) return;
    let stale = false;
    hours.then(
      (answer) => {
        if (
          stale ||
          !announcesFreeMatch(active, answer) ||
          readSeen(viewer.id) ||
          // Something is already open: leave this for the next page load.
          document.querySelector('[role="dialog"]')
        )
          return;
        setOpenFor(active.id);
      },
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [active, hours, inWizard, quiet, viewer.id]);

  return (
    <FreeMatchWelcomeDialog
      open={!quiet && openFor === active.id}
      onOpenChange={(open) => {
        if (open) return;
        closed.current = true;
        setOpenFor(null);
        try {
          localStorage.setItem(seenKey(viewer.id), "1");
        } catch {
          // Lasts the visit only.
        }
      }}
    />
  );
}
