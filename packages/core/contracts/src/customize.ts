import * as Schema from "effect/Schema";
import { TrimmedNonEmptyString } from "./baseSchemas.ts";

export const ConnectorCategory = Schema.Literals([
  "email_meetings",
  "chat",
  "dev_infra",
  "docs_pm",
  "design_media",
  "crm_marketing",
  "support",
  "finance_legal",
  "hr_recruiting",
  "research_web",
  "other",
]);
export type ConnectorCategory = typeof ConnectorCategory.Type;

export const ConnectorPermissionMode = Schema.Literals(["read_only", "ask_write", "full_auto"]);
export type ConnectorPermissionMode = typeof ConnectorPermissionMode.Type;

export const ConnectorConnectionStatus = Schema.Literals([
  "disconnected",
  "pending",
  "connected",
  "error",
]);
export type ConnectorConnectionStatus = typeof ConnectorConnectionStatus.Type;

export const ConnectorCapability = Schema.Struct({
  slug: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  isWrite: Schema.Boolean,
});
export type ConnectorCapability = typeof ConnectorCapability.Type;

export const ConnectorCatalogItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  composioToolkitSlug: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  category: ConnectorCategory,
  logoUrl: Schema.optionalKey(Schema.String),
  appUrl: Schema.optionalKey(Schema.String),
  popularActions: Schema.Array(Schema.String),
  status: ConnectorConnectionStatus,
  accountLabel: Schema.NullOr(Schema.String),
  composioAccountId: Schema.NullOr(Schema.String),
  permissionMode: ConnectorPermissionMode,
  lastError: Schema.NullOr(Schema.String),
});
export type ConnectorCatalogItem = typeof ConnectorCatalogItem.Type;

export const ConnectorsListResult = Schema.Struct({
  hasApiKey: Schema.Boolean,
  apiKeySource: Schema.Literals(["none", "env", "stored"]),
  connectors: Schema.Array(ConnectorCatalogItem),
});
export type ConnectorsListResult = typeof ConnectorsListResult.Type;

export const ConnectorSetApiKeyInput = Schema.Struct({
  apiKey: Schema.NullOr(TrimmedNonEmptyString),
});
export type ConnectorSetApiKeyInput = typeof ConnectorSetApiKeyInput.Type;

export const ConnectorSearchCatalogInput = Schema.Struct({
  query: Schema.String,
  limit: Schema.optionalKey(Schema.Number),
});
export type ConnectorSearchCatalogInput = typeof ConnectorSearchCatalogInput.Type;

export const ConnectorSearchCatalogResult = Schema.Struct({
  items: Schema.Array(ConnectorCatalogItem),
});
export type ConnectorSearchCatalogResult = typeof ConnectorSearchCatalogResult.Type;

export const ConnectorConnectInput = Schema.Struct({
  connectorId: TrimmedNonEmptyString,
  composioToolkitSlug: Schema.optionalKey(TrimmedNonEmptyString),
  name: Schema.optionalKey(TrimmedNonEmptyString),
  description: Schema.optionalKey(Schema.String),
  logoUrl: Schema.optionalKey(Schema.String),
});
export type ConnectorConnectInput = typeof ConnectorConnectInput.Type;

export const ConnectorConnectResult = Schema.Struct({
  connectorId: TrimmedNonEmptyString,
  composioAccountId: TrimmedNonEmptyString,
  redirectUrl: Schema.NullOr(Schema.String),
  status: ConnectorConnectionStatus,
});
export type ConnectorConnectResult = typeof ConnectorConnectResult.Type;

export const ConnectorPollInput = Schema.Struct({
  connectorId: TrimmedNonEmptyString,
});
export type ConnectorPollInput = typeof ConnectorPollInput.Type;

export const ConnectorSetPermissionInput = Schema.Struct({
  connectorId: TrimmedNonEmptyString,
  permissionMode: ConnectorPermissionMode,
});
export type ConnectorSetPermissionInput = typeof ConnectorSetPermissionInput.Type;

export const ConnectorDisconnectInput = Schema.Struct({
  connectorId: TrimmedNonEmptyString,
});
export type ConnectorDisconnectInput = typeof ConnectorDisconnectInput.Type;

export const ConnectorCapabilitiesInput = Schema.Struct({
  connectorId: TrimmedNonEmptyString,
});
export type ConnectorCapabilitiesInput = typeof ConnectorCapabilitiesInput.Type;

export const ConnectorCapabilitiesResult = Schema.Struct({
  connectorId: TrimmedNonEmptyString,
  capabilities: Schema.Array(ConnectorCapability),
});
export type ConnectorCapabilitiesResult = typeof ConnectorCapabilitiesResult.Type;

export class CustomizeRpcError extends Schema.TaggedError<
  CustomizeRpcError,
  { readonly brand: unique symbol }
