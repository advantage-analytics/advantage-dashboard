-- A scouting seat moved to another school is somebody else
--
-- A scouted player is a name AT A SCHOOL (`record_scouted_player`), but
-- `matches_release_renamed_scouted_seat` watched the names alone. Seat two's
-- school can be edited too, and a seat kept on the old school's player files
-- the film on the wrong profile. The match route re-records the seat; this
-- covers every other writer (the MCP connector's update_match, SQL).
--
-- Only a move TO a school releases the seat. A school going to null is also
-- what deleting the program does (`on delete set null`, which nulls the
-- scouted player's own school the same way), and that is the same person.
-- A write that sets a different id in the same statement is believed. Seat
-- one's school is written by the upload alone; it is watched all the same.

create or replace function public.matches_release_renamed_scouted_seat()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.scouted_player1_id is not null
     and new.scouted_player1_id is not distinct from old.scouted_player1_id
     and (
       lower(btrim(regexp_replace(translate(coalesce(new.player1_name, ''), chr(160), ' '), '\s+', ' ', 'g')))
         is distinct from
         lower(btrim(regexp_replace(translate(coalesce(old.player1_name, ''), chr(160), ' '), '\s+', ' ', 'g')))
       or (
         new.player1_program_id is not null
         and new.player1_program_id is distinct from old.player1_program_id
       )
       or (
         new.player1_school is not null
         and lower(btrim(regexp_replace(new.player1_school, '\s+', ' ', 'g')))
           is distinct from
           lower(btrim(regexp_replace(old.player1_school, '\s+', ' ', 'g')))
       )
     )
  then
    new.scouted_player1_id := null;
  end if;
  if new.scouted_player2_id is not null
     and new.scouted_player2_id is not distinct from old.scouted_player2_id
     and (
       lower(btrim(regexp_replace(translate(coalesce(new.player2_name, ''), chr(160), ' '), '\s+', ' ', 'g')))
         is distinct from
         lower(btrim(regexp_replace(translate(coalesce(old.player2_name, ''), chr(160), ' '), '\s+', ' ', 'g')))
       or (
         new.opponent_program_id is not null
         and new.opponent_program_id is distinct from old.opponent_program_id
       )
       or (
         new.opponent_school is not null
         and lower(btrim(regexp_replace(new.opponent_school, '\s+', ' ', 'g')))
           is distinct from
           lower(btrim(regexp_replace(old.opponent_school, '\s+', ' ', 'g')))
       )
     )
  then
    new.scouted_player2_id := null;
  end if;
  return new;
end;
$$;

comment on function public.matches_release_renamed_scouted_seat() is
  'Clears a scouting seat''s scouted_players id when that seat''s name changes to a different name, or its school to a different school, and the id was not set in the same write.';

revoke all on function public.matches_release_renamed_scouted_seat()
  from public, anon, authenticated;

create or replace trigger matches_release_renamed_scouted_seat
  before update of player1_name, player2_name,
    player1_program_id, player1_school, opponent_program_id, opponent_school
  on public.matches
  for each row execute function public.matches_release_renamed_scouted_seat();
