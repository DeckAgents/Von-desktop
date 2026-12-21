import {
  AlignmentType,
  BorderStyle,
  Document,
  HeadingLevel,
  Packer,
  Paragraph,
  ShadingType,
  Table,
  TableCell,
  TableRow,
  TextRun,
  WidthType,
} from "npm:docx@9.16.2";

const EXPORT_BUCKET = "user-exports";
const EXPORT_PATH = "von-users-database.docx";
const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const CORS_HEADERS: Record<string, string> = {
  "access-control-allow-origin": "*",
  "access-control-allow-headers":
    "authorization, x-client-info, apikey, content-type, x-sync-secret",
  "access-control-allow-methods": "POST, OPTIONS",
};

interface UserProfileRow {
  readonly user_id: string;
  readonly email: string | null;
  readonly display_name: string | null;
  readonly auth_provider: string | null;
  readonly onboarding_completed: boolean;
  readonly login_count: number;
  readonly first_seen_at: string;
  readonly last_login_at: string;
}

interface OnboardingRow {
  readonly user_id: string;
  readonly email: string | null;
  readonly username: string;
  readonly use_case: string;
  readonly custom_use_case: string | null;
  readonly used_ai_before: boolean;
  readonly ai_tools: readonly string[] | null;
  readonly other_ai_tools: string | null;
  readonly theme: string | null;
  readonly font: string | null;
  readonly completed_at: string;
}

interface LoginEventRow {
  readonly id: string;
  readonly user_id: string;
  readonly email: string | null;
  readonly display_name: string | null;
  readonly login_method: string;
  readonly provider: string | null;
  readonly platform: string | null;
  readonly app_version: string | null;
  readonly logged_in_at: string;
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

function formatDate(value: string | null | undefined): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toISOString().replace("T", " ").slice(0, 19) + " UTC";
}

function textValue(value: string | number | boolean | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  if (typeof value === "boolean") return value ? "Yes" : "No";
  return String(value);
}

const CELL_BORDER = {
  top: { style: BorderStyle.SINGLE, size: 1, color: "D4D4D8" },
  bottom: { style: BorderStyle.SINGLE, size: 1, color: "D4D4D8" },
  left: { style: BorderStyle.SINGLE, size: 1, color: "D4D4D8" },
  right: { style: BorderStyle.SINGLE, size: 1, color: "D4D4D8" },
};

function makeCell(text: string, isHeader = false): TableCell {
  return new TableCell({
    borders: CELL_BORDER,
    shading: isHeader ? { type: ShadingType.CLEAR, color: "auto", fill: "18181B" } : undefined,
    margins: { top: 80, bottom: 80, left: 100, right: 100 },
    children: [
      new Paragraph({
        children: [
          new TextRun({
            text,
            bold: isHeader,
            color: isHeader ? "FFFFFF" : "18181B",
            size: isHeader ? 18 : 16,
            font: "Calibri",
          }),
        ],
      }),
    ],
  });
}

function makeTable(headers: readonly string[], rows: readonly (readonly string[])[]): Table {
  const headerRow = new TableRow({
    tableHeader: true,
    children: headers.map((header) => makeCell(header, true)),
  });

  const bodyRows =
    rows.length > 0
      ? rows.map(
          (row) =>
            new TableRow({
              children: row.map((cell) => makeCell(cell, false)),
            }),
        )
      : [
          new TableRow({
            children: headers.map((_, idx) => makeCell(idx === 0 ? "No records yet" : "—", false)),
          }),
        ];

  return new Table({
    width: { size: 100, type: WidthType.PERCENTAGE },
    rows: [headerRow, ...bodyRows],
  });
}

async function verifyCaller(req: Request, supabaseUrl: string, anonKey: string): Promise<boolean> {
  const syncSecret = Deno.env.get("DOCX_SYNC_SECRET")?.trim();
  const providedSecret = req.headers.get("x-sync-secret")?.trim();
  if (syncSecret && providedSecret && providedSecret === syncSecret) {
    return true;
  }

  const authHeader = req.headers.get("authorization");
  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return false;
  }

  const res = await fetch(`${supabaseUrl}/auth/v1/user`, {
    method: "GET",
    headers: {
      authorization: authHeader,
      apikey: anonKey,
    },
  });
  if (!res.ok) {
    return false;
  }
  const user = (await res.json()) as { id?: string; is_anonymous?: boolean };
  return Boolean(user?.id && !user.is_anonymous);
}

