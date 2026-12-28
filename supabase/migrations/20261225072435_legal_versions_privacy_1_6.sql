-- Legal versions: Privacy 1.6 and Guardian Terms 1.3 (advantage-landing,
-- 2026-11-17). Both now say that contractors working for us under
-- confidentiality obligations may look at a match and its video. The Terms and
-- Conditions stay at 2.1. Every account sees the "Our terms have changed"
-- screen once.
--
-- Mirrors `LEGAL_VERSIONS` in src/lib/legal/versions.ts.
--
-- Applied live 2026-12-25 as version 20261225072435, BEFORE the deploy that ships
-- that constant. Until now the database took exactly one version, so a bump on
-- either side first left accounts on a terms screen whose answer was refused.
-- From here it also takes the version before the current one:
--
--   * applied ahead of the deploy, the running app still records 1.5 and 1.2,
--     and nobody notices;
--   * after the deploy those rows are an older version, so each account is
--     asked once;
--   * a rollback of the code goes on recording 1.5 and 1.2.
--
-- A row at the previous version still counts as no acceptance: the app reads
-- `LEGAL_VERSIONS` alone (`readMissingLegalDocuments`).

create or replace function public.current_legal_version(p_document text)
returns text
language sql
immutable
parallel safe
set search_path = ''
as $$
  select case p_document
    when 'terms' then '2.1'
    when 'privacy' then '1.6'
    when 'guardian' then '1.3'
  end;
$$;

-- ── What may be recorded ────────────────────────────────────────────────────
--
-- The current version, or the one a running app may still be showing: only the
-- documents this file changes. At the next bump, name that bump's own here.

create or replace function public.legal_version_accepted(
  p_document text,
  p_version text
)
returns boolean
language sql
immutable
parallel safe
set search_path = ''
as $$
  select coalesce(
    p_version = public.current_legal_version(p_document)
    or p_version = case p_document
      when 'privacy' then '1.5'
      when 'guardian' then '1.2'
    end,
    false
  );
$$;

comment on function public.legal_version_accepted(text, text) is
  'Whether an acceptance of this version may be recorded: the current one or '
  'the one before it, so a deploy and its migration need not land together. '
  'Only the current version counts as agreed (LEGAL_VERSIONS in the app).';

revoke execute on function public.legal_version_accepted(text, text)
  from public, anon;
grant execute on function public.legal_version_accepted(text, text)
  to authenticated, service_role;

alter policy "Users insert their own current acceptance"
  on public.legal_acceptances
  with check (
    user_id = (select auth.uid())
    and public.legal_version_accepted(document, version)
  );

-- ── Sign-up consent ─────────────────────────────────────────────────────────
--
-- The same rule for the versions the sign-up form sends. The rest of the body
-- is unchanged from the live definition (read 2026-12-25).

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_full_name text;
  v_first     text;
  v_last      text;
begin
  -- Google hands us full_name/name; email signups have neither. Split on the
  -- first space so "Ana Maria Vasquez" keeps "Maria Vasquez" as the surname.
  v_full_name := nullif(trim(coalesce(
    new.raw_user_meta_data ->> 'full_name',
    new.raw_user_meta_data ->> 'name',
    ''
  )), '');

  if v_full_name is not null then
    v_first := split_part(v_full_name, ' ', 1);
    v_last  := nullif(trim(substr(v_full_name, length(v_first) + 1)), '');
  end if;

  insert into public.users (id, email, first_name, last_name)
  values (new.id, new.email, v_first, v_last)
  on conflict (id) do nothing;

  -- Its own block, so a failed consent row never takes the profile row with
  -- it: the terms screen asks again, and nothing else is lost.
  begin
    insert into public.legal_acceptances (user_id, document, version)
    select new.id, d.document, d.version
    from (values
      ('terms', new.raw_user_meta_data ->> 'legal_terms_version'),
      ('privacy', new.raw_user_meta_data ->> 'legal_privacy_version')
    ) as d (document, version)
    where public.legal_version_accepted(d.document, d.version);
  exception
    when others then
      raise warning 'handle_new_user could not record consent for %: %',
        new.id, sqlerrm;
  end;

  return new;
exception
  when others then
    -- A raise here would abort the signup itself, so a profile that cannot be
    -- written must never cost the user their account. The row is recoverable;
    -- the failed signup is not.
    raise warning 'handle_new_user failed for %: %', new.id, sqlerrm;
    return new;
end;
$function$;
