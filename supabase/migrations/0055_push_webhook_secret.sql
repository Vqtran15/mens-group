-- The push edge functions are invoked with the project's public anon key,
-- which anyone can read from the web app - so anyone could replay a real
-- chat message / reaction id at them (or hit the meeting reminder
-- repeatedly) and spam a group with duplicate notifications. Every caller
-- now also sends an x-webhook-secret header, read at call time from
-- Supabase Vault so the secret itself never lives in this repo. The
-- functions check it once PUSH_WEBHOOK_SECRET is set on them (see
-- supabase/functions/_shared/webhookAuth.ts).
--
-- Prerequisite (run once, before this migration, in the SQL editor - use
-- the same value you later set as the PUSH_WEBHOOK_SECRET function secret):
--   select vault.create_secret('<long random value>', 'push_webhook_secret');
--
-- If the Vault secret is missing, the header is sent empty: notifications
-- keep working until the functions start enforcing, then get rejected -
-- so create the secret first.

create or replace function public.push_webhook_secret()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select decrypted_secret from vault.decrypted_secrets where name = 'push_webhook_secret' limit 1),
    ''
  );
$$;

-- Only the trigger functions and cron (which run as the definer/postgres)
-- need this - never expose it to API callers.
revoke all on function public.push_webhook_secret() from public, anon, authenticated;

create or replace function public.notify_new_chat_message()
returns trigger as $$
begin
  perform net.http_post(
    url := 'https://ycjgfmdaecufftqzfmqj.supabase.co/functions/v1/send-chat-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InljamdmbWRhZWN1ZmZ0cXpmbXFqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMwNDE0NjUsImV4cCI6MjA5ODYxNzQ2NX0.x_fTP2gyuXznuzPEtj65ttZr0OJPHcL60QuULTNNFZY',
      'x-webhook-secret', public.push_webhook_secret()
    ),
    body := jsonb_build_object('record', row_to_json(new)),
    timeout_milliseconds := 15000
  );
  return new;
end;
$$ language plpgsql security definer set search_path = public;

create or replace function public.notify_new_reaction()
returns trigger as $$
begin
  perform net.http_post(
    url := 'https://ycjgfmdaecufftqzfmqj.supabase.co/functions/v1/send-reaction-push',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InljamdmbWRhZWN1ZmZ0cXpmbXFqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMwNDE0NjUsImV4cCI6MjA5ODYxNzQ2NX0.x_fTP2gyuXznuzPEtj65ttZr0OJPHcL60QuULTNNFZY',
      'x-webhook-secret', public.push_webhook_secret()
    ),
    body := jsonb_build_object('record', row_to_json(new)),
    timeout_milliseconds := 15000
  );
  return new;
end;
$$ language plpgsql security definer set search_path = public;

-- cron.schedule with an existing job name replaces that job's command.
select cron.schedule(
  'meeting-reminder-hourly',
  '0 * * * *',
  $$
  select net.http_post(
    url := 'https://ycjgfmdaecufftqzfmqj.supabase.co/functions/v1/send-meeting-reminder',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'Authorization', 'Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6InljamdmbWRhZWN1ZmZ0cXpmbXFqIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODMwNDE0NjUsImV4cCI6MjA5ODYxNzQ2NX0.x_fTP2gyuXznuzPEtj65ttZr0OJPHcL60QuULTNNFZY',
      'x-webhook-secret', public.push_webhook_secret()
    ),
    timeout_milliseconds := 15000
  );
  $$
);