async function fetchTable<T>(
  supabaseUrl: string,
  serviceRoleKey: string,
  pathWithQuery: string,
): Promise<T[]> {
  const res = await fetch(`${supabaseUrl}/rest/v1/${pathWithQuery}`, {
    method: "GET",
    headers: {
      apikey: serviceRoleKey,
      authorization: `Bearer ${serviceRoleKey}`,
      accept: "application/json",
    },
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed reading ${pathWithQuery} (${res.status}): ${errText}`);
  }
  return (await res.json()) as T[];
}

async function uploadDocx(
  supabaseUrl: string,
  serviceRoleKey: string,
  bytes: Uint8Array,
): Promise<void> {
  const uploadUrl = `${supabaseUrl}/storage/v1/object/${EXPORT_BUCKET}/${EXPORT_PATH}`;
  const res = await fetch(uploadUrl, {
    method: "POST",
    headers: {
      apikey: serviceRoleKey,
      authorization: `Bearer ${serviceRoleKey}`,
      "content-type": DOCX_MIME,
      "x-upsert": "true",
    },
    body: bytes,
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`Failed uploading ${EXPORT_PATH} (${res.status}): ${errText}`);
  }
}

async function buildUsersDocument(
  users: readonly UserProfileRow[],
  onboarding: readonly OnboardingRow[],
  logins: readonly LoginEventRow[],
  updatedAtIso: string,
): Promise<Uint8Array> {
  const completedCount = users.filter((user) => user.onboarding_completed).length;

  const doc = new Document({
    title: "Von Users Database",
    description: "Automatically synced export of Von users, onboarding forms, and login history.",
    sections: [
      {
        properties: {
          page: {
            size: {
              orientation: "landscape",
            },
            margin: {
              top: 720,
              right: 720,
              bottom: 720,
              left: 720,
            },
          },
        },
        children: [
          new Paragraph({
            alignment: AlignmentType.LEFT,
            heading: HeadingLevel.TITLE,
            children: [
              new TextRun({
                text: "Von — Users Database",
                bold: true,
                size: 40,
                font: "Calibri",
                color: "18181B",
              }),
            ],
          }),
          new Paragraph({
            spacing: { after: 200 },
            children: [
              new TextRun({
                text: `Last updated: ${formatDate(updatedAtIso)}   |   Users: ${users.length}   |   Forms submitted: ${onboarding.length} (completed: ${completedCount})   |   Logins recorded: ${logins.length}`,
                size: 20,
                color: "52525B",
                font: "Calibri",
              }),
            ],
          }),

          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            spacing: { before: 240, after: 120 },
            children: [
              new TextRun({ text: "1. All Users", bold: true, size: 28, font: "Calibri" }),
            ],
          }),
          makeTable(
            ["Name", "Email", "Provider", "Form Done", "Logins", "Joined", "Last Login", "User ID"],
            users.map((u) => [
              textValue(u.display_name),
              textValue(u.email),
              textValue(u.auth_provider),
              textValue(u.onboarding_completed),
              textValue(u.login_count),
              formatDate(u.first_seen_at),
              formatDate(u.last_login_at),
              textValue(u.user_id),
            ]),
          ),

          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            spacing: { before: 320, after: 120 },
            children: [
              new TextRun({
                text: "2. Onboarding Form Responses",
                bold: true,
                size: 28,
                font: "Calibri",
              }),
            ],
          }),
          makeTable(
            [
              "Name",
              "Email",
              "Use Case",
              "Custom Use Case",
              "Used AI",
              "AI Tools",
              "Other Tools",
              "Theme",
              "Font",
              "Completed At",
            ],
            onboarding.map((r) => [
              textValue(r.username),
              textValue(r.email),
              textValue(r.use_case),
              textValue(r.custom_use_case),
              textValue(r.used_ai_before),
              r.ai_tools && r.ai_tools.length > 0 ? r.ai_tools.join(", ") : "—",
              textValue(r.other_ai_tools),
              textValue(r.theme),
              textValue(r.font),
              formatDate(r.completed_at),
            ]),
          ),

          new Paragraph({
            heading: HeadingLevel.HEADING_1,
            spacing: { before: 320, after: 120 },
            children: [
              new TextRun({
                text: "3. Login History (Latest 1,000)",
                bold: true,
                size: 28,
                font: "Calibri",
              }),
            ],
          }),
          makeTable(
            ["Logged In At", "Name", "Email", "Method", "Provider", "Platform", "App Version"],
            logins.map((l) => [
              formatDate(l.logged_in_at),
              textValue(l.display_name),
              textValue(l.email),
              textValue(l.login_method),
              textValue(l.provider),
              textValue(l.platform),
              textValue(l.app_version),
            ]),
          ),
        ],
      },
    ],
  });

  const arrayBuffer = await Packer.toArrayBuffer(doc);
  return new Uint8Array(arrayBuffer);
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== "POST") {
    return jsonResponse({ error: { message: "Method not allowed." } }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL")?.trim().replace(/\/+$/, "");
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY")?.trim();
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")?.trim();
  if (!supabaseUrl || !anonKey || !serviceRoleKey) {
    return jsonResponse({ error: { message: "Missing Supabase server environment keys." } }, 500);
  }

  const authorized = await verifyCaller(req, supabaseUrl, anonKey);
  if (!authorized) {
    return jsonResponse({ error: { message: "Unauthorized." } }, 401);
  }

  try {
    const [users, onboarding, logins] = await Promise.all([
      fetchTable<UserProfileRow>(
        supabaseUrl,
        serviceRoleKey,
        "user_profiles?select=user_id,email,display_name,auth_provider,onboarding_completed,login_count,first_seen_at,last_login_at&order=last_login_at.desc",
      ),
      fetchTable<OnboardingRow>(
        supabaseUrl,
        serviceRoleKey,
        "onboarding_responses?select=user_id,email,username,use_case,custom_use_case,used_ai_before,ai_tools,other_ai_tools,theme,font,completed_at&order=completed_at.desc",
      ),
      fetchTable<LoginEventRow>(
        supabaseUrl,
        serviceRoleKey,
        "login_events?select=id,user_id,email,display_name,login_method,provider,platform,app_version,logged_in_at&order=logged_in_at.desc&limit=1000",
      ),
    ]);

    const updatedAt = new Date().toISOString();
    const bytes = await buildUsersDocument(users, onboarding, logins, updatedAt);
    await uploadDocx(supabaseUrl, serviceRoleKey, bytes);

    return jsonResponse({
      ok: true,
      bucket: EXPORT_BUCKET,
      path: EXPORT_PATH,
      updatedAt,
      counts: {
        users: users.length,
        onboardingResponses: onboarding.length,
        loginEvents: logins.length,
      },
    });
  } catch (cause) {
    const message = cause instanceof Error ? cause.message : String(cause);
    return jsonResponse({ ok: false, error: { message } }, 500);
  }
});
