-- Real authentication, login history, onboarding form responses, and private Word export bucket.
-- Run this SQL in Supabase Dashboard -> SQL Editor (or via `supabase db push`).

create extension if not exists pgcrypto;

-- 1. Master user directory (one row per user).
create table if not exists public.user_profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  display_name text,
  avatar_url text,
  auth_provider text,
  onboarding_completed boolean not null default false,
  login_count integer not null default 0,
  first_seen_at timestamptz not null default now(),
  last_login_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.user_profiles enable row level security;

drop policy if exists "Users can read own profile" on public.user_profiles;
create policy "Users can read own profile"
  on public.user_profiles
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own profile" on public.user_profiles;
create policy "Users can insert own profile"
  on public.user_profiles
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own profile" on public.user_profiles;
create policy "Users can update own profile"
  on public.user_profiles
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 2. Simple append-only login history (every single login stored here).
create table if not exists public.login_events (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  email text,
  display_name text,
  login_method text not null check (login_method in ('password', 'signup', 'email_otp', 'google_oauth')),
  provider text,
  platform text,
  app_version text,
  logged_in_at timestamptz not null default now()
);

create index if not exists idx_login_events_user_time
  on public.login_events (user_id, logged_in_at desc);

create index if not exists idx_login_events_time
  on public.login_events (logged_in_at desc);

alter table public.login_events enable row level security;

drop policy if exists "Users can insert own login events" on public.login_events;
create policy "Users can insert own login events"
  on public.login_events
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can read own login events" on public.login_events;
create policy "Users can read own login events"
  on public.login_events
  for select
  to authenticated
  using (auth.uid() = user_id);

-- 3. Onboarding form responses (one row per user, upserted on completion).
create table if not exists public.onboarding_responses (
  user_id uuid primary key references auth.users(id) on delete cascade,
  email text,
  username text not null,
  use_case text not null,
  custom_use_case text,
  used_ai_before boolean not null default false,
  ai_tools text[] not null default '{}',
  other_ai_tools text,
  theme text,
  font text,
  completed_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

alter table public.onboarding_responses enable row level security;

drop policy if exists "Users can read own onboarding response" on public.onboarding_responses;
create policy "Users can read own onboarding response"
  on public.onboarding_responses
  for select
  to authenticated
  using (auth.uid() = user_id);

drop policy if exists "Users can insert own onboarding response" on public.onboarding_responses;
create policy "Users can insert own onboarding response"
  on public.onboarding_responses
  for insert
  to authenticated
  with check (auth.uid() = user_id);

drop policy if exists "Users can update own onboarding response" on public.onboarding_responses;
create policy "Users can update own onboarding response"
  on public.onboarding_responses
  for update
  to authenticated
  using (auth.uid() = user_id)
  with check (auth.uid() = user_id);

-- 4. Keep user_profiles automatically synced on signup, login, and onboarding completion.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Skip anonymous users so user_profiles stays clean.
  if coalesce(new.is_anonymous, false) then
    return new;
  end if;

  insert into public.user_profiles (
    user_id,
    email,
    display_name,
    avatar_url,
    auth_provider,
    first_seen_at,
    last_login_at,
    updated_at
  )
  values (
    new.id,
    new.email,
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'full_name'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'name'), '')
    ),
    coalesce(
      nullif(trim(new.raw_user_meta_data ->> 'avatar_url'), ''),
      nullif(trim(new.raw_user_meta_data ->> 'picture'), '')
    ),
    coalesce(new.raw_app_meta_data ->> 'provider', 'email'),
    coalesce(new.created_at, now()),
    now(),
    now()
  )
  on conflict (user_id) do update
    set email = coalesce(excluded.email, public.user_profiles.email),
        display_name = coalesce(public.user_profiles.display_name, excluded.display_name),
        avatar_url = coalesce(excluded.avatar_url, public.user_profiles.avatar_url),
        auth_provider = coalesce(excluded.auth_provider, public.user_profiles.auth_provider),
        updated_at = now();

  return new;
end;
$$;

drop trigger if exists on_auth_user_created_profile on auth.users;
create trigger on_auth_user_created_profile
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

create or replace function public.handle_login_event_inserted()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.user_profiles (
    user_id,
    email,
    display_name,
    auth_provider,
    login_count,
    first_seen_at,
    last_login_at,
    updated_at
  )
  values (
    new.user_id,
    new.email,
    new.display_name,
    coalesce(new.provider, new.login_method),
    1,
    new.logged_in_at,
    new.logged_in_at,
    now()
  )
  on conflict (user_id) do update
    set email = coalesce(excluded.email, public.user_profiles.email),
        display_name = coalesce(excluded.display_name, public.user_profiles.display_name),
        auth_provider = coalesce(excluded.auth_provider, public.user_profiles.auth_provider),
        login_count = public.user_profiles.login_count + 1,
        last_login_at = greatest(public.user_profiles.last_login_at, excluded.last_login_at),
        updated_at = now();

  return new;
end;
$$;

drop trigger if exists on_login_event_inserted on public.login_events;
create trigger on_login_event_inserted
  after insert on public.login_events
  for each row execute function public.handle_login_event_inserted();

create or replace function public.handle_onboarding_response_saved()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.user_profiles (
    user_id,
    email,
    display_name,
    onboarding_completed,
    first_seen_at,
    last_login_at,
    updated_at
  )
  values (
    new.user_id,
    new.email,
    new.username,
    true,
    now(),
    now(),
    now()
  )
  on conflict (user_id) do update
    set email = coalesce(excluded.email, public.user_profiles.email),
        display_name = excluded.display_name,
        onboarding_completed = true,
        updated_at = now();

  return new;
end;
$$;

drop trigger if exists on_onboarding_response_saved on public.onboarding_responses;
create trigger on_onboarding_response_saved
  after insert or update on public.onboarding_responses
  for each row execute function public.handle_onboarding_response_saved();

-- Backfill existing non-anonymous auth users into user_profiles.
insert into public.user_profiles (
  user_id,
  email,
  display_name,
  avatar_url,
  auth_provider,
  onboarding_completed,
  first_seen_at,
  last_login_at,
  updated_at
)
select
  u.id,
  u.email,
  coalesce(
    nullif(trim(u.raw_user_meta_data ->> 'full_name'), ''),
    nullif(trim(u.raw_user_meta_data ->> 'name'), '')
  ),
  coalesce(
    nullif(trim(u.raw_user_meta_data ->> 'avatar_url'), ''),
    nullif(trim(u.raw_user_meta_data ->> 'picture'), '')
  ),
  coalesce(u.raw_app_meta_data ->> 'provider', 'email'),
  (u.raw_user_meta_data ? 'onboarding'),
  coalesce(u.created_at, now()),
  coalesce(u.last_sign_in_at, u.created_at, now()),
  now()
from auth.users u
where coalesce(u.is_anonymous, false) = false
on conflict (user_id) do nothing;

-- 5. Private Supabase Storage bucket for the cloud Word (.docx) user database export.
-- Public is FALSE and no client read policies are added, so only the Edge Function
-- (service_role) and the project admin in Supabase Dashboard can access the file.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'user-exports',
  'user-exports',
  false,
  52428800,
  array['application/vnd.openxmlformats-officedocument.wordprocessingml.document']
)
on conflict (id) do update
  set public = false;
