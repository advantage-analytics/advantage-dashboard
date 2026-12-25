"use client";

import {
  createContext,
  use,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import type { SupabaseClient } from "@supabase/supabase-js";

import { createClient } from "@/lib/supabase/client";
import {
  NEWS_READ_EVENT,
  saveNewsRead,
  withRead,
  type MatchNews,
  type NewsRead,
} from "@/lib/data/match-news";

/**
 * The match report's blue dots: which playlists and which points have
 * something this person has not opened. Seeded by the match layout's read
 * beside the match itself; opening a playlist or reading a point's notes takes
 * its dot away at once and saves it.
 *
 * Outside a provider (the share page, the sample match, the admin report)
 * nothing is ever new.
 */
interface MatchNewsValue {
  /** Shared and not opened, or holding a note newer than the last look. */
  playlistIds: ReadonlySet<string>;
  /** Points with a note not yet read. */
  pointIds: ReadonlySet<string>;
  markRead: (read: NewsRead) => void;
}

const EMPTY: ReadonlySet<string> = new Set();
const NOTHING: MatchNewsValue = {
  playlistIds: EMPTY,
  pointIds: EMPTY,
  markRead: () => {},
};

const MatchNewsContext = createContext<MatchNewsValue>(NOTHING);

export function useMatchNews(): MatchNewsValue {
  return use(MatchNewsContext);
}

/** The server's news, with what is opened in this tab marked read at once. */
export function useLiveNews(initial: MatchNews) {
  const [seeded, setSeeded] = useState(initial);
  const [news, setNews] = useState(initial);
  if (seeded !== initial) {
    setSeeded(initial);
    setNews(initial);
  }
  const apply = useCallback(
    (read: NewsRead) => setNews((prev) => withRead(prev, read)),
    [],
  );
  useEffect(() => {
    const heard = (event: Event) =>
      apply((event as CustomEvent<NewsRead>).detail);
    window.addEventListener(NEWS_READ_EVENT, heard);
    return () => window.removeEventListener(NEWS_READ_EVENT, heard);
  }, [apply]);
  return [news, apply] as const;
}

export function MatchNewsProvider({
  news: initial,
  children,
}: {
  news: MatchNews;
  children: React.ReactNode;
}) {
  const [news, apply] = useLiveNews(initial);
  const client = useRef<SupabaseClient | null>(null);

  // Applied here as well as heard back: a child's mount effect can mark
  // something read before the listener above is attached.
  const markRead = useCallback(
    (read: NewsRead) => {
      apply(read);
      client.current ??= createClient();
      void saveNewsRead(client.current, read);
    },
    [apply],
  );

  const value = useMemo<MatchNewsValue>(() => {
    const unread = news.notes.filter((n) => !n.read);
    return {
      playlistIds: new Set([
        ...news.playlists.filter((p) => !p.read).map((p) => p.id),
        ...unread.flatMap((n) => n.playlistIds),
      ]),
      pointIds: new Set(unread.flatMap((n) => n.pointId ?? [])),
      markRead,
    };
  }, [news, markRead]);

  return <MatchNewsContext value={value}>{children}</MatchNewsContext>;
}

/** The 6px dot after a name, and the word a screen reader says for it. */
export function NewsDot() {
  return (
    <>
      <span
        aria-hidden="true"
        data-news-dot=""
        className="size-1.5 shrink-0 rounded-full bg-[var(--blue)]"
      />
      <span className="sr-only">, new</span>
    </>
  );
}
