"use client";

import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import {
  rememberListScroll,
  restoreListScroll,
  scrollListToTop,
} from "@/components/dashboard/matches/list-scroll";
import { opponentsPage, type OpponentCut } from "./opponents-views";

/**
 * Pages of ten for both Opponents tables, on the Matches list's rules
 * (`reference/tables.md` law 9): a change of view, filter or sort starts at
 * page 1, and the page is in the URL (`?page=`) so Back from a profile lands
 * on it.
 *
 * The cut itself is not in the URL, so a page of a changed cut is not written
 * there either: Back would reopen that page number over a different list.
 */
export function useOpponentsPaging<T>({
  rows,
  cut,
}: {
  /** Every row the cut leaves, in the order the table draws them. */
  rows: readonly T[];
  cut: OpponentCut;
}) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const cutKey = JSON.stringify(cut);
  const [openingCutKey] = useState(cutKey);
  const [turned, setTurned] = useState(() => ({
    cutKey,
    page: Number(searchParams.get("page")),
  }));
  const view = opponentsPage(rows, turned.cutKey === cutKey ? turned.page : 1);
  const { page } = view;
  // Written back during render, so returning to an earlier cut starts from
  // the page on screen.
  if (turned.cutKey !== cutKey || turned.page !== page) {
    setTurned({ cutKey, page });
  }

  const urlPage = cutKey === openingCutKey && page > 1 ? String(page) : null;
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("page") === urlPage) return;
    if (urlPage) url.searchParams.set("page", urlPage);
    else url.searchParams.delete("page");
    window.history.replaceState(null, "", url);
  }, [urlPage]);

  /** Goes on the page column, inside the pane that scrolls. */
  const rootRef = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (rootRef.current) restoreListScroll(rootRef.current);
  }, []);

  return {
    ...view,
    rootRef,
    turnTo(next: number) {
      setTurned({ cutKey, page: next });
      if (rootRef.current) scrollListToTop(rootRef.current);
    },
    /** A row's press: its profile, or a new tab for ⌘/Ctrl. */
    openRow(href: string, newTab: boolean) {
      if (newTab) {
        window.open(href, "_blank", "noopener");
        return;
      }
      if (rootRef.current) rememberListScroll(rootRef.current);
      router.push(href);
    },
  };
}