>()("CustomizeRpcError", {
  message: Schema.String,
}) {}

export const SkillScope = Schema.Literals(["global", "project", "builtin"]);
export type SkillScope = typeof SkillScope.Type;

export const SkillSource = Schema.Literals(["custom", "github", "builtin"]);
export type SkillSource = typeof SkillSource.Type;

export const SkillFileEntry = Schema.Struct({
  relativePath: TrimmedNonEmptyString,
  sizeBytes: Schema.Number,
});
export type SkillFileEntry = typeof SkillFileEntry.Type;

export const SkillSummary = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  scope: SkillScope,
  source: SkillSource,
  enabled: Schema.Boolean,
  directory: TrimmedNonEmptyString,
  skillFilePath: TrimmedNonEmptyString,
  hasScripts: Schema.Boolean,
  sourceUrl: Schema.NullOr(Schema.String),
  updatedAt: Schema.String,
});
export type SkillSummary = typeof SkillSummary.Type;

export const SkillDetail = Schema.Struct({
  ...SkillSummary.fields,
  body: Schema.String,
  rawContent: Schema.String,
  files: Schema.Array(SkillFileEntry),
});
export type SkillDetail = typeof SkillDetail.Type;

export const SkillsListInput = Schema.Struct({
  projectPath: Schema.optionalKey(Schema.String),
});
export type SkillsListInput = typeof SkillsListInput.Type;

export const SkillsListResult = Schema.Struct({
  skills: Schema.Array(SkillSummary),
});
export type SkillsListResult = typeof SkillsListResult.Type;

export const SkillReadInput = Schema.Struct({
  skillId: TrimmedNonEmptyString,
  projectPath: Schema.optionalKey(Schema.String),
});
export type SkillReadInput = typeof SkillReadInput.Type;

export const SkillCreateInput = Schema.Struct({
  name: TrimmedNonEmptyString,
  description: Schema.String,
  scope: Schema.Literals(["global", "project"]),
  body: Schema.String,
  projectPath: Schema.optionalKey(Schema.String),
});
export type SkillCreateInput = typeof SkillCreateInput.Type;

export const SkillUpdateInput = Schema.Struct({
  skillId: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  body: Schema.String,
  projectPath: Schema.optionalKey(Schema.String),
});
export type SkillUpdateInput = typeof SkillUpdateInput.Type;

export const SkillToggleInput = Schema.Struct({
  skillId: TrimmedNonEmptyString,
  enabled: Schema.Boolean,
});
export type SkillToggleInput = typeof SkillToggleInput.Type;

export const SkillDeleteInput = Schema.Struct({
  skillId: TrimmedNonEmptyString,
  projectPath: Schema.optionalKey(Schema.String),
});
export type SkillDeleteInput = typeof SkillDeleteInput.Type;

export const SkillImportInput = Schema.Struct({
  url: TrimmedNonEmptyString,
  scope: Schema.Literals(["global", "project"]),
  projectPath: Schema.optionalKey(Schema.String),
  confirm: Schema.optionalKey(Schema.Boolean),
});
export type SkillImportInput = typeof SkillImportInput.Type;

export const SkillImportPreviewResult = Schema.Struct({
  installed: Schema.Boolean,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  rawContent: Schema.String,
  files: Schema.Array(TrimmedNonEmptyString),
  skill: Schema.NullOr(SkillSummary),
});
export type SkillImportPreviewResult = typeof SkillImportPreviewResult.Type;

export const SkillMarketplaceCategory = Schema.Literals([
  "software",
  "design",
  "token_saving",
  "law",
  "docs_writing",
  "data_ai",
  "security",
  "other",
]);
export type SkillMarketplaceCategory = typeof SkillMarketplaceCategory.Type;

export const MarketplaceSkillItem = Schema.Struct({
  id: TrimmedNonEmptyString,
  name: TrimmedNonEmptyString,
  description: Schema.String,
  category: SkillMarketplaceCategory,
  author: Schema.String,
  repo: Schema.String,
  subPath: Schema.String,
  sourceUrl: TrimmedNonEmptyString,
  rawSkillUrl: TrimmedNonEmptyString,
  tags: Schema.Array(Schema.String),
  featured: Schema.Boolean,
  hasScripts: Schema.Boolean,
  installed: Schema.Boolean,
  installedSkillId: Schema.NullOr(Schema.String),
});
export type MarketplaceSkillItem = typeof MarketplaceSkillItem.Type;

export const SkillsMarketplaceListInput = Schema.Struct({
  projectPath: Schema.optionalKey(Schema.String),
});
export type SkillsMarketplaceListInput = typeof SkillsMarketplaceListInput.Type;

export const SkillsMarketplaceListResult = Schema.Struct({
  skills: Schema.Array(MarketplaceSkillItem),
});
export type SkillsMarketplaceListResult = typeof SkillsMarketplaceListResult.Type;
