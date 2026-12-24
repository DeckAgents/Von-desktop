import {
  IsoDateTime,
  type SafetyRecordEntry,
  SafetyRecordKind,
  SafetyRequestError,
  type SafetyStateResult,
  type SkillScanPreviewInput,
  type SkillScanPreviewResult,
} from "@von/contracts";
// @effect-diagnostics-next-line nodeBuiltinImport:off -- Fresh ids for safety audit entries have no other identity.
import * as NodeCrypto from "node:crypto";
import * as NodeSqliteClient from "@von/shared/nodeSqliteClient";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as SqlSchema from "effect/sql/SqlSchema";

import { scanSkillContent } from "./SkillScanner.ts";

const encodeFindings = Schema.encodeEffect(Schema.fromJsonString(Schema.Array(Schema.String)));
const SAFE_BOX_SETTING_KEY = "safety.safeBoxEnabled";

const SafetyRecordRow = Schema.Struct({
  entryId: Schema.String,
  kind: SafetyRecordKind,
  skillName: Schema.String,
  projectTitle: Schema.NullOr(Schema.String),
  threadId: Schema.NullOr(Schema.String),
  detail: Schema.String,
  result: Schema.String,
  createdAt: IsoDateTime,
});

export class SafetyService extends Context.Service<
  SafetyService,
  {
    readonly scanPreview: (
      input: SkillScanPreviewInput,
    ) => Effect.Effect<SkillScanPreviewResult, SafetyRequestError>;
    readonly recordEvent: (input: {
      readonly kind: SafetyRecordEntry["kind"];
      readonly skillName: string;
      readonly projectTitle: string | null;
      readonly threadId: string | null;
      readonly detail: string;
      readonly result: string;
    }) => Effect.Effect<void, SafetyRequestError>;
    readonly getState: () => Effect.Effect<SafetyStateResult, SafetyRequestError>;
    readonly clearRecords: () => Effect.Effect<SafetyStateResult, SafetyRequestError>;
    readonly setSafeBox: (enabled: boolean) => Effect.Effect<SafetyStateResult, SafetyRequestError>;
  }
>()("von/skills/SafetyService") {}

export const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  const mapError =
    (operation: string) =>
    <A, E, R>(effect: Effect.Effect<A, E, R>) =>
      effect.pipe(
        Effect.mapError(
          (cause) =>
            new SafetyRequestError({
              operation,
              detail: cause instanceof Error ? cause.message : String(cause),
            }),
        ),
      );

  const selectRecords = SqlSchema.findAll({
    Request: Schema.Struct({}),
    Result: SafetyRecordRow,
    execute: () => sql`
      SELECT
        entry_id AS "entryId",
        kind,
        skill_name AS "skillName",
        project_title AS "projectTitle",
        thread_id AS "threadId",
        detail,
        result,
        created_at AS "createdAt"
      FROM safety_audit_log
      ORDER BY created_at DESC
      LIMIT 200
    `,
  });

  const readSafeBoxEnabled = () =>
    sql<{ readonly value: string }>`
      SELECT value FROM memory_settings WHERE key = ${SAFE_BOX_SETTING_KEY}
    `.pipe(
      NodeSqliteClient.readOnly,
      Effect.map((rows) => rows[0]?.value === "true"),
    );

  const scanPreview: SafetyService["Service"]["scanPreview"] = Effect.fn(
    "SafetyService.scanPreview",
  )(function* (input) {
    const content = [input.name, input.description, input.sourceUrl ?? ""].join("\n");
    const hasProvenance = Boolean(input.sourceUrl && input.sourceUrl.trim().length > 0);
    const scan = scanSkillContent(content, hasProvenance);
    const now = DateTime.formatIso(yield* DateTime.now);
    const findingsJson = yield* encodeFindings(scan.findings).pipe(mapError("scanPreview"));
    yield* sql`
      INSERT INTO skill_scan_results (skill_key, verified, findings_json, version, scanned_at)
      VALUES (${input.name}, ${scan.verified ? 1 : 0}, ${findingsJson}, ${input.version ?? ""}, ${now})
      ON CONFLICT (skill_key) DO UPDATE SET
        verified = excluded.verified,
        findings_json = excluded.findings_json,
        version = excluded.version,
        scanned_at = excluded.scanned_at
    `.pipe(mapError("scanPreview"));
    return {
      verified: scan.verified,
      findings: scan.findings,
      domains: scan.domains,
      reads: scan.capabilities.reads,
      writes: scan.capabilities.writes,
      runs: scan.capabilities.runs,
    };
  }, mapError("scanPreview"));

  const recordEvent: SafetyService["Service"]["recordEvent"] = Effect.fn(
    "SafetyService.recordEvent",
  )(function* (input) {
    const now = DateTime.formatIso(yield* DateTime.now);
    const entryId = `safe_${NodeCrypto.randomUUID()}`;
    yield* sql`
      INSERT INTO safety_audit_log (
        entry_id, kind, skill_name, project_title, thread_id, detail, result, created_at
      )
      VALUES (
        ${entryId}, ${input.kind}, ${input.skillName}, ${input.projectTitle},
        ${input.threadId}, ${input.detail}, ${input.result}, ${now}
      )
    `.pipe(mapError("recordEvent"));
  }, mapError("recordEvent"));

  const getState: SafetyService["Service"]["getState"] = Effect.fn("SafetyService.getState")(
    function* () {
      const safeBoxEnabled = yield* readSafeBoxEnabled();
      const records = yield* selectRecords({}).pipe(
        NodeSqliteClient.readOnly,
        mapError("getState"),
      );
      return {
        safeBoxEnabled,
        isolationMode: "approval_fallback" as const,
        records,
      };
    },
    mapError("getState"),
  );

  const clearRecords: SafetyService["Service"]["clearRecords"] = Effect.fn(
    "SafetyService.clearRecords",
  )(function* () {
    yield* sql`DELETE FROM safety_audit_log`.pipe(mapError("clearRecords"));
    return yield* getState();
  }, mapError("clearRecords"));

  const setSafeBox: SafetyService["Service"]["setSafeBox"] = Effect.fn("SafetyService.setSafeBox")(
    function* (enabled) {
      yield* sql`
      INSERT INTO memory_settings (key, value)
      VALUES (${SAFE_BOX_SETTING_KEY}, ${enabled ? "true" : "false"})
      ON CONFLICT (key) DO UPDATE SET value = excluded.value
    `.pipe(mapError("setSafeBox"));
      return yield* getState();
    },
    mapError("setSafeBox"),
  );

  return SafetyService.of({
    scanPreview,
    recordEvent,
    getState,
    clearRecords,
    setSafeBox,
  });
});

export const layer = Layer.effect(SafetyService, make);
