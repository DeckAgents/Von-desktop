-- Check whether a non-anonymous auth user already has a password set.
-- Uses parameter name p_email to stay compatible with the existing function signature.
-- Restricted strictly to service_role (Edge Functions only).

create or replace function public.auth_email_has_password(p_email text)
returns boolean
language sql
security definer
set search_path = public, auth
as $$
  select exists (
    select 1
    from auth.users u
    where lower(u.email) = lower(trim(p_email))
      and coalesce(u.is_anonymous, false) = false
      and (
        coalesce(u.raw_user_meta_data ->> 'has_password', '') = 'true'
        or nullif(u.encrypted_password, '') is not null
      )
  );
$$;

revoke all on function public.auth_email_has_password(text) from public, anon, authenticated;
grant execute on function public.auth_email_has_password(text) to service_role;
