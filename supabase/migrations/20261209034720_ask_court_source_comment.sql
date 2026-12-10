-- court_source's comments, after 20261209034702 put the bounce first.
--
-- ask.points.court_source said the bounce was read "when the contact is
-- missing or on the centre mark". It is now the other way round. The text is
-- what Ask's schema (src/lib/services/ask/schema.ts) shows a model, and
-- tests/ask-prompt.spec.ts holds the two equal.
--
-- Applied to the live database on 2026-12-08 as version 20261209034720
-- (`ask_court_source_comment`) through the Supabase MCP.

comment on column ask.points.court_source is
  'What decided court: landing (where a serve that landed in bounced), contact (where the server struck the serve, when no such bounce is measured or it is on the centre line) or score (the point score''s parity, or the point''s place in its game, when the serve has no position). For auditing court; never needed to count by it.';

comment on column public.ask_point_facts.court_source is
  'What decided court: landing (where a serve that landed in bounced), contact (where the server struck it) or score (the point score, or the point''s place in its game).';
