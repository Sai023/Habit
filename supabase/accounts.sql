-- Goal Buddy — Google sign-in: which Google account is which member of which room.
--
-- RUN THIS ONCE, by hand, in the Supabase dashboard: SQL Editor -> paste -> Run. Nothing in the app
-- runs it. Run it BEFORE turning GOOGLE_SIGN_IN on in js/config.js, and read the "Dashboard steps"
-- block at the bottom first: the SQL alone does not make a button work.
--
-- Same project and same house rules as schema.sql (Passport's project, the events table, the two
-- anon RPCs). Nothing here touches any of that: events are still written and read with the room
-- code, exactly as before. This only adds a small table that answers one question for somebody who
-- has just signed in with Google on a phone that knows nothing: "who am I, and which room am I in?"
--
-- ---- What it is, and what it is NOT ----
--
-- It is a lookup that survives a reinstall. Before it, a person was whatever member id their phone
-- happened to mint, so a reinstall, a second phone, or a browser plus the Pause shell each made a new
-- person (Ivan had three). Now the member id lives on the server, under their Google account, and a
-- new phone asks for it.
--
-- It is NOT authorization for the room. push_events / pull_events are untouched: knowing the room
-- code is still the whole key, and nothing checks that an event's `author` is the caller. A signed-in
-- friend can still write as another member, exactly as a code holder always could. See the SECURITY
-- NOTE in schema.sql. Closing that is a separate piece of work and this file deliberately does not
-- pretend to.
--
-- ---- Who can call what ----
--
-- The table has RLS on and no policies, so no role can read or write it directly. The three
-- functions below are SECURITY DEFINER and read the caller's identity from their own JWT with
-- auth.uid(); they are granted to `authenticated` (somebody who has signed in) and revoked from
-- `anon` (the publishable key alone). Without a Google sign-in these cannot be called at all.
--
-- A person only ever sees or changes THEIR OWN row: there is no function that takes a user id.

create table if not exists public.habit_accounts (
  user_id    uuid primary key references auth.users (id) on delete cascade,
  trip_code  text not null,          -- the room (HABIT-XXXXXX)
  member_id  text not null,          -- who they are inside it
  name       text not null default '',
  linked_at  timestamptz not null default now()
);

-- One member id in one room belongs to at most one Google account. This is what stops a second
-- Google account from walking off with somebody who is already linked.
create unique index if not exists habit_accounts_member_uidx
  on public.habit_accounts (trip_code, member_id);

alter table public.habit_accounts enable row level security;
-- (Intentionally no policies: direct REST access is denied to every role. Use the functions.)

-- ---- Read: my own row -----------------------------------------------------------
create or replace function public.habit_account_get()
returns table (trip_code text, member_id text, name text)
language sql
security definer
set search_path = public
as $$
  select a.trip_code, a.member_id, a.name
  from public.habit_accounts a
  where a.user_id = auth.uid();
$$;

-- ---- Write: link my Google account to a member --------------------------------
-- Returns 'linked' or 'taken'. 'taken' means a DIFFERENT Google account already holds this member in
-- this room, so the caller must not be told they are that person. Linking again with a different
-- member or room is allowed and simply moves the caller's own row (the repair after a merge).
create or replace function public.habit_account_link(p_trip_code text, p_member_id text, p_name text)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  me uuid := auth.uid();
begin
  if me is null then
    raise exception 'not signed in' using errcode = '28000';
  end if;
  -- Shape checks only. The room code is the capability and is not verified here, the same as in
  -- push_events; these just keep the table from being used to store arbitrary text.
  if p_trip_code is null or p_trip_code !~ '^HABIT-[A-Z0-9]{6}$' then
    raise exception 'bad room code' using errcode = '22023';
  end if;
  if p_member_id is null or length(p_member_id) not between 8 and 64 then
    raise exception 'bad member id' using errcode = '22023';
  end if;

  if exists (
    select 1 from public.habit_accounts a
    where a.trip_code = p_trip_code and a.member_id = p_member_id and a.user_id <> me
  ) then
    return 'taken';
  end if;

  insert into public.habit_accounts (user_id, trip_code, member_id, name)
  values (me, p_trip_code, p_member_id, left(coalesce(p_name, ''), 80))
  on conflict (user_id) do update
    set trip_code = excluded.trip_code,
        member_id = excluded.member_id,
        name      = excluded.name,
        linked_at = now();
  return 'linked';
exception
  -- Two phones linking the same member at the same instant: the unique index decides, loser is 'taken'.
  when unique_violation then
    return 'taken';
end;
$$;

-- ---- Write: forget the link ---------------------------------------------------
-- Removes only the caller's own row. The member, their events and the room are untouched.
create or replace function public.habit_account_unlink()
returns void
language sql
security definer
set search_path = public
as $$
  delete from public.habit_accounts where user_id = auth.uid();
$$;

-- ---- Grants: signed-in only ---------------------------------------------------
revoke all on function public.habit_account_get()  from public, anon;
revoke all on function public.habit_account_link(text, text, text) from public, anon;
revoke all on function public.habit_account_unlink() from public, anon;
grant execute on function public.habit_account_get()  to authenticated;
grant execute on function public.habit_account_link(text, text, text) to authenticated;
grant execute on function public.habit_account_unlink() to authenticated;

-- ============================================================================
-- Dashboard steps (all manual, none of them done by this file)
-- ============================================================================
--
-- 1. Google Cloud Console -> APIs & Services -> Credentials -> Create credentials -> OAuth client ID.
--    * Application type: Web application.
--    * Authorized redirect URI: https://yoydjgkvumxbaxzfbwvp.supabase.co/auth/v1/callback
--    * Configure the consent screen first if asked (app name "Goal Buddy"; scopes email, profile,
--      openid only). While it is in "Testing", add each friend's Gmail address as a test user, or
--      press "Publish app" so anyone can sign in.
--    Copy the Client ID and Client secret.
--
-- 2. Supabase -> Authentication -> Sign In / Providers -> Google: switch on, paste the Client ID and
--    secret, save. Nothing else is needed for Pause: it signs in through the phone's browser with
--    this same web client, so there is no Android client to make.
--
-- 3. Supabase -> Authentication -> URL Configuration:
--    * Site URL: https://habit-six-inky.vercel.app
--    * Redirect URLs: add  com.pause.breathe://auth  for Pause. It is the link the phone's browser
--      uses to come back to the app; without it Supabase falls back to the Site URL and the browser
--      stays on the web page. (The website's own address needs no entry: Supabase always allows the
--      Site URL's own address. Add http://localhost:5173/ if you want to try it from the dev server.)
--      ONE ADDRESS PER "Add URL", typed or pasted alone. The box is one line, so two addresses pasted
--      together are joined into one wrong one (https://habit-six-inky.vercel.app/com.pause.breathe://auth),
--      which looks right in the list and matches nothing. After saving, run
--      node scripts/check-signin-setup.mjs: it says whether Pause's address is really allowed.
--
-- 4. Only then set GOOGLE_SIGN_IN = true in js/config.js and ship. Until it is true the app shows no
--    Google button and behaves exactly as before.
--
-- Passport shares this Supabase project. Its schema.sql is canonical for the events table; this file
-- is Habit's own and adds nothing Passport reads. Mirror it into the Passport repo's supabase/ folder
-- if you keep a full copy of the project's DDL there.
