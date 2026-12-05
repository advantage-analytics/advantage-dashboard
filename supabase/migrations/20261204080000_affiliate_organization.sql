-- Affiliate program, T8: the organisation an affiliate is known by.
--
-- Admin › Affiliates names each coach or creator with their type and where
-- they come from — "Coach · Rivera Tennis Academy", "Creator · YouTube"
-- (boards 5a and 5b, docs/plans/affiliate-canvas/AdminList.html). Optional;
-- the New affiliate form (T17) and pay editing leave it null when unknown.
-- No grant changes: `affiliates` is admin-written only.

alter table public.affiliates
  add column organization text
    check (organization is null or char_length(organization) between 1 and 120);

comment on column public.affiliates.organization is
  'Where the affiliate comes from, as Admin › Affiliates prints it: an academy, a club, a channel.';
