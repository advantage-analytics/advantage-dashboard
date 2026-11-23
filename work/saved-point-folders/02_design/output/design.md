# Design — saved-point folders

Input: `01_brief/output/brief.md`. Live schema verified 2026-11-17 (Supabase,
`information_schema` + `pg_policies` + function definitions).

## Approaches considered

### A. Grow `point_tags` into folders

Add `subject_player_id`, `sent_at` to `point_tags` and a `position` to
`point_tag_links`. Smallest schema change, and the Video tab already draws tag
pills.

**Against:** tags are a *vocabulary* ("Return error", "Approach") that every
program member reads and applies across many points; a folder is a curated
message to one player. Merging them means a teammate sees "Rana: dictating with
the backhand" in their tag picker, the tag SELECT policy (every member) has to
fork on a column, and `point_tag_links`' PK `(point_id, tag_id)` carries an
order that only some rows mean. Two concepts in one table, each policy
special-cased. Rejected.

### B. New `point_folders` + `point_folder_items` (recommended)

A folder table scoped to a program, with a subject roster player and a
`sent_at`; an items table of `(folder_id, point_id, position)`. Bookmarks,
notes and tags are untouched; folders reference points the way they do.

**For:** each rule — who builds, who watches, order, draft vs. sent — is one
column and one policy, not a fork of an existing one. It follows the
`saved_views` precedent (named, per workspace, private until shared).
**Against:** two tables, a migration and a new route; points recreated by a
label publish need re-linking (they already do for bookmarks).

### C. No storage — a named `?pn=` link

The Video tab already plays a named set of points from a URL (`?pn=` numbers
+ `?pnl=` label, `lib/match-video/point-set.ts`). A coach could paste such a
link to the player today.

**Against:** one match only; anyone who can see the match can open it (no
audience); nothing persists, so the player has to keep the message the link
came in; no reordering (the set is normalised ascending). It is the right
answer to "send these points from tonight" and the wrong one to "a reel for
Rana". Rejected as the feature, but noted: it already covers the one-match,
no-audience case.

**Recommendation: B.**

## Resolving the brief's open questions

| # | Question | Decision |
| --- | --- | --- |
| 1 | Across matches or per match? | **Across matches, within one program.** The bus flow is one match, but a themed folder ("dictating with the backhand") grows over the next matches; spanning costs nothing extra because an item references a point and its match is derived. Capped at **100 points** per folder. |
| 2 | Coach-only vs. shared | **Two states: draft (`sent_at` null) and sent.** Any program staff member (`owner | coach | staff`) reads and edits every folder in the program — a staff sees the head coach's drafts, the way shared saved views work. The subject player reads a folder only once it is sent. **Unsend** clears `sent_at` and the player loses it. Edits after sending show to the player live; no versioning. |
| 3 | How the player watches | **In-app only in v1.** A signed-out share link for a folder spans several matches, each with its own video-share rule (`can_share_match_video`, players-can-share setting) and junior video terms, and needs a token-gated playback refresh for each match. Deferred — carried forward. |
| 4 | Unclaimed players | A folder can be **built** for any active roster player. **Send** needs a claimed profile; for an unclaimed player the Send control is replaced by a line naming the gap and the team's existing join link (universal join link). Access is resolved at read time through `my_player_ids()`, so a player who claims later sees folders already sent. |
| 5 | "Sends to the player" | Sending makes it appear in-app **and** sends one product email (Resend, `email/shell.ts`) on the **first** send only — re-sending after an unsend does not mail again. |
| 6 | Ordering | Points append in the order added (a bulk add appends in match point order); the coach reorders by drag, with Move up / Move down in each row's menu for keyboard and touch. Order is the only order — no sort toggle. |
| 7 | Notes in the reel | The reel shows each point's **existing `point_notes`**. No per-folder captions in v1; the folder's description (≤280 chars) is the caption. Carried forward because notes are readable by the whole program. |
| 8 | Bookmarks after filing | **Left alone.** Filing does not unsave. The bulk-add dialog marks points already in the chosen folder. |

## Chosen design

### Architecture

