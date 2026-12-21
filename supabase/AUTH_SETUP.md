# Real Auth, Email Code (OTP), and Cloud Word Database Setup

Follow these steps on your Supabase project **Deck code** (`nrjbgsghxqkugivppmrd`) to enable every feature end-to-end.

## 1. Database tables & private Word export bucket (Deployed)

Already pushed via `supabase db push` from [`supabase/migrations/20261221000000_real_auth_and_users_db.sql`](./migrations/20261221000000_real_auth_and_users_db.sql).

This creates:

- `public.user_profiles` — master table of all users (`email`, `display_name`, `auth_provider`, `onboarding_completed`, `login_count`, `first_seen_at`, `last_login_at`).
- `public.login_events` — every single login stored simply (`user_id`, `email`, `login_method`, `provider`, `platform`, `app_version`, `logged_in_at`).
- `public.onboarding_responses` — every onboarding form submission (`username`, `use_case`, `custom_use_case`, `used_ai_before`, `ai_tools`, `other_ai_tools`, `theme`, `font`, `completed_at`).
- Automatic Postgres triggers keeping `user_profiles` synced on every signup, login, and form save.
- Private Storage bucket **`user-exports`** (not publicly readable).

## 2. Enable real Gmail / Email 6-digit login codes (Brevo — Zero SMTP)

No Gmail App Password or SMTP form required! Von sends 6-digit codes via the `email-otp` Edge Function using **Brevo's free HTTPS API** (300 emails/day free, sends to any Gmail address):

1. Sign up free at https://www.brevo.com and verify your sender email once (**Senders & IP → Senders**).
2. Create an API key under **SMTP & API → API Keys → Generate a new API key**.
3. Save the two secrets in Supabase:

```bash
npx supabase secrets set BREVO_API_KEY="xkeysib-..." BREVO_SENDER_EMAIL="you@gmail.com" BREVO_SENDER_NAME="Von"
```

_(The `email-otp` function and `public.email_otp_codes` table are already deployed on `nrjbgsghxqkugivppmrd`.)_

## 3. Cloud Word (`.docx`) sync function (Deployed)

Already deployed as `sync-users-docx` on `nrjbgsghxqkugivppmrd`:

```bash
npx supabase functions deploy sync-users-docx --no-verify-jwt --use-api
```

Once deployed:

- Every login (Email Code, Password, Signup, Google OAuth) and every onboarding form submission updates **`user-exports/von-users-database.docx`** in your private **Supabase Storage → user-exports** bucket.
- You (as the project admin) can download the live Word file anytime from **Supabase Dashboard → Storage → `user-exports` → `von-users-database.docx`**.
- The Edge Function keeps `SUPABASE_SERVICE_ROLE_KEY` strictly on the server so regular users can never read other users' data.
