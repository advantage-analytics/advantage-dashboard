"use client";

import { useEffect, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import posthog from "posthog-js";
import {
  loadSupportDialog,
  markPlayerThreadRead,
  sendPlayerMessage,
} from "@/app/dashboard/support-actions";
import {
  SupportThreadDialog,
  type SupportDialogState,
} from "@/components/dashboard/support/support-thread-dialog";
import {
  rememberShape,
  useRecalledShape,
} from "@/components/dashboard/loading/shape-memory";
import { useWorkspace } from "@/components/dashboard/workspace-provider";
import { hasUnreadStaff, type SupportTopic } from "@/lib/data/support-view";
import { isPostHogConfigured } from "@/lib/posthog-client";

/** Whether there was a conversation last time, for the body drawn on open. */
const THREAD_SHAPE = "support-thread";
const isBoolean = (value: unknown): value is boolean =>
  typeof value === "boolean";

/** The match on screen, for "This match"; the action checks it is theirs. */
const MATCH_PAGE = /^\/dashboard\/matches\/([0-9a-f-]{36})(?:\/|$)/i;

/** The search param that IS the dialog's open state. */
export const MESSAGES_PARAM = "messages";

/**
 * The current URL with `?messages=open` set or removed, every other param
 * kept.
 */
export function messagesHref(
  pathname: string,
  search: string | URLSearchParams | null | undefined,
  open: boolean,
): string {
  const params = new URLSearchParams(search?.toString() ?? "");
  if (open) params.set(MESSAGES_PARAM, "open");
  else params.delete(MESSAGES_PARAM);
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

/**
 * Opens or closes the dialog over the page already on screen.
 *
 * `history.replaceState`, not `router.replace`: the App Router reads a changed
 * param as a navigation and renders the whole page on the server again, and
 * the dialog waited two seconds on a match page for it. Next keeps
 * `useSearchParams()` in step with this call. Pass no state of our own: Next
 * ignores a write that carries its own.
 */
export function showMessages(open: boolean): void {
  const { pathname, search } = window.location;
  window.history.replaceState(null, "", messagesHref(pathname, search, open));
}

/**
 * "Message Advantage", mounted once in `DashboardShell` so it opens over any
 * dashboard page in either workspace.
 *
 * Its open state is the URL: `?messages=open` opens it — a deep link, the
 * account menu's row, the activity tray's row — and closing removes the
 * param (`showMessages`). A local `dismissed` flag closes it at once, since
 * `useSearchParams()` keeps the old params until the change commits.
 *
 * The data loads when it opens, through `loadSupportDialog()`, rather than on
 * every dashboard render: the dialog is closed on nearly every page view.
 * Each open reads fresh. Opening onto an existing thread stamps it read; when
 * a staff message was unread the router refreshes so the server-drawn chrome
 * (the tray's dot) catches up.
 */
export function SupportDialogMount() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const { active } = useWorkspace();
  const matchId = usePathname().match(MATCH_PAGE)?.[1] ?? null;
  const hadThread = useRecalledShape(THREAD_SHAPE, active.id, isBoolean);
  const urlOpen = searchParams.get(MESSAGES_PARAM) === "open";

  const [dismissed, setDismissed] = useState(false);
  // Bumped on every open, so a second visit reads fresh instead of showing
  // whatever the first one loaded.
  const [visit, setVisit] = useState(0);
  const [load, setLoad] = useState<{
    visit: number;
    state: SupportDialogState;
  } | null>(null);

  // Reset on the URL's own edge — the "adjust state while rendering" pattern
  // rather than an effect, so the open frame is already the fresh one.
  const [prevUrlOpen, setPrevUrlOpen] = useState(urlOpen);
  if (urlOpen !== prevUrlOpen) {
    setPrevUrlOpen(urlOpen);
    setDismissed(false);
    if (urlOpen) setVisit((v) => v + 1);
  }

  const open = urlOpen && !dismissed;

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    // A thrown action (a dropped connection) must settle the skeleton too,
    // not leave it pulsing as a false "still loading".
    void loadSupportDialog(matchId)
      .catch(() => ({
        ok: false as const,
        error: "Could not load your messages. Try again.",
      }))
      .then((result) => {
        if (cancelled) return;
        if (!result.ok) {
          setLoad({ visit, state: { status: "error", error: result.error } });
          return;
        }
        const { thread, messages, matches } = result.data;
        setLoad({
          visit,
          state: { status: "ready", thread, messages, matches },
        });
        rememberShape(THREAD_SHAPE, active.id, thread !== null);
        if (thread) {
          const wasUnread = hasUnreadStaff(thread);
          void markPlayerThreadRead().then((marked) => {
            if (marked.ok && wasUnread) router.refresh();
          });
        }
      });
    return () => {
      cancelled = true;
    };
  }, [open, visit, router, matchId, active.id]);

  const state: SupportDialogState =
    load && load.visit === visit
      ? load.state
      : { status: "loading", hasThread: hadThread ?? false };

  function onOpenChange(next: boolean) {
    if (next) return;
    setDismissed(true);
    showMessages(false);
  }

  async function onSend(input: {
    body: string;
    topic: SupportTopic | null;
    matchId: string | null;
  }) {
    const result = await sendPlayerMessage({
      ...input,
      origin: "account_menu",
    });
    if (!result.ok) return result;
    if (isPostHogConfigured) {
      // The topic and where it came from — never the body, the match or any
      // free text (`instrumentation-client.ts` keeps text out too).
      posthog.capture("support_message_sent", {
        topic: input.topic,
        origin: "account_menu",
      });
    }
    // Re-read so the first message turns the composer into the thread, and a
    // reply lands under the one before it.
    const reloaded = await loadSupportDialog(matchId);
    if (reloaded.ok) {
      const { thread, messages, matches } = reloaded.data;
      rememberShape(THREAD_SHAPE, active.id, thread !== null);
      setLoad({
        visit,
        state: { status: "ready", thread, messages, matches },
      });
    }
    return { ok: true as const };
  }

  return (
    <SupportThreadDialog
      open={open}
      onOpenChange={onOpenChange}
      state={state}
      isTeamWorkspace={active.kind === "team"}
      onSend={onSend}
    />
  );
}
