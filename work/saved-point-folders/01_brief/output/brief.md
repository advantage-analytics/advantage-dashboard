# Brief — saved-point folders

## Goal

Let a coach turn the points they mark while reviewing film into a **named,
ordered folder for one player** ("Rana: dictating with the backhand", 16
points) and send it to that player, who watches it as a highlight reel.

The job to be done is the bus ride home after a road match: the coach has just
been through the Video tab, has opinions about specific points, and wants each
player to get a short, deliberate reel with a title that says what to look
for — without exporting clips, editing video or sending a spreadsheet of point
numbers.

Today the Video tab gets the coach two thirds of the way there: a point can be
bookmarked, commented on and tagged, and a "Saved only" filter narrows the
list to bookmarks. What is missing is a **name**, an **order**, a **subject
player** and an **audience**.

## What exists today (live schema, checked 2026-11-17)

| Table | Shape | Who reads | Notes |
| --- | --- | --- | --- |
| `point_bookmarks` | `(user_id, point_id)` PK, `created_at` | anyone who can see the match (`visible_match_ids()`) | Behaves workspace-wide: the film tab shows a point as saved if *anyone* saved it, and unsaving deletes every row on the point. No name, no order, no match-spanning grouping. 4 rows live. |
| `point_notes` | `id, point_id, author_id, body ≤2000, created_at, edited_at` | the match's workspace — its creator, or any member of its program, **players included** (`point_in_my_workspace`) | The "comments" on the Video tab. 4 rows. |
| `point_tags` / `point_tag_links` | per-workspace vocabulary (`account_id` = program id or user id, name ≤40) + `(point_id, tag_id)` links | every workspace member, players included | Unordered, no subject, no audience. 2 tags, 0 links. |
| `saved_views` | named, `sort_order`, `shared` flag, per `account_id` | creator, or the program when `shared` | Precedent for "named thing per workspace, private until shared" — but it saves a *filter*, not a hand-picked list. |
| `match_share_links` | one public token per match, `include_video` | anonymous by token | Video on a public link is already gated: staff by default, players only when the program allows (`can_share_match_video`, re-checked on every read via `sharedVideoAllowed`). |

Two facts that shape the feature:

- **Video expires.** An attachment unwatched for 365 days is cleaned up
  (`lib/match-video/expiry.ts`); a view restarts the clock. A folder can
  outlive the video under some of its points.
- **Many roster players have no account.** A folder's subject is a roster
  player (`program_players`), and an unclaimed one has nobody to sign in as.

## Scope

1. **Folders as a first-class object** in a workspace: a name, an optional
   short description, a subject player, and an ordered list of points.
2. **Building a folder from the Video tab**: add the current point to a folder
   (new or existing), and add the points already bookmarked in a match in one
   go — the "I saved twelve on the bus, now file them" path.
3. **Ordering**: the coach decides the order and can change it.
4. **Audience**: a folder is the coach's draft until it is sent; once sent,
   its subject player can watch it.
5. **Watching**: the player plays the folder start to finish as one reel,
   point by point, across whatever matches the points come from, with each
   point's existing notes visible.
6. **How folders fit the bookmark data**: bookmarks, notes and tags stay what
   they are; folders reference points, they do not replace any of the three.
7. **Phone width**: building and watching must work on a phone — the bus is
   the stated setting.

## Non-goals

- Video editing, rendering or exporting a stitched file. A reel is playback of
  existing point windows in sequence, nothing is re-encoded.
- Changing how bookmarks, notes or tags behave today.
- Folders shared with the whole team, or with other teams.
- Player-built folders sent *to* coaches.
- Notifications beyond what it takes for the player to find a sent folder.
- Analytics or statistics computed over a folder's points.
- Personal-workspace polish: a personal player may be able to make folders for
  themselves as a side effect, but nothing in v1 is designed for that case.

## Constraints

- **Workspace boundary.** Folders belong to a workspace (`account_id`, the
  program id for a team) the way `point_tags` and `saved_views` do. The notes
  security review (2026-11-04) found that `visible_match_ids()` admits an
  *opponent* who claimed a player profile, so folder access must not rest on
  "can see the match".
- **Who builds**: staff — `owner | coach | staff` (`is_program_staff`).
- **Who watches**: the subject player only, through their claimed roster
  profile. Teammates do not see each other's folders.
- **Player attribution**: the subject is a roster player chosen explicitly by
  the coach — never inferred from a match seat. `matches.player1_id` holds two
  id spaces and must not be normalised.
- **Video rules carry over**: any public, signed-out way to watch a folder is
  bound by the same staff-only-by-default rule as match share links, and by the
  junior video terms.
- **Retention**: watching a folder is a real view of each match's video and
  should restart that match's retention clock as playing it on the Video tab
  does. A point whose video is gone must not break the reel.
- Design system and `docs/ui-revamp-guardrails.md` apply; the Video tab's
  existing bookmark, notes and read-only behaviour must not regress.
- "Advantage Intelligence" in every user-visible string; new database
  functions follow the no-anon default.

## Success criteria

- A coach can, on a phone, go from "twelve saved points in tonight's match" to
  a named folder for one player, in the order they want, and send it, in under
  two minutes.
- The player, signed in, finds the folder without being sent a URL by hand,
  and can play all of it start to finish without leaving the reel.
- A folder can hold points from more than one match and plays them in the
  coach's order.
- No one other than the folder's builders and its subject player can read a
  folder or learn that it exists — verified by an RLS spec covering a
  teammate, an opponent with a claimed profile, and a signed-out caller.
- Bookmarks, notes, tags and the "Saved only" filter behave exactly as before.

## Open questions

1. **Across matches or per match?** The seed's example ("dictating with the
   backhand") reads like a theme that grows over a season, but the bus use case
   is one match. Should one folder span matches?
2. **Coach-only vs. shared with the player** — is "draft until sent, then the
   player sees it" the right two states, or should other staff see a coach's
   drafts? Can a coach take a folder back after sending?
3. **How does the player watch it** — in-app only, or also a share link they
   can open without signing in (and forward to a parent or private coach)?
4. **Unclaimed players** — what happens when the subject has no account yet?
5. **"Sends to the player"** — is the folder appearing in-app enough, or does
   sending also mean an email?
6. **Ordering** — free drag order, or chronological by default with manual
   reordering on top?
7. **Notes in the reel** — are the point's existing notes the right "coach
   commentary", given that every program member can already read them, or does
   a folder need its own per-point captions only the subject sees?
8. **Bookmarks after filing** — should adding saved points to a folder clear
   the bookmarks, or leave them?
