const OTP_TTL_MS = 10 * 60 * 1000;
const RESEND_COOLDOWN_MS = 30 * 1000;
const MAX_VERIFY_ATTEMPTS = 5;
const BREVO_ENDPOINT = "https://api.brevo.com/v3/smtp/email";

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers": "authorization, x-client-info, apikey, content-type",
  "access-control-allow-methods": "POST, OPTIONS",
};

interface OtpRow {
  readonly email: string;
  readonly code_hash: string;
  readonly salt: string;
  readonly attempts: number;
  readonly send_count: number;
  readonly last_sent_at: string;
  readonly expires_at: string;
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...CORS_HEADERS,
      "content-type": "application/json",
    },
  });
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function generateSixDigitCode(): string {
  const arr = new Uint32Array(1);
  crypto.getRandomValues(arr);
  return String(arr[0]! % 1_000_000).padStart(6, "0");
}

function generateSalt(): string {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

async function hashCode(email: string, code: string, salt: string): Promise<string> {
  const data = new TextEncoder().encode(`${email}:${code}:${salt}`);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

function timingSafeEqualHex(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}

const EMAIL_ORB_BG_URL =
  "https://nrjbgsghxqkugivppmrd.supabase.co/storage/v1/object/public/email-assets/von-orb-bg-light.jpg";
const EMAIL_LOGO_URL =
  "https://nrjbgsghxqkugivppmrd.supabase.co/storage/v1/object/public/email-assets/von-logo-transparent.png";

function buildOtpEmailHtml(code: string, toEmail: string): string {
  const safeEmail = escapeHtml(toEmail);
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <meta name="color-scheme" content="light" />
    <meta name="supported-color-schemes" content="light" />
    <title>Your Von sign-in code</title>
  </head>
  <body bgcolor="#d6d9de" style="margin:0;padding:0;background-color:#d6d9de;color:#111113;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased;">
    <div style="display:none;max-height:0;overflow:hidden;opacity:0;mso-hide:all;">Your Von sign-in code is ${code}. It expires in 10 minutes.</div>
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#d6d9de" background="${EMAIL_ORB_BG_URL}" style="width:100%;background-color:#d6d9de;background-image:url('${EMAIL_ORB_BG_URL}');background-size:cover;background-position:center center;background-repeat:no-repeat;">
      <tr>
        <td align="center" style="padding:54px 20px 46px;">
          <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:400px;width:100%;margin:0 auto;">
            <tr>
              <td align="center" style="padding-bottom:22px;">
                <table role="presentation" cellspacing="0" cellpadding="0" border="0" style="margin:0 auto;">
                  <tr>
                    <td valign="middle" style="padding-right:9px;font-family:'Source Serif 4','Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif;font-size:23px;font-weight:400;line-height:1;letter-spacing:-0.025em;color:#111113;">Von</td>
                    <td valign="middle" style="line-height:0;"><img src="${EMAIL_LOGO_URL}" alt="Von logo" width="22" height="22" style="display:block;width:22px;height:22px;border:0;" /></td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td bgcolor="#ffffff" style="background-color:#ffffff;background:rgba(255,255,255,0.80);border:1px solid rgba(0,0,0,0.10);border-radius:16px;padding:36px 32px 32px;box-shadow:0 22px 54px -20px rgba(15,20,30,0.24),0 1px 0 rgba(255,255,255,0.92) inset;backdrop-filter:blur(14px);-webkit-backdrop-filter:blur(14px);">
                <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0">
                  <tr>
                    <td style="font-family:'Source Serif 4','Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif;font-size:32px;font-weight:300;line-height:1.08;letter-spacing:-0.024em;color:#111113;padding-bottom:10px;">
                      Enter code
                    </td>
                  </tr>
                  <tr>
                    <td style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif;font-size:13px;line-height:1.55;color:#55565d;padding-bottom:26px;">
                      Use this 6-digit verification code to sign in to Von for <span style="color:#111113;font-weight:500;">${safeEmail}</span>.
                    </td>
                  </tr>
                  <tr>
                    <td style="padding-bottom:20px;">
                      <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" bgcolor="#ffffff" style="background-color:#ffffff;background:rgba(255,255,255,0.72);border:1px solid rgba(0,0,0,0.12);border-radius:10px;">
                        <tr>
                          <td align="center" style="padding:18px 16px 18px 26px;font-family:'JetBrains Mono',ui-monospace,'SF Mono','SFMono-Regular',Menlo,Consolas,monospace;font-size:28px;font-weight:500;letter-spacing:10px;color:#111113;font-variant-numeric:tabular-nums;">
                            ${code}
                          </td>
                        </tr>
                      </table>
                    </td>
                  </tr>
                  <tr>
                    <td style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#676870;padding-bottom:22px;">
                      This code expires in <span style="color:#111113;font-weight:500;">10 minutes</span>. For your security, don&rsquo;t share it with anyone.
                    </td>
                  </tr>
                  <tr>
                    <td style="border-top:1px solid rgba(0,0,0,0.08);padding-top:18px;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Inter,Helvetica,Arial,sans-serif;font-size:12px;line-height:1.5;color:#7b7c84;">
                      Didn&rsquo;t request this email? You can safely ignore it &mdash; no changes were made to your account.
                    </td>
                  </tr>
                </table>
              </td>
            </tr>
            <tr>
              <td align="center" style="padding-top:24px;font-family:'Source Serif 4','Iowan Old Style','Palatino Linotype',Palatino,Georgia,serif;font-size:13px;font-weight:400;letter-spacing:-0.01em;color:rgba(17,17,19,0.62);">
                Build with clarity, not clutter.
              </td>
            </tr>
          </table>
        </td>
      </tr>
    </table>
  </body>
</html>`;
}

async function parseJsonBody(req: Request): Promise<Record<string, unknown> | null> {
  try {
    const parsed = await req.json();
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
    return null;
  } catch {
    return null;
  }
}

async function checkEmailHasPassword(
  supabaseUrl: string,
  serviceRoleKey: string,
  email: string,
): Promise<boolean> {
  const res = await fetch(`${supabaseUrl}/rest/v1/rpc/auth_email_has_password`, {
    method: "POST",
    headers: {
      apikey: serviceRoleKey,
      authorization: `Bearer ${serviceRoleKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({ p_email: email }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed checking account status (${res.status}): ${errText}`);
  }
  return (await res.json()) === true;
}

async function fetchOtpRow(
  supabaseUrl: string,
  serviceRoleKey: string,
  email: string,
): Promise<OtpRow | null> {
  const res = await fetch(
    `${supabaseUrl}/rest/v1/email_otp_codes?email=eq.${encodeURIComponent(email)}&limit=1`,
    {
      method: "GET",
      headers: {
        apikey: serviceRoleKey,
        authorization: `Bearer ${serviceRoleKey}`,
        accept: "application/json",
      },
    },
  );
  if (!res.ok) {
    throw new Error(`Failed reading OTP record (${res.status}).`);
  }
  const rows = (await res.json()) as OtpRow[];
  return rows[0] ?? null;
}

async function upsertOtpRow(
  supabaseUrl: string,
  serviceRoleKey: string,
  row: Record<string, unknown>,
): Promise<void> {
  const res = await fetch(`${supabaseUrl}/rest/v1/email_otp_codes?on_conflict=email`, {
    method: "POST",
    headers: {
      apikey: serviceRoleKey,
      authorization: `Bearer ${serviceRoleKey}`,
      "content-type": "application/json",
      prefer: "resolution=merge-duplicates,return=minimal",
    },
    body: JSON.stringify(row),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed storing OTP record (${res.status}): ${errText}`);
  }
}

async function deleteOtpRow(
  supabaseUrl: string,
  serviceRoleKey: string,
  email: string,
): Promise<void> {
  await fetch(`${supabaseUrl}/rest/v1/email_otp_codes?email=eq.${encodeURIComponent(email)}`, {
    method: "DELETE",
    headers: {
      apikey: serviceRoleKey,
      authorization: `Bearer ${serviceRoleKey}`,
    },
  });
}

async function incrementOtpAttempts(
  supabaseUrl: string,
  serviceRoleKey: string,
  email: string,
  attempts: number,
): Promise<void> {
  await fetch(`${supabaseUrl}/rest/v1/email_otp_codes?email=eq.${encodeURIComponent(email)}`, {
    method: "PATCH",
    headers: {
      apikey: serviceRoleKey,
      authorization: `Bearer ${serviceRoleKey}`,
      "content-type": "application/json",
      prefer: "return=minimal",
    },
    body: JSON.stringify({ attempts }),
  });
}

async function sendViaBrevo(params: {
  readonly apiKey: string;
  readonly senderEmail: string;
  readonly senderName: string;
  readonly toEmail: string;
  readonly code: string;
}): Promise<void> {
  const res = await fetch(BREVO_ENDPOINT, {
    method: "POST",
    headers: {
      "api-key": params.apiKey,
      "content-type": "application/json",
      accept: "application/json",
    },
    body: JSON.stringify({
      sender: {
        name: params.senderName,
        email: params.senderEmail,
      },
      to: [{ email: params.toEmail }],
      subject: "Your Von sign-in code",
      htmlContent: buildOtpEmailHtml(params.code, params.toEmail),
      textContent: `Your Von sign-in code is: ${params.code}\n\nThis code expires in 10 minutes. If you did not request this code, you can ignore this email.`,
    }),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Brevo email failed (${res.status}): ${errText}`);
  }
}

async function issueSupabaseSession(
  supabaseUrl: string,
  anonKey: string,
  serviceRoleKey: string,
  email: string,
): Promise<Record<string, unknown>> {
  // 1. Generate a magiclink via Admin API (creates the auth user automatically if new).
  // Note: for NEW users, Supabase returns verification_type = "signup" instead of "magiclink"!
  const linkRes = await fetch(`${supabaseUrl}/auth/v1/admin/generate_link`, {
    method: "POST",
    headers: {
      apikey: serviceRoleKey,
      authorization: `Bearer ${serviceRoleKey}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      type: "magiclink",
      email,
    }),
  });
  const linkText = await linkRes.text();
  if (!linkRes.ok) {
    throw new Error(`Failed creating auth session link (${linkRes.status}): ${linkText}`);
  }
  const linkPayload = JSON.parse(linkText) as {
    readonly hashed_token?: string;
    readonly email_otp?: string;
    readonly verification_type?: string;
    readonly action_link?: string;
    readonly properties?: {
      readonly hashed_token?: string;
      readonly email_otp?: string;
      readonly verification_type?: string;
      readonly action_link?: string;
    };
  };
  const hashedToken = linkPayload.hashed_token ?? linkPayload.properties?.hashed_token;
  const emailOtp = linkPayload.email_otp ?? linkPayload.properties?.email_otp;
  const actionLink = linkPayload.action_link ?? linkPayload.properties?.action_link;
  let inferredType =
    linkPayload.verification_type ?? linkPayload.properties?.verification_type ?? "";
  if (!inferredType && actionLink) {
    try {
      inferredType = new URL(actionLink).searchParams.get("type") ?? "";
    } catch {
      // ignore invalid action_link URL
    }
  }
  if (!hashedToken && !emailOtp) {
    throw new Error("Supabase did not return a verification token for session issuance.");
  }

  // 2. Exchange the token for a real Supabase session using the exact type GoTrue issued.
  const candidateTypes = Array.from(
    new Set([inferredType, "magiclink", "signup", "email"].filter(Boolean)),
  );
  let lastStatus = 0;
  let lastText = "";

  for (const verifyType of candidateTypes) {
    if (hashedToken) {
      const verifyRes = await fetch(`${supabaseUrl}/auth/v1/verify`, {
        method: "POST",
        headers: {
          apikey: anonKey,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          token_hash: hashedToken,
          type: verifyType,
        }),
      });
      const verifyText = await verifyRes.text();
      if (verifyRes.ok) {
        return JSON.parse(verifyText) as Record<string, unknown>;
      }
      lastStatus = verifyRes.status;
      lastText = verifyText;
    }
  }

  if (emailOtp) {
    for (const verifyType of candidateTypes) {
      const verifyRes = await fetch(`${supabaseUrl}/auth/v1/verify`, {
        method: "POST",
        headers: {
          apikey: anonKey,
          "content-type": "application/json",
        },
        body: JSON.stringify({
          email,
          token: emailOtp,
          type: verifyType,
        }),
      });
      const verifyText = await verifyRes.text();
      if (verifyRes.ok) {
        return JSON.parse(verifyText) as Record<string, unknown>;
      }
      lastStatus = verifyRes.status;
      lastText = verifyText;
    }
  }

  throw new Error(`Failed issuing Supabase session (${lastStatus}): ${lastText}`);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: "Method not allowed." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim().replace(/\/+$/, "");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")?.trim();
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse({ error: "Missing Supabase server environment keys." }, 500);
  }

  const url = new URL(req.url);
  const subPath = url.pathname.replace(/^(\/functions\/v1)?\/email-otp/, "") || "/";
  const body = await parseJsonBody(req);
  if (!body) {
    return jsonResponse({ error: "Invalid JSON body." }, 400);
  }

  // 1. POST /send — skip email if account already has a password (unless forceOtp), else send 6-digit code via Brevo.
  if (subPath === "/send") {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const forceOtp = body.forceOtp === true;
    if (!email || !isValidEmail(email)) {
      return jsonResponse({ error: "Please enter a valid email address." }, 400);
    }

    if (!forceOtp) {
      try {
        const hasPassword = await checkEmailHasPassword(supabaseUrl, serviceRoleKey, email);
        if (hasPassword) {
          return jsonResponse({
            sent: false,
            next: "password",
            email,
            message: "Enter your password to sign in.",
          });
        }
      } catch (cause) {
        const message = cause instanceof Error ? cause.message : String(cause);
        return jsonResponse({ error: message }, 500);
      }
    }

    const brevoApiKey = Deno.env.get("BREVO_API_KEY")?.trim();
    const senderEmail = Deno.env.get("BREVO_SENDER_EMAIL")?.trim();
    const senderName = Deno.env.get("BREVO_SENDER_NAME")?.trim() || "Von";
    if (!brevoApiKey || !senderEmail) {
      return jsonResponse(
        {
          error:
            "Brevo email service is not configured yet. Set BREVO_API_KEY and BREVO_SENDER_EMAIL secrets in Supabase.",
        },
        503,
      );
    }

    try {
      const existing = await fetchOtpRow(supabaseUrl, serviceRoleKey, email);
      const now = Date.now();
      if (existing) {
        const lastSentMs = Date.parse(existing.last_sent_at);
        if (!Number.isNaN(lastSentMs) && now - lastSentMs < RESEND_COOLDOWN_MS) {
          const waitSec = Math.ceil((RESEND_COOLDOWN_MS - (now - lastSentMs)) / 1000);
          return jsonResponse(
            { error: `Please wait ${waitSec}s before requesting another code.` },
            429,
          );
        }
      }

      const code = generateSixDigitCode();
      const salt = generateSalt();
      const codeHash = await hashCode(email, code, salt);
      const expiresAtIso = new Date(now + OTP_TTL_MS).toISOString();
      const nowIso = new Date(now).toISOString();

      await upsertOtpRow(supabaseUrl, serviceRoleKey, {
        email,
        code_hash: codeHash,
        salt,
        attempts: 0,
        send_count: (existing?.send_count ?? 0) + 1,
        last_sent_at: nowIso,
        expires_at: expiresAtIso,
      });

      await sendViaBrevo({
        apiKey: brevoApiKey,
        senderEmail,
        senderName,
        toEmail: email,
        code,
      });

      return jsonResponse({
        sent: true,
        next: "otp",
        email,
        message: `We sent a 6-digit login code to ${email}. Check your inbox (and spam folder).`,
      });
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      return jsonResponse({ error: message }, 500);
    }
  }

  // 2. POST /verify — verify the 6-digit code & return a real Supabase session.
  if (subPath === "/verify") {
    const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
    const code = typeof body.code === "string" ? body.code.replace(/\D/g, "").trim() : "";
    if (!email || !isValidEmail(email) || code.length !== 6) {
      return jsonResponse({ error: "Enter a valid email and 6-digit code." }, 400);
    }

    try {
      const row = await fetchOtpRow(supabaseUrl, serviceRoleKey, email);
      if (!row) {
        return jsonResponse(
          { error: "No active code found for that email. Request a new code." },
          400,
        );
      }

      if (Date.parse(row.expires_at) <= Date.now()) {
        await deleteOtpRow(supabaseUrl, serviceRoleKey, email);
        return jsonResponse({ error: "That code has expired. Request a new 6-digit code." }, 400);
      }

      if (row.attempts >= MAX_VERIFY_ATTEMPTS) {
        await deleteOtpRow(supabaseUrl, serviceRoleKey, email);
        return jsonResponse({ error: "Too many wrong attempts. Request a new 6-digit code." }, 429);
      }

      const candidateHash = await hashCode(email, code, row.salt);
      if (!timingSafeEqualHex(candidateHash, row.code_hash)) {
        await incrementOtpAttempts(supabaseUrl, serviceRoleKey, email, row.attempts + 1);
        const remaining = MAX_VERIFY_ATTEMPTS - (row.attempts + 1);
        return jsonResponse(
          {
            error:
              remaining > 0
                ? `Incorrect code. ${remaining} attempt${remaining === 1 ? "" : "s"} left.`
                : "Too many wrong attempts. Request a new 6-digit code.",
          },
          400,
        );
      }

      // Issue the session first so transient auth errors do not burn the user's code.
      const sessionPayload = await issueSupabaseSession(
        supabaseUrl,
        anonKey,
        serviceRoleKey,
        email,
      );
      await deleteOtpRow(supabaseUrl, serviceRoleKey, email);
      return jsonResponse(sessionPayload, 200);
    } catch (cause) {
      const message = cause instanceof Error ? cause.message : String(cause);
      return jsonResponse({ error: message }, 500);
    }
  }

  return jsonResponse({ error: "Not found." }, 404);
});