```
Video tab (staff)                 /dashboard/team/folders            /dashboard/team/folders/[folderId]
 ├─ point card: Add to folder ─┐   ├─ staff: all program folders      ├─ ReelPlayer (one <video>, swaps source per match)
 └─ Saved-only strip:          ├──►├─ player: folders sent to me ────►├─ ordered item list (staff: reorder/remove)
    "Add N saved to folder" ───┘   └─ New folder                      └─ staff: rename · subject · Send / Unsend
            │ browser client (RLS)                  │ server loader (RLS, as viewer)
            ▼                                       ▼
   point_folders · point_folder_items · RPCs     points / matches / getMatchVideo per distinct match
```

All reads and writes run as the signed-in user; RLS is the boundary. No
service role anywhere in the feature.

### Data model (one migration)

```sql
create table public.point_folders (
  id                uuid primary key default gen_random_uuid(),
  program_id        uuid not null references public.programs(id) on delete cascade,
  subject_player_id uuid not null references public.program_players(id) on delete cascade,
  name              text not null check (char_length(btrim(name)) between 1 and 60),
  description       text check (description is null or char_length(btrim(description)) <= 280),
  created_by        uuid default auth.uid() references auth.users(id) on delete set null,
  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  sent_at           timestamptz,
  sent_by           uuid references auth.users(id) on delete set null,
  first_sent_at     timestamptz          -- dedupes the email
);
create index on public.point_folders (program_id, updated_at desc);
create index on public.point_folders (subject_player_id) where sent_at is not null;

create table public.point_folder_items (
  folder_id  uuid not null references public.point_folders(id) on delete cascade,
  point_id   uuid not null references public.points(id) on delete cascade,
  position   integer not null,
  added_by   uuid default auth.uid() references auth.users(id) on delete set null,
  added_at   timestamptz not null default now(),
  primary key (folder_id, point_id),
  unique (folder_id, position) deferrable initially deferred
);
create index on public.point_folder_items (point_id);
```

- **Team only.** `program_id` is not null; the personal workspace is a
  non-goal. A subject must be an active roster row of the same program
  (trigger: `program_players.program_id = new.program_id`, `archived_at is
  null`, `merged_into_id is null`).
- **A point must come from a match of the folder's program**
  (`matches.program_id = folder.program_id`), enforced in the item write
  policy. Points from a teammate's match are allowed — "watch how Jules does
  it" is a legitimate reel entry, and the subject can already see every
  program match.
- `updated_at` is bumped by a trigger on the folder and on item changes.

### RLS and functions

Helpers (`security definer`, `search_path ''`, `authenticated` +
`service_role` only per the no-anon default):

- `can_edit_point_folder(folder_id)` → `is_program_staff(folder.program_id)`.
- `can_read_point_folder(folder_id)` → editor, **or** `sent_at is not null and
  subject_player_id in (select my_player_ids())`.

Policies:

| Table | SELECT | INSERT / UPDATE / DELETE |
| --- | --- | --- |
| `point_folders` | `can_read_point_folder(id)` | `is_program_staff(program_id)`; insert also `created_by = auth.uid()` |
| `point_folder_items` | `can_read_point_folder(folder_id)` | `can_edit_point_folder(folder_id)` and the point's match is in the folder's program |

Deliberately **not** `visible_match_ids()`: it admits an opponent who claimed
a player profile (the 2026-11-04 notes review). `my_player_ids()` only returns
roster rows the caller claimed, and an opponent cannot claim our roster row.

RPCs (writes that must be atomic):

- `add_points_to_folder(p_folder uuid, p_points uuid[]) returns int` — appends
  in the given order after the current max position, skips points already in
  the folder, refuses past 100, returns rows added.
- `reorder_point_folder(p_folder uuid, p_points uuid[])` — the full new order;
  refuses unless the array is exactly the folder's current point set (a stale
  client gets a refusal, not a silent merge), then rewrites `position` 1..n
  under the deferred unique constraint.

Plain table writes cover create, rename, subject change, remove item, delete
folder, unsend. **Send** is a server action (below) because it mails.

### Surviving re-derived points

Points are recreated by two paths:

