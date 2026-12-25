# Von Supabase Setup

Project: **Von** (`nrjbgsghxqkugivppmrd`, org `von`, region `ap-south-1`).

## Auth Flow

- **Returning email user with a password**: `email-otp/send` checks `public.auth_email_has_password(p_email)` (`service_role` only). No email is sent — the app asks for their password directly (with a **"Forgot password? Email me a code"** recovery button).
- **New email user (or passwordless account)**: `email-otp/send` emails a 6-digit code via Brevo's HTTPS API (`BREVO_API_KEY`, `BREVO_SENDER_EMAIL`, `BREVO_SENDER_NAME`). After verifying the code, they can create a password (or click **Skip for now**).
- **Google OAuth**: handled directly by Supabase Auth — creates the account on first login and signs straight in on returning logins.
- **Anonymous sign-ins**: disabled (signing in is required for Von and Connectors).

## Security Note on Accounts & Passwords

- Passwords are stored **hashed only** by Supabase Auth in `auth.users` — never in plaintext files.
- Account profiles (`user_id`, `email`, `display_name`, `auth_provider`, `onboarding_completed`, `login_count`, `first_seen_at`, `last_login_at`) are stored in `public.user_profiles` and can be exported as CSV anytime from **Supabase Dashboard → Table Editor**.

## Composio Proxy

- Handled by [`composio-proxy`](./functions/composio-proxy/index.ts).
- Keeps `COMPOSIO_API_KEY` on the server, verifies the user's Supabase JWT, rejects anonymous users, and forces `user_id = user.id` on connected accounts and tool executions.

## Deploy Commands

```bash
npx supabase db push
npx supabase functions deploy email-otp --no-verify-jwt --use-api
npx supabase functions deploy composio-proxy --no-verify-jwt --use-api
```
