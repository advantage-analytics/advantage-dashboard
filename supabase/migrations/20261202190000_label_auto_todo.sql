-- Automatic To do: an admin's switch that puts every analysed match into the
-- labellers' To do as its results land, and the workspaces it leaves out.
--
--   label_auto_todo             one row (id = true): whether the switch is on.
--                               Off by default, so applying this changes
--                               nothing until an admin turns it on.
--   label_auto_todo_exclusions  the teams (program_id) and personal
--                               workspaces (user_id) whose matches are never
--                               added automatically. An admin can still add
--                               one of their matches by hand.
--
-- The add itself is `autoAddToLabelTodo()` (src/lib/services/labels/
-- auto-todo.ts), run by `deriveAndPublish()` before the player's analysis
-- email, under the same rules as an admin's Add (`buildTodoCandidates`).
--
-- Read and written only by the server with the service role, like
-- `label_todo`: RLS with no policy keeps every other role out.

create table public.label_auto_todo (
  id boolean primary key default true,
  enabled boolean not null default false,
  updated_by uuid references public.users (id) on delete set null,
  updated_at timestamptz not null default now(),
  constraint label_auto_todo_single_row check (id)
);

insert into public.label_auto_todo (id, enabled) values (true, false);

alter table public.label_auto_todo enable row level security;
revoke all on table public.label_auto_todo from anon, authenticated;

create table public.label_auto_todo_exclusions (
  id uuid primary key default gen_random_uuid(),
  program_id uuid references public.programs (id) on delete cascade,
  user_id uuid references public.users (id) on delete cascade,
  added_by uuid references public.users (id) on delete set null,
  added_at timestamptz not null default now(),
  constraint label_auto_todo_exclusions_one_workspace
    check (num_nonnulls(program_id, user_id) = 1)
);

create unique index label_auto_todo_exclusions_program
  on public.label_auto_todo_exclusions (program_id)
  where program_id is not null;

create unique index label_auto_todo_exclusions_user
  on public.label_auto_todo_exclusions (user_id)
  where user_id is not null;

alter table public.label_auto_todo_exclusions enable row level security;
revoke all on table public.label_auto_todo_exclusions from anon, authenticated;
