-- Scouting matches: film of two players who are both somebody else's.
--
-- A scouting match has no "our" seat. Neither player is a user or one of the
-- uploading program's roster players, so `player1_id` and `player2_id` stay
-- NULL and the match is not an entry in one of the program's own events.
-- Seat two already has a home for an outside player (`opponent_player_id`,
-- `opponent_program_id`, `opponent_school`); the three columns below give
-- seat one the same:
--
--   scouted_player1_id  the registry row (`program_players`, contributed under
--                       the player's own program) the scouting profile is
--                       keyed by. NULL when the seat is name-only.
--   player1_program_id  seat one's school, when the directory holds it.
--   player1_school      seat one's school as typed, when it does not.
--
-- There is deliberately no audience column: who may read a scouting match is
-- decided by one access rule (`can_read_match`, a later migration), not by a
-- value stored on the row.
--
-- `program_id` is left out of the shape check on purpose. A scouting match
-- with no program is a personal one; the check allows it so a personal plan
-- can scout later, and the insert trigger is what refuses it today.

alter table public.matches
  add column if not exists scouting boolean not null default false,
  add column if not exists scouted_player1_id uuid
    references public.program_players(id) on delete set null,
  add column if not exists player1_program_id uuid
    references public.programs(id) on delete set null,
  add column if not exists player1_school text;

-- Existence-checked rather than drop-and-add, so the file is re-runnable
-- without a destructive statement.
do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conname = 'matches_scouting_shape'
      and conrelid = 'public.matches'::regclass
  ) then
    alter table public.matches
      add constraint matches_scouting_shape check (
        case
          when scouting then
            player1_id is null
            and player2_id is null
            and event_entry_id is null
          else
            scouted_player1_id is null
            and player1_program_id is null
            and player1_school is null
        end
      );
  end if;
end
$$;

-- A program's scouting film is read on its own (the Opponents and scouting
-- profile loaders), and it is a small slice of the program's matches.
create index if not exists matches_program_scouting_idx
  on public.matches (program_id)
  where scouting;

-- The seat-one foreign keys, so deleting a registry row or a program does not
-- scan `matches`. Same shape as `matches_opponent_player_idx` and
-- `matches_opponent_program_idx`.
create index if not exists matches_scouted_player1_idx
  on public.matches (scouted_player1_id)
  where scouted_player1_id is not null;

create index if not exists matches_player1_program_idx
  on public.matches (player1_program_id)
  where player1_program_id is not null;

comment on column public.matches.scouting is
  'True when the match is scouting film: both seats are outside players, so player1_id, player2_id and event_entry_id are NULL (matches_scouting_shape). Never counts toward a record.';
comment on column public.matches.scouted_player1_id is
  'Scouting only: seat one''s registry row in program_players (contributed under that player''s own program). NULL = name-only seat.';
comment on column public.matches.player1_program_id is
  'Scouting only: seat one''s school when the directory holds it.';
comment on column public.matches.player1_school is
  'Scouting only: seat one''s school as typed, when the directory does not hold it.';
