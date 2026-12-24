-- When a match was added. A video upload is dated by its first
-- `processing_jobs` row; a SwingVision import has no job, so nothing recorded
-- when it arrived and the Matches list's New view could not show it.
--
-- Two statements on purpose: a default given with ADD COLUMN would stamp every
-- existing match with today. Those stay null, meaning "not recorded".
set local lock_timeout = '5s';

alter table public.matches add column added_at timestamptz;
alter table public.matches alter column added_at set default now();

comment on column public.matches.added_at is
  'When the row was created; null for matches older than this column. Not the day it was played (that is date).';
