-- Send the "shared a playlist" email. APPLY AFTER the route is live
-- (/api/cron/shared-playlist-mail): before that every tick with someone to
-- email would call a page that does not exist.
--
-- Every five minutes, and only when shared_playlist_mail_due() has a row, so an
-- idle tick costs no function call (20261123025339_gate_cron_http_on_pending_work).
--
-- Rollback: select cron.unschedule('shared-playlist-mail');

select cron.schedule(
  'shared-playlist-mail',
  '*/5 * * * *',
  $job$
    select net.http_get(
      url := 'https://app.advantage-analytics.com/api/cron/shared-playlist-mail',
      headers := jsonb_build_object(
        'Authorization', 'Bearer ' || secret.decrypted_secret
      ),
      timeout_milliseconds := 30000
    )
    from vault.decrypted_secrets as secret
    where secret.name = 'cron_secret'
      and exists (select 1 from public.shared_playlist_mail_due());
  $job$
);
