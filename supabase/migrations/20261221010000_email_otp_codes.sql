-- Secure hashed storage for Brevo-backed 6-digit email OTP verification codes.
-- RLS is enabled with NO anon/authenticated policies, so only service_role (Edge Functions)
-- can read or write these rows.

create table if not exists public.email_otp_codes (
  email text primary key,
  code_hash text not null,
  salt text not null,
  attempts integer not null default 0,
  send_count integer not null default 1,
  last_sent_at timestamptz not null default now(),
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_email_otp_codes_expires_at
  on public.email_otp_codes (expires_at);

alter table public.email_otp_codes enable row level security;