- **Label publish** (`lib/services/labels/apply-session.ts`) backs up and
  re-links bookmarks to the nearest new point by `video_time`. Folder items
  get the same treatment: back up `point_folder_items` rows for the match's
  points alongside bookmarks, re-link each to the nearest new point, keep its
  `position`, drop a duplicate if two items land on one point. Restore-from-
  backup restores them too.
- **Rederive** (`api/splitstep/jobs/[jobId]/rederive`) deliberately lets
  bookmarks cascade and its dialog warns. Folder items cascade the same way;
  the dialog's warning names folder points alongside bookmarks.

### Components

| Piece | Where | Notes |
| --- | --- | --- |
| Migration | `supabase/migrations/<ts>_point_folders.sql` | Tables, trigger, helpers, policies, two RPCs. Applied via the claude.ai Supabase connector. |
| Browser data | `src/lib/data/point-folders.ts` (+ `-logic.ts` pure) | Same shape as `point-notes.ts`: never sends ids the defaults supply, returns `Result<T>` for optimistic rollback. List folders for the program, create, rename, add, reorder, remove, delete, unsend. |
| Server loader | `src/lib/data/point-folders-server.ts` | `listPointFolders(workspace)` (staff: all; player: sent to me) and `getPointFolderReel(folderId)` — items → points → distinct matches, then per match `getMatchPointsFromSupabase` (filtered to the folder's points) and `getMatchVideo`. Returns items in order with each one's video envelope or an `unavailable` reason. |
| Send action | `src/app/dashboard/team/folders/actions.ts` | `sendPointFolder(folderId)`: staff check, subject claimed check, sets `sent_at`/`sent_by` (and `first_sent_at` if null), mails only when `first_sent_at` was null. |
| Email | `src/lib/services/email/templates/point-folder-sent.ts` | "Coach Smith sent you 16 points — Rana: dictating with the backhand", one button to the folder. Through `shell.ts`; read `docs/email-system.md` first. |
| Video tab: add one | `film/film-point-card.tsx` icon row | "Add to folder" icon beside the bookmark, **staff only**, never on read-only. Opens a `FloatMenu`: this program's folders (recent first, ✓ via `ChosenCheck` on ones holding the point) + "New folder…". Capability from the DB helpers / workspace role, not from `createdBy` (`tests/match-film-entry.spec.ts`). |
| Video tab: add saved | `film/film-filter-strip.tsx` | While Saved only is on and the viewer is staff: "Add N to folder…" → same menu, then `add_points_to_folder` with the saved points in match order. |
| New-folder dialog | `film/new-point-folder-dialog.tsx` | Name, subject (`EntitySelect` over the active roster; defaults to the program's player seated in this match), optional description. |
| Folders list | `app/dashboard/team/folders/page.tsx` | Staff: `DataTable` — Name, Player, Points, Updated, state (grey pill: Draft / Sent). Row click opens the folder. Player: the same table, only "From your coaches". Empty states per `empty-and-loading.md`. |
| Folder page | `app/dashboard/team/folders/[folderId]/page.tsx` | `ReelPlayer` above, ordered list below (match · date · score at point · how it ended · notes count). Staff: drag handle + row menu (Move up, Move down, Remove, Open in match), title rename, subject, Send / Unsend. Player: watch only. |
| Reel player | `components/dashboard/folders/reel-player.tsx` + `reel-sequence.ts` (pure) | Two `<video>` elements, double-buffered — see **Reel playback across matches** below. For each item, the stop window from `filmClock` + `filmStops` (`film-timeline.ts`) of its match. Attachment sources keep their credential fresh through `useAttachmentPlayback` per match; first play of each match posts `/api/matches/[matchId]/video/viewed` (`record-video-view.ts`) so retention restarts. Shows the current point's notes beneath. Next / previous, and the list row click jumps. |
| Navigation | team icon rail | A "Folders" item for staff and players in the team workspace. |
| Label publish | `lib/services/labels/apply-session.ts` | Back up and re-link folder items as above. |
| Rederive dialog | the rederive confirm copy | Name folder points in the warning. |
| Map | `MAP.md` | `npm run map` after the two routes. |

### Data flow

1. **Build.** Coach on the Video tab taps Add to folder → menu lists
   `point_folders` for the program (browser client, RLS) → picks one →
   `add_points_to_folder` → optimistic ✓, rolled back on refusal. "New
   folder…" inserts the folder first, then adds.
2. **Order.** On the folder page, a drop computes the full new order and
   calls `reorder_point_folder`; optimistic, reverted and reloaded on refusal.
3. **Send.** Server action → `sent_at` set → (first time) email → the
   folder appears in the player's Folders list.
4. **Watch.** Player opens `/dashboard/team/folders/[id]` → server loader as
   the player (RLS lets them read the sent folder, its items, the program's
   matches, points and video) → `ReelPlayer` walks the items in order.

### Reel playback across matches

A folder's points can come from many matches, each with its own video file.
Nothing is cut, re-encoded or stored: the reel plays each point's window out of
its match's existing file, the way the Video tab plays one match.

- **Sources.** The page's server loader signs one playback URL per distinct
  match in the folder (`getMatchVideo`), not per point. The R2 playback copy is
  preferred where one is `ready`, as on the Video tab; Azure Blob is the
  fallback.
- **Why a jump is cheap.** Playback copies are written with
  `-movflags +faststart` and, when re-encoded, a keyframe every 2 s
  (`workers/playback/run.sh`). Opening a match and seeking into it costs one
  small read of the index at the front of the file plus a range read from the
  nearest keyframe — at most ~2 s before the point, which the existing 1.5 s
  run-up mostly absorbs. The browser fetches only the bytes it plays.
- **Double buffer.** Two `<video>` elements: *active* plays the current point;
  *standby* is loaded with the next playable point and seeked to its window
  start, paused. When the active window ends, the two swap roles (standby is
  shown and played, the old active is reloaded with the point after). Two
  points from the same match still use the swap, so there is one code path.
  The result plays straight through with no pause at a match boundary when the
  network keeps up.
- **One ahead, never more.** Safari allows about six connections per host,
  and other video tabs already hold some, so the reel keeps at most two
  sources open: the active and one standby. It never preloads the whole folder.
- **Jumps and reorders.** A click on a list row, Previous / Next past the
  standby, or a reorder while playing re-picks the standby from
  `reel-sequence.ts`; a jump to a point that is not the standby plays it in the
  active element after a normal buffer.
- **Cost.** Spreading points over more matches adds no cost: storage carries no
  per-file fee, and the bytes downloaded are the points' windows wherever they
  come from — about 60 MB for a 16-point reel at the copies' ~2 Mbps. Bytes
  from R2 carry no egress charge; only matches without an R2 copy stream from
  Azure, which bills egress.

### Error handling

| Case | Behaviour |
| --- | --- |
| Folder not readable (draft, unsent, other player, signed out, deleted) | `notFound()` — one answer for all, so a link does not reveal that a folder exists. Signed out goes through the dashboard layout's sign-in redirect first. |
| Point's video expired, deleted, or the match never had one | The row stays with "Video no longer available"; the reel skips it. A folder where every item is unavailable shows an empty state, not a dead player. |
| Point removed by a rederive | Cascade removes the item; positions keep gaps, which `reorder` closes next time. Order reads by `position`, so gaps are harmless. |
| Playback credential expires mid-reel | Handled per match by `useAttachmentPlayback`, as on the Video tab. |
| Next point not buffered at the cut (slow network, a jump from the list) | Swap anyway and show the player's normal buffering state; never skip the point. A preload that errors marks that item unavailable and the reel moves past it. |
| Safari stalls with many video tabs open | Known per-host connection cap, not a reel bug; the reel holds at most two video connections so it adds as little as it can. |
| Subject unclaimed | Send replaced by the join-link line; server action refuses as well (`code: "subject_unclaimed"`). |
| Subject archived or merged | Folder stays readable for staff, flagged; the player keeps access through `my_player_ids()` only while their claim holds. Merge (`merged_into_id`) re-pointing is left to the plan stage to check against the merge function. |
| Add past 100 / stale reorder / RLS refusal | RPC refuses; the client rolls back its optimistic state and shows the refusal sentence. |
| Email fails | Folder is still sent; failure logged, not shown as a send failure. |

### Testing

- **RLS spec** (`tests/point-folders-rls.spec.ts`, live-db fixture): staff
  reads/edits drafts; subject reads only after send and loses it on unsend;
  a teammate, an opponent with a claimed profile, and a signed-out caller read
  nothing (folders or items); a point from another program cannot be added; a
  non-staff member cannot write. Skips on the production project like the
  notes spec — the plan stage decides whether a branch project is available.
- **Pure specs**: `reel-sequence.ts` (ordering, skipping unavailable items,
  match boundaries, the last item, which point the standby element preloads —
  the next playable one, never more than one ahead, re-picked after a jump or
  a reorder), `point-folders-logic.ts` (name/description
  normalisation, reorder diff), the label-publish re-link of folder items.
- **Component specs** (offline): film point card shows Add to folder for staff
  only and never read-only; Saved-only strip action count; folders table
  states.
- **`/pr-check` Stage 3b** eyes-on: the Video tab, the folders list as staff
  and as a player, the folder page — including a phone-width pass.
- Existing specs that must stay green: `match-film-entry`, `point-notes-rls`,
  bookmark behaviour in the film tab, `match-day-readers` (the list prints
  match dates through `match-day.ts`).

## Open questions

1. **Public folder link** (deferred from #3) — wanted for parents / private
   coaches? It would reuse `can_share_match_video` per match and the junior
   video terms; a separate feature if yes.
2. **Per-point captions only the player sees** (#7) — v1 relies on program-
   visible notes. Is a coach comfortable that teammates can read "watch your
   feet here" on Rana's points?
3. **Rail placement** — a new "Folders" rail item, or a section on the roster
   player profile (staff) plus the player's home (player)? The design assumes
   the rail item; it is a chrome change and wants a mockup first.
4. **Cap of 100 points** per folder — right order of magnitude?
5. **Mockups** — drawn on the "Saved-point folders" design canvas
   (https://claude.ai/artifact/FPen29LZvTVrUJyeig1gAb). The phone boards
   assume the folder pages are exempted from `MobileGate` the way Ask is; the
   Video tab stays gated below 768px, so points cannot be picked on a phone.

Observed in passing, outside this feature (not acted on):

- `point_bookmarks` SELECT/DELETE use `visible_match_ids()`, so an opponent
  with a claimed profile can read — and delete — a program's bookmarks on a
  shared match, with teammates' user ids. The notes review fixed this class
  for notes and tags only.
- Label publish re-links bookmarks but not `point_notes` or `point_tag_links`;
  notes and tags on a match are lost when its labels are published.

## Also consulted

- Live DB: columns, constraints and policies of `point_bookmarks`,
  `point_notes`, `point_tags`, `point_tag_links`, `saved_views`,
  `match_share_links`, `program_players`; definitions of `visible_match_ids`,
  `point_in_my_workspace`, `point_workspace_id`, `can_share_match`,
  `user_program_role`, `is_program_staff`; live row counts.
- `src/components/dashboard/matches/match-detail/film/film-tab.tsx` (bookmark
  toggle, Saved only), `film-timeline.ts`, `film-sequence.ts` (exports),
  `use-attachment-playback.ts` (header).
- `src/lib/data/point-notes.ts`, `src/lib/data/match-points-server.ts`,
  `src/lib/data/match-video-server.ts` (exports),
  `src/lib/data/match-share-server.ts`, `src/lib/data/match-share-format.ts`
  (`sharedVideoAllowed`).
- `src/lib/match-video/point-set.ts`, `src/lib/match-video/expiry.ts`.
- `workers/playback/run.sh` (faststart + 2 s forced keyframes on playback
  copies), `src/lib/services/video-storage/delete-queue.ts` (R2 playback copies).
- `src/lib/services/labels/apply-session.ts` (bookmark backup / re-link),
  `src/app/api/splitstep/jobs/[jobId]/rederive/handler.ts` (header).
- `src/app/dashboard/messages/page.tsx` (ruled out as a send channel — it is
  the support thread).
- `docs/ui-revamp-guardrails.md` §3.5, §4; `.skills/advantage-analytics-design/SKILL.md`
  (head); `MAP.md` route table.
