// @effect-diagnostics nodeBuiltinImport:off globalFetch:off - Vite's build plugin runs before an Effect runtime exists.

import * as NodeFSP from "node:fs/promises";
import * as NodeModule from "node:module";
import * as NodePath from "node:path";
import * as NodeURL from "node:url";

import type { Plugin } from "vite-plus";

const THIRD_PARTY_LICENSES_FILE_NAME = "third-party-licenses.json";
const SPDX_LICENSE_LIST_VERSION = "v3.28.0";
const SPDX_LICENSE_LIST_REVISION = "c4a7237ec8f4654e867546f9f409749300f1bf4c";
const SPDX_TEMPLATE_DIRECTORY = "third-party-licenses/spdx";
// SPDX templates sit beside the config file, but config `noticeFile` entries are repo-root-relative.
const REPO_ROOT_DIRECTORY = NodePath.resolve(import.meta.dirname, "../..");
const FIRST_PARTY_PACKAGE_PREFIX = "@von/";

export interface ThirdPartyLicenseEntry {
  readonly bundles: ReadonlyArray<string>;
  readonly kind: "custom" | "package";
  readonly license: string;
  readonly name: string;
  readonly noticeText: string;
  readonly sourceUrl: string | null;
  readonly version: string | null;
}

export interface ThirdPartyLicenseManifest {
  readonly schemaVersion: 1;
  readonly entries: ReadonlyArray<ThirdPartyLicenseEntry>;
}

export interface ThirdPartyLicensePackageManifest {
  readonly bundle: string;
  readonly path: string | URL;
}

export interface ThirdPartyLicensesPluginOptions {
  readonly configFile?: string | URL;
  readonly packageManifests: ReadonlyArray<ThirdPartyLicensePackageManifest>;
  readonly bundleName: string;
}

interface GeneratedNoticeConfigEntry {
  readonly copyrights?: ReadonlyArray<string>;
  readonly licenseId: string;
  readonly preamble?: ReadonlyArray<string>;
}

interface PackageJson {
  readonly bin?: unknown;
  readonly browser?: unknown;
  readonly dependencies?: Readonly<Record<string, string>>;
  readonly exports?: unknown;
  readonly homepage?: unknown;
  readonly license?: unknown;
  readonly licenses?: unknown;
  readonly main?: unknown;
  readonly module?: unknown;
  readonly name?: unknown;
  readonly optionalDependencies?: Readonly<Record<string, string>>;
  readonly "react-native"?: unknown;
  readonly repository?: unknown;
  readonly sass?: unknown;
  readonly style?: unknown;
  readonly types?: unknown;
  readonly typings?: unknown;
  readonly version?: unknown;
}

interface CustomNoticeConfigEntry {
  readonly bundles?: ReadonlyArray<string>;
  readonly includeInBundles?: ReadonlyArray<string>;
  readonly license: string;
  readonly name: string;
  readonly generatedNotices?: ReadonlyArray<GeneratedNoticeConfigEntry>;
  readonly noticeFiles?: ReadonlyArray<string>;
  readonly sourceUrl?: string;
  readonly version?: string;
}

interface PackageNoticeOverrideConfigEntry {
  readonly generatedNotices?: ReadonlyArray<GeneratedNoticeConfigEntry>;
  readonly license?: string;
  readonly name?: string;
  readonly noticeFile?: string;
  readonly repositoryUrl?: string;
  readonly sourceUrl?: string;
  readonly version?: string;
}

interface ThirdPartyLicensesConfig {
  readonly customNotices: ReadonlyArray<CustomNoticeConfigEntry>;
  readonly packageOverrides: ReadonlyArray<PackageNoticeOverrideConfigEntry>;
}

interface SpdxLicenseDetails {
  readonly licenseId: string;
  readonly licenseText: string;
}

interface CollectedPackage {
  readonly bundles: Set<string>;
  readonly packageJson: PackageJson;
  readonly packageRoot: string;
}

interface ExportTarget {
  readonly path: string;
  readonly underTypesCondition: boolean;
}

const EMPTY_CONFIG: ThirdPartyLicensesConfig = { customNotices: [], packageOverrides: [] };

const NOTICE_FILE_PATTERN = /^(?:licen[cs]e|copying|notice)(?:[._-].*)?$/i;
const NOTICE_TEXT_EXTENSIONS = new Set([
  "",
  ".0bsd",
  ".agpl",
  ".apache2",
  ".bsd",
  ".gpl",
  ".isc",
  ".lgpl",
  ".markdown",
  ".md",
  ".mit",
  ".mpl",
  ".mpl2",
  ".rst",
  ".txt",
  ".unlicense",
]);

const compareLocale = (left: string, right: string) => left.localeCompare(right);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const errorCode = (error: unknown): string | null =>
  isRecord(error) && typeof error.code === "string" ? error.code : null;
const isMissingPathError = (error: unknown) => {
  const code = errorCode(error);
  return code === "ENOENT" || code === "ENOTDIR";
};
const asPath = (value: string | URL) =>
  value instanceof URL ? NodeURL.fileURLToPath(value) : NodePath.resolve(value);
const isNoticeTextFile = (fileName: string) =>
  NOTICE_FILE_PATTERN.test(fileName) &&
  NOTICE_TEXT_EXTENSIONS.has(NodePath.extname(fileName).toLowerCase());
const packageName = (packageJson: PackageJson, fallback: string) =>
  typeof packageJson.name === "string" ? packageJson.name : fallback;
const packageVersion = (packageJson: PackageJson) =>
  typeof packageJson.version === "string" ? packageJson.version : "unknown";
const packageIdentity = (packageJson: PackageJson, packageRoot: string) =>
  `${packageName(packageJson, NodePath.basename(packageRoot))}@${packageVersion(packageJson)}`;

function recordPackage(
  byIdentity: Map<string, CollectedPackage>,
  packageJson: PackageJson,
  packageRoot: string,
  bundle: string,
): void {
  const identity = packageIdentity(packageJson, packageRoot);
  const existing = byIdentity.get(identity);
  if (existing) {
    existing.bundles.add(bundle);
  } else {
    byIdentity.set(identity, { bundles: new Set([bundle]), packageJson, packageRoot });
  }
}

function readStringField(
  value: Record<string, unknown>,
  key: string,
  context: string,
  required: true,
): string;
function readStringField(
  value: Record<string, unknown>,
  key: string,
  context: string,
  required: false,
): string | undefined;
function readStringField(
  value: Record<string, unknown>,
  key: string,
  context: string,
  required: boolean,
): string | undefined {
  const field = value[key];
  if (field === undefined && !required) return undefined;
  if (typeof field !== "string" || field.trim().length === 0) {
    throw new Error(
      required
        ? `${context} must define a non-empty "${key}" string.`
        : `${context} must define "${key}" as a non-empty string when present.`,
    );
  }
  return field.trim();
}

function readOptionalStringArray(
  value: Record<string, unknown>,
  key: string,
  context: string,
): ReadonlyArray<string> | undefined {
  const field = value[key];
  if (field === undefined) return undefined;
  if (
    !Array.isArray(field) ||
    field.length === 0 ||
    field.some((entry) => typeof entry !== "string" || entry.trim().length === 0)
  ) {
    throw new Error(`${context} must define "${key}" as a non-empty string array.`);
  }
  return field.map((entry) => (entry as string).trim());
}

function decodeGeneratedNotice(value: unknown, context: string): GeneratedNoticeConfigEntry {
  if (!isRecord(value)) throw new Error(`${context} must be an object.`);
  const copyrights = readOptionalStringArray(value, "copyrights", context);
  const preamble = readOptionalStringArray(value, "preamble", context);
  return {
    licenseId: readStringField(value, "licenseId", context, true),
    ...(copyrights !== undefined ? { copyrights } : {}),
    ...(preamble !== undefined ? { preamble } : {}),
  };
}

function decodeGeneratedNotices(
  value: unknown,
  context: string,
): ReadonlyArray<GeneratedNoticeConfigEntry> | undefined {
  if (value === undefined) return undefined;
  if (!Array.isArray(value) || value.length === 0) {
    throw new Error(`${context} must define "generatedNotices" as a non-empty array.`);
  }
  return value.map((entry, index) =>
    decodeGeneratedNotice(entry, `${context} generated notice at index ${index}`),
  );
}

function decodeCustomNotices(value: unknown): ReadonlyArray<CustomNoticeConfigEntry> {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new Error('Third-party license config field "customNotices" must be an array.');
  }
  return value.map((entry, index) => {
    const context = `Third-party custom notice at index ${index}`;
    if (!isRecord(entry)) throw new Error(`${context} must be an object.`);
    const version = readStringField(entry, "version", context, false);
    const sourceUrl = readStringField(entry, "sourceUrl", context, false);
    const bundles = readOptionalStringArray(entry, "bundles", context);
    const includeInBundles = readOptionalStringArray(entry, "includeInBundles", context);
    const noticeFile = readStringField(entry, "noticeFile", context, false);
    const noticeFiles = readOptionalStringArray(entry, "noticeFiles", context);
    const generatedNotices = decodeGeneratedNotices(entry.generatedNotices, context);
    if ([noticeFile, noticeFiles, generatedNotices].filter((x) => x !== undefined).length !== 1) {
      throw new Error(
        `${context} must define exactly one of "noticeFile", "noticeFiles", or "generatedNotices".`,
      );
    }
    return {
      name: readStringField(entry, "name", context, true),
      license: readStringField(entry, "license", context, true),
      ...(noticeFile !== undefined ? { noticeFiles: [noticeFile] } : {}),
      ...(noticeFiles !== undefined ? { noticeFiles } : {}),
      ...(generatedNotices !== undefined ? { generatedNotices } : {}),
      ...(version !== undefined ? { version } : {}),
      ...(sourceUrl !== undefined ? { sourceUrl } : {}),
      ...(bundles !== undefined ? { bundles } : {}),
      ...(includeInBundles !== undefined ? { includeInBundles } : {}),
    };
  });
}

function decodePackageOverrides(value: unknown): ReadonlyArray<PackageNoticeOverrideConfigEntry> {
  if (value === undefined) return [];
  if (!Array.isArray(value)) {
    throw new Error('Third-party license config field "packageOverrides" must be an array.');
  }
  return value.map((entry, index) => {
    const context = `Third-party package override at index ${index}`;
    if (!isRecord(entry)) throw new Error(`${context} must be an object.`);
    const name = readStringField(entry, "name", context, false);
    const repositoryUrl = readStringField(entry, "repositoryUrl", context, false);
    if ((name === undefined) === (repositoryUrl === undefined)) {
      throw new Error(`${context} must define exactly one of "name" or "repositoryUrl".`);
    }
    const version = readStringField(entry, "version", context, false);
    const license = readStringField(entry, "license", context, false);
    const noticeFile = readStringField(entry, "noticeFile", context, false);
    const generatedNotice =
      entry.generatedNotice === undefined
        ? undefined
        : decodeGeneratedNotice(entry.generatedNotice, `${context} generated notice`);
    const generatedNotices = decodeGeneratedNotices(entry.generatedNotices, context);
    if ([noticeFile, generatedNotice, generatedNotices].filter((x) => x !== undefined).length > 1) {
      throw new Error(
        `${context} can define only one of "noticeFile", "generatedNotice", or "generatedNotices".`,
      );
    }
    const sourceUrl = readStringField(entry, "sourceUrl", context, false);
    return {
      ...(name !== undefined ? { name } : {}),
      ...(repositoryUrl !== undefined ? { repositoryUrl } : {}),
      ...(version !== undefined ? { version } : {}),
      ...(license !== undefined ? { license } : {}),
      ...(noticeFile !== undefined ? { noticeFile } : {}),
      ...(generatedNotice !== undefined ? { generatedNotices: [generatedNotice] } : {}),
      ...(generatedNotices !== undefined ? { generatedNotices } : {}),
      ...(sourceUrl !== undefined ? { sourceUrl } : {}),
    };
  });
}

async function readConfig(configFile: string | URL | undefined): Promise<{
  readonly config: ThirdPartyLicensesConfig;
  readonly directory: string;
}> {
  if (configFile === undefined) {
    return { config: EMPTY_CONFIG, directory: NodePath.resolve(".") };
  }
  const configPath = asPath(configFile);
  const decoded: unknown = JSON.parse(await NodeFSP.readFile(configPath, "utf8"));
  if (!isRecord(decoded)) throw new Error("Third-party license config must contain an object.");
  return {
    config: {
      customNotices: decodeCustomNotices(decoded.customNotices),
      packageOverrides: decodePackageOverrides(decoded.packageOverrides),
    },
    directory: NodePath.dirname(configPath),
  };
}

const spdxTemplatePath = (configDirectory: string, licenseId: string) =>
  NodePath.join(
    configDirectory,
    SPDX_TEMPLATE_DIRECTORY,
    SPDX_LICENSE_LIST_VERSION,
    `${licenseId}.json`,
  );

function decodeSpdxLicenseDetails(value: unknown, expectedLicenseId: string): SpdxLicenseDetails {
  if (
    !isRecord(value) ||
    value.licenseId !== expectedLicenseId ||
    typeof value.licenseText !== "string" ||
    value.licenseText.trim().length === 0
  ) {
    throw new Error(`SPDX returned invalid license details for ${expectedLicenseId}.`);
  }
  return { licenseId: expectedLicenseId, licenseText: value.licenseText.trim() };
}

async function readSpdxLicense(
  configDirectory: string,
  licenseId: string,
): Promise<SpdxLicenseDetails | null> {
  try {
    const source = await NodeFSP.readFile(spdxTemplatePath(configDirectory, licenseId), "utf8");
    return decodeSpdxLicenseDetails(JSON.parse(source), licenseId);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return null;
    throw error;
  }
}

async function downloadSpdxLicense(configDirectory: string, licenseId: string): Promise<void> {
  const url = `https://raw.githubusercontent.com/spdx/license-list-data/${SPDX_LICENSE_LIST_REVISION}/json/details/${encodeURIComponent(licenseId)}.json`;
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`Could not download SPDX license ${licenseId}: HTTP ${response.status}.`);
  }
  const details = decodeSpdxLicenseDetails(await response.json(), licenseId);
  const templatePath = spdxTemplatePath(configDirectory, licenseId);
  await NodeFSP.mkdir(NodePath.dirname(templatePath), { recursive: true });
  await NodeFSP.writeFile(templatePath, `${JSON.stringify(details, null, 2)}\n`, "utf8");
}

function renderGeneratedNotice(config: GeneratedNoticeConfigEntry, licenseText: string): string {
  const copyrights = config.copyrights ?? [];
  let rendered = licenseText;
  if (copyrights.length > 0) {
    const block = copyrights.join("\n");
    const placeholder = /^Copyright[^\n]*(?:<year>|<copyright holders>|<owner>)[^\n]*$/m;
    if (placeholder.test(rendered)) {
      rendered = rendered.replace(placeholder, block);
    } else if (config.licenseId === "ISC") {
      rendered = rendered.replace(/^(?:Copyright[^\n]*\n)+/m, `${block}\n`);
    } else {
      rendered = `${block}\n\n${rendered}`;
    }
  }
  return [...(config.preamble ?? []), rendered].join("\n\n").trim();
}

async function generatedNoticeText(
  configs: ReadonlyArray<GeneratedNoticeConfigEntry>,
  configDirectory: string,
): Promise<string> {
  const sections = await Promise.all(
    configs.map(async (config) => {
      const details = await readSpdxLicense(configDirectory, config.licenseId);
      if (!details) {
        throw new Error(
          `SPDX license template ${config.licenseId} is missing. Run \`vp run licenses:sync\` and commit ${SPDX_TEMPLATE_DIRECTORY}.`,
        );
      }
      return renderGeneratedNotice(config, details.licenseText);
    }),
  );
  return sections.join("\n\n---\n\n");
}

export async function syncThirdPartyLicenseNotices(configFile: string | URL): Promise<void> {
  const { config, directory } = await readConfig(configFile);
  const allNotices = [
    ...config.customNotices.flatMap((notice) => notice.generatedNotices ?? []),
    ...config.packageOverrides.flatMap((override) => override.generatedNotices ?? []),
  ];
  const licenseIds = [...new Set(allNotices.map((notice) => notice.licenseId))].sort(compareLocale);
  await Promise.all(
    licenseIds.map(async (licenseId) => {
      if (!(await readSpdxLicense(directory, licenseId))) {
        await downloadSpdxLicense(directory, licenseId);
      }
    }),
  );
}

async function readPackageJson(packageJsonPath: string): Promise<PackageJson> {
  const value: unknown = JSON.parse(await NodeFSP.readFile(packageJsonPath, "utf8"));
  if (!isRecord(value)) throw new Error(`Package manifest is not an object: ${packageJsonPath}`);
  return value as PackageJson;
}

async function findPackageRoot(
  resolvedPath: string,
  expectedName?: string,
): Promise<{ readonly packageJson: PackageJson; readonly packageRoot: string } | null> {
  let current = NodePath.dirname(resolvedPath);
  const { root } = NodePath.parse(current);

  while (current !== root) {
    try {
      const packageJson = await readPackageJson(NodePath.join(current, "package.json"));
      const matches =
        expectedName !== undefined
          ? packageJson.name === expectedName
          : typeof packageJson.name === "string" && typeof packageJson.version === "string";
      if (matches) return { packageJson, packageRoot: await NodeFSP.realpath(current) };
    } catch (error) {
      if (!isMissingPathError(error)) throw error;
    }
    current = NodePath.dirname(current);
  }
  return null;
}

async function resolveDependencyPackage(
  dependencyName: string,
  fromPackageJsonPath: string,
): Promise<{ readonly packageJson: PackageJson; readonly packageRoot: string } | null> {
  const requireFromPackage = NodeModule.createRequire(fromPackageJsonPath);
  for (const candidate of [`${dependencyName}/package.json`, dependencyName]) {
    try {
      const found = await findPackageRoot(requireFromPackage.resolve(candidate), dependencyName);
      if (found) return found;
    } catch (error) {
      const code = errorCode(error);
      if (code !== "MODULE_NOT_FOUND" && code !== "ERR_PACKAGE_PATH_NOT_EXPORTED") throw error;
    }
  }

  let current = NodePath.dirname(fromPackageJsonPath);
  const { root } = NodePath.parse(current);
  while (true) {
    const packageRoot = NodePath.join(current, "node_modules", dependencyName);
    try {
      const packageJson = await readPackageJson(NodePath.join(packageRoot, "package.json"));
      if (packageJson.name === dependencyName) {
        return { packageJson, packageRoot: await NodeFSP.realpath(packageRoot) };
      }
    } catch (error) {
      if (!isMissingPathError(error)) throw error;
    }
    if (current === root) break;
    current = NodePath.dirname(current);
  }
  return null;
}

function dependencyNames(packageJson: PackageJson): ReadonlyArray<string> {
  return [
    ...new Set([
      ...Object.keys(packageJson.dependencies ?? {}),
      ...Object.keys(packageJson.optionalDependencies ?? {}),
    ]),
  ].sort(compareLocale);
}

function exportTargets(value: unknown, underTypesCondition = false): ReadonlyArray<ExportTarget> {
  if (typeof value === "string") return [{ path: value, underTypesCondition }];
  if (Array.isArray(value))
    return value.flatMap((item) => exportTargets(item, underTypesCondition));
  if (!isRecord(value)) return [];
  return Object.entries(value).flatMap(([key, item]) =>
    exportTargets(item, underTypesCondition || key.startsWith("types") || key === "typings"),
  );
}

const isTypeDeclaration = (target: ExportTarget) =>
  target.underTypesCondition ||
  /\.d\.[cm]?ts$/u.test(target.path) ||
  target.path === "./package.json";
const isDeclared = (value: unknown) =>
  typeof value === "string"
    ? value.trim() !== ""
    : value !== null && typeof value === "object" && Object.keys(value).length > 0;

async function fileExists(path: string): Promise<boolean> {
  try {
    await NodeFSP.access(path);
    return true;
  } catch {
    return false;
  }
}

/** Type declarations plus no JS entry mean nothing ships; a types name/condition alone does not prove that. */
async function isTypeOnlyPackage(packageJson: PackageJson, packageRoot: string): Promise<boolean> {
  const targets = exportTargets(packageJson.exports);
  const declaresTypes =
    isDeclared(packageJson.types) ||
    isDeclared(packageJson.typings) ||
    targets.some(isTypeDeclaration);
  if (!declaresTypes) return false;
  const entries = [
    packageJson.main,
    packageJson.module,
    packageJson.browser,
    packageJson["react-native"],
    packageJson.bin,
    packageJson.style,
    packageJson.sass,
  ];
  if (entries.some(isDeclared) || targets.some((target) => !isTypeDeclaration(target))) {
    return false;
  }
  // Without `exports`, Node still loads the package's index file, an empty `main` included.
  if (packageJson.exports !== undefined && packageJson.exports !== null) return true;
  for (const indexFile of ["index.js", "index.json", "index.node"]) {
    if (await fileExists(NodePath.join(packageRoot, indexFile))) return false;
  }
  return true;
}

async function collectProductionDependencyPackages(
  packageManifests: ReadonlyArray<ThirdPartyLicensePackageManifest>,
): Promise<Map<string, CollectedPackage>> {
  const byIdentity = new Map<string, CollectedPackage>();
  const visited = new Set<string>();

  const visitManifest = async (packageJsonPath: string, bundle: string): Promise<void> => {
    const packageJson = await readPackageJson(packageJsonPath);
    for (const dependencyName of dependencyNames(packageJson)) {
      const resolved = await resolveDependencyPackage(dependencyName, packageJsonPath);
      if (!resolved) continue;
      const visitKey = `${bundle}:${resolved.packageRoot}`;
      if (visited.has(visitKey)) continue;
      visited.add(visitKey);

      const name = packageName(resolved.packageJson, dependencyName);
      // Type-only packages ship nothing, but what they depend on may, so keep walking.
      if (
        !name.startsWith(FIRST_PARTY_PACKAGE_PREFIX) &&
        !(await isTypeOnlyPackage(resolved.packageJson, resolved.packageRoot))
      ) {
        recordPackage(byIdentity, resolved.packageJson, resolved.packageRoot, bundle);
      }
      await visitManifest(NodePath.join(resolved.packageRoot, "package.json"), bundle);
    }
  };

  for (const manifest of packageManifests) {
    await visitManifest(asPath(manifest.path), manifest.bundle);
  }
  return byIdentity;
}

function moduleFilePath(moduleId: string): string | null {
  if (moduleId.includes("\0")) return null;
  const withoutQuery = moduleId.split(/[?#]/, 1)[0] ?? moduleId;
  const viteFilePath = withoutQuery.startsWith("/@fs/")
    ? withoutQuery.slice("/@fs/".length)
    : withoutQuery;
  const filePath = withoutQuery.startsWith("file:")
    ? NodeURL.fileURLToPath(withoutQuery)
    : /^[A-Za-z]:[\\/]/.test(viteFilePath)
      ? viteFilePath
      : NodePath.resolve("/", viteFilePath);
  return filePath.replaceAll("\\", "/").includes("/node_modules/") ? filePath : null;
}

async function addBundledModulePackages(
  byIdentity: Map<string, CollectedPackage>,
  moduleIds: ReadonlyArray<string>,
  bundle: string,
): Promise<void> {
  for (const moduleId of moduleIds) {
    const filePath = moduleFilePath(moduleId);
    if (!filePath) continue;
    let found: Awaited<ReturnType<typeof findPackageRoot>>;
    try {
      found = await findPackageRoot(await NodeFSP.realpath(filePath));
    } catch (error) {
      if (isMissingPathError(error)) continue;
      throw error;
    }
    if (!found || typeof found.packageJson.name !== "string") continue;
    if (found.packageJson.name.startsWith(FIRST_PARTY_PACKAGE_PREFIX)) continue;
    recordPackage(byIdentity, found.packageJson, found.packageRoot, bundle);
  }
}

function normalizeLicense(packageJson: PackageJson): string | null {
  if (typeof packageJson.license === "string" && packageJson.license.trim().length > 0) {
    return packageJson.license.trim();
  }
  if (isRecord(packageJson.license) && typeof packageJson.license.type === "string") {
    return packageJson.license.type.trim() || null;
  }
  const declared = Array.isArray(packageJson.license) ? packageJson.license : packageJson.licenses;
  if (!Array.isArray(declared)) return null;
  const licenses = declared
    .map((entry) =>
      typeof entry === "string"
        ? entry.trim()
        : isRecord(entry) && typeof entry.type === "string"
          ? entry.type.trim()
          : "",
    )
    .filter(Boolean);
  return licenses.length > 0 ? licenses.join(" OR ") : null;
}

function normalizeRepositoryUrl(value: unknown): string | null {
  const raw =
    typeof value === "string"
      ? value
      : isRecord(value) && typeof value.url === "string"
        ? value.url
        : null;
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.startsWith("github:")) return `https://github.com/${trimmed.slice(7)}`;
  const normalized = trimmed
    .replace(/^git\+ssh:\/\/git@github\.com\//, "https://github.com/")
    .replace(/^git\+/, "")
    .replace(/^git@github\.com:/, "https://github.com/")
    .replace(/^ssh:\/\/(?:git@)?github\.com\//, "https://github.com/")
    .replace(/^git:\/\/github\.com\//, "https://github.com/")
    .replace(/#.*$/, "")
    .replace(/\.git$/, "");
  return /^[\w.-]+\/[\w.-]+$/.test(normalized) ? `https://github.com/${normalized}` : normalized;
}

const packageSourceUrl = (packageJson: PackageJson) =>
  typeof packageJson.homepage === "string" && packageJson.homepage.trim().length > 0
    ? packageJson.homepage.trim()
    : normalizeRepositoryUrl(packageJson.repository);

async function readPackageNoticeText(packageRoot: string): Promise<string | null> {
  const noticeFiles: string[] = [];
  const collect = async (directory: string, depth: number): Promise<void> => {
    const entries = await NodeFSP.readdir(
      directory ? NodePath.join(packageRoot, directory) : packageRoot,
      { withFileTypes: true },
    );
    const isLicenseDir = NodePath.basename(directory).toLowerCase() === "licenses";
    await Promise.all(
      entries.map(async (entry) => {
        const relativePath = directory ? NodePath.join(directory, entry.name) : entry.name;
        if (
          entry.isFile() &&
          (isNoticeTextFile(entry.name) ||
            (isLicenseDir &&
              NOTICE_TEXT_EXTENSIONS.has(NodePath.extname(entry.name).toLowerCase())))
        ) {
          noticeFiles.push(relativePath);
        } else if (
          depth > 0 &&
          entry.isDirectory() &&
          entry.name !== "node_modules" &&
          entry.name !== ".git"
        ) {
          await collect(relativePath, depth - 1);
        }
      }),
    );
  };
  await collect("", 3);
  noticeFiles.sort(compareLocale);
  if (noticeFiles.length === 0) return null;

  const contents = await Promise.all(
    noticeFiles.map(async (fileName) => {
      const text = (await NodeFSP.readFile(NodePath.join(packageRoot, fileName), "utf8")).trim();
      if (!text) return null;
      return noticeFiles.length === 1 ? text : `${fileName}\n\n${text}`;
    }),
  );
  const sections = contents.filter((section): section is string => section !== null);
  return sections.length > 0 ? sections.join("\n\n---\n\n") : null;
}

function repositoryNoticeKey(packageJson: PackageJson, license: string): string | null {
  const repositoryUrl = normalizeRepositoryUrl(packageJson.repository);
  return repositoryUrl ? `${repositoryUrl.toLowerCase()}\n${license.toLowerCase()}` : null;
}

function packageNoticeText(
  packageRoot: string,
  cache: Map<string, Promise<string | null>>,
): Promise<string | null> {
  const existing = cache.get(packageRoot);
  if (existing) return existing;
  const notice = readPackageNoticeText(packageRoot);
  cache.set(packageRoot, notice);
  return notice;
}

async function collectRepositoryNotices(
  byIdentity: Map<string, CollectedPackage>,
  packageNotices: Map<string, Promise<string | null>>,
): Promise<ReadonlyMap<string, string>> {
  const notices = new Map<string, string>();
  const candidates = await Promise.all(
    [...byIdentity.values()].map(async (collected) => {
      const license = normalizeLicense(collected.packageJson);
      if (!license) return null;
      const key = repositoryNoticeKey(collected.packageJson, license);
      if (!key) return null;
      const noticeText = await packageNoticeText(collected.packageRoot, packageNotices);
      return noticeText ? { key, noticeText } : null;
    }),
  );
  for (const candidate of candidates) {
    if (candidate && !notices.has(candidate.key)) notices.set(candidate.key, candidate.noticeText);
  }
  return notices;
}

function findPackageOverride(
  overrides: ReadonlyArray<PackageNoticeOverrideConfigEntry>,
  name: string,
  version: string,
  packageJson: PackageJson,
): PackageNoticeOverrideConfigEntry | undefined {
  const repositoryUrl = normalizeRepositoryUrl(packageJson.repository)?.toLowerCase();
  const matchesRepository = (override: PackageNoticeOverrideConfigEntry) =>
    repositoryUrl !== undefined &&
    override.repositoryUrl !== undefined &&
    normalizeRepositoryUrl(override.repositoryUrl)?.toLowerCase() === repositoryUrl;
  return (
    overrides.find((override) => override.name === name && override.version === version) ??
    overrides.find((override) => override.name === name && override.version === undefined) ??
    overrides.find((override) => matchesRepository(override) && override.version === version) ??
    overrides.find((override) => matchesRepository(override) && override.version === undefined)
  );
}

async function packageEntry(
  collected: CollectedPackage,
  config: ThirdPartyLicensesConfig,
  configDirectory: string,
  packageNotices: Map<string, Promise<string | null>>,
  repositoryNotices: ReadonlyMap<string, string>,
): Promise<ThirdPartyLicenseEntry> {
  const name = packageName(collected.packageJson, NodePath.basename(collected.packageRoot));
  const version = packageVersion(collected.packageJson);
  const override = findPackageOverride(
    config.packageOverrides,
    name,
    version,
    collected.packageJson,
  );
  const license = override?.license ?? normalizeLicense(collected.packageJson);
  if (!license || /^(?:unlicensed|proprietary)$/i.test(license)) {
    throw new Error(
      `${name}@${version} does not declare a distributable license. Add a package override in the third-party license config if the package publishes its notice elsewhere.`,
    );
  }

  const repositoryKey = repositoryNoticeKey(collected.packageJson, license);
  const noticeText = override?.generatedNotices
    ? await generatedNoticeText(override.generatedNotices, configDirectory)
    : override?.noticeFile
      ? (
          await NodeFSP.readFile(NodePath.resolve(REPO_ROOT_DIRECTORY, override.noticeFile), "utf8")
        ).trim()
      : ((await packageNoticeText(collected.packageRoot, packageNotices)) ??
        (repositoryKey ? repositoryNotices.get(repositoryKey) : undefined));
  if (!noticeText) {
    throw new Error(
      `${name}@${version} does not include a license or notice file. Add a package override with "noticeFile" or "generatedNotice" in the third-party license config.`,
    );
  }

  return {
    bundles: [...collected.bundles].sort(compareLocale),
    kind: "package",
    license,
    name,
    noticeText,
    sourceUrl: override?.sourceUrl ?? packageSourceUrl(collected.packageJson),
    version,
  };
}

async function customEntries(
  config: ThirdPartyLicensesConfig,
  configDirectory: string,
  includedBundles: ReadonlySet<string>,
): Promise<ReadonlyArray<ThirdPartyLicenseEntry>> {
  const deviceToolVersions: unknown = JSON.parse(
    await NodeFSP.readFile(
      new URL("../../apps/server/src/device/deviceToolVersions.json", import.meta.url),
      "utf8",
    ),
  );
  if (!isRecord(deviceToolVersions)) throw new Error("Device tool versions must be an object.");
  return Promise.all(
    config.customNotices
      .filter((notice) => {
        const activeBundles = notice.includeInBundles ?? notice.bundles;
        return activeBundles === undefined || activeBundles.some((b) => includedBundles.has(b));
      })
      .map(async (notice) => {
        const noticeText = notice.generatedNotices
          ? await generatedNoticeText(notice.generatedNotices, configDirectory)
          : (
              await Promise.all(
                notice.noticeFiles!.map(async (noticeFile) => {
                  const contents = (
                    await NodeFSP.readFile(
                      NodePath.resolve(REPO_ROOT_DIRECTORY, noticeFile),
                      "utf8",
                    )
                  ).trim();
                  if (!contents) {
                    throw new Error(`Custom third-party notice "${notice.name}" is empty.`);
                  }
                  return contents;
                }),
              )
            ).join("\n\n---\n\n");
        if (!noticeText) {
          throw new Error(`Custom third-party notice "${notice.name}" is empty.`);
        }
        return {
          bundles: [...(notice.bundles ?? ["assets"])].sort(compareLocale),
          kind: "custom" as const,
          license: notice.license,
          name: notice.name,
          noticeText,
          sourceUrl: notice.sourceUrl ?? null,
          version:
            readStringField(deviceToolVersions, notice.name, "Device tool versions", false) ??
            notice.version ??
            null,
        };
      }),
  );
}

const entrySort = (left: ThirdPartyLicenseEntry, right: ThirdPartyLicenseEntry) =>
  compareLocale(left.name, right.name) ||
  compareLocale(left.version ?? "", right.version ?? "") ||
  compareLocale(left.kind, right.kind);

function assertUniqueEntries(entries: ReadonlyArray<ThirdPartyLicenseEntry>): void {
  const identities = new Set<string>();
  for (const entry of entries) {
    const identity = JSON.stringify([entry.kind, entry.name, entry.version]);
    if (identities.has(identity)) {
      throw new Error(
        `Third-party license generation found a duplicate ${entry.kind} notice for ${entry.name}${entry.version ? `@${entry.version}` : ""}.`,
      );
    }
    identities.add(identity);
  }
}

export async function generateThirdPartyLicenseManifest(input: {
  readonly configFile?: string | URL;
  readonly packageManifests: ReadonlyArray<ThirdPartyLicensePackageManifest>;
  readonly bundledModuleIds?: ReadonlyArray<string>;
  readonly bundleName?: string;
}): Promise<ThirdPartyLicenseManifest> {
  const [{ config, directory }, byIdentity] = await Promise.all([
    readConfig(input.configFile),
    collectProductionDependencyPackages(input.packageManifests),
  ]);
  if (input.bundledModuleIds && input.bundleName) {
    await addBundledModulePackages(byIdentity, input.bundledModuleIds, input.bundleName);
  }

  const packageNotices = new Map<string, Promise<string | null>>();
  const repositoryNotices = await collectRepositoryNotices(byIdentity, packageNotices);
  const results = await Promise.allSettled(
    [...byIdentity.values()].map((collected) =>
      packageEntry(collected, config, directory, packageNotices, repositoryNotices),
    ),
  );
  const packageEntries: ThirdPartyLicenseEntry[] = [];
  const failures: string[] = [];
  for (const result of results) {
    if (result.status === "fulfilled") packageEntries.push(result.value);
    else
      failures.push(result.reason instanceof Error ? result.reason.message : String(result.reason));
  }
  if (failures.length > 0) {
    throw new Error(
      `Third-party license generation found ${failures.length} invalid package notice${failures.length === 1 ? "" : "s"}:\n${failures.map((failure) => `- ${failure}`).join("\n")}`,
    );
  }
  const includedBundles = new Set(input.packageManifests.map((manifest) => manifest.bundle));
  if (input.bundleName) includedBundles.add(input.bundleName);
  const manualEntries = await customEntries(config, directory, includedBundles);
  const entries = [...packageEntries, ...manualEntries].sort(entrySort);
  assertUniqueEntries(entries);
  return { schemaVersion: 1, entries };
}

function moduleIdsFromBundle(bundle: unknown): ReadonlyArray<string> {
  const ids = new Set<string>();
  if (!isRecord(bundle)) return [];
  for (const output of Object.values(bundle)) {
    if (!isRecord(output) || output.type !== "chunk" || !isRecord(output.modules)) continue;
    for (const id of Object.keys(output.modules)) ids.add(id);
  }
  return [...ids];
}

export function thirdPartyLicensesPlugin(options: ThirdPartyLicensesPluginOptions): Plugin {
  return {
    name: "deckcode:third-party-licenses",
    configureServer(server) {
      let manifestPromise: Promise<ThirdPartyLicenseManifest> | null = null;
      server.middlewares.use((request, response, next) => {
        if (request.url?.split("?", 1)[0] !== `/${THIRD_PARTY_LICENSES_FILE_NAME}`) {
          next();
          return;
        }
        manifestPromise ??= generateThirdPartyLicenseManifest({
          packageManifests: options.packageManifests,
          bundleName: options.bundleName,
          ...(options.configFile !== undefined ? { configFile: options.configFile } : {}),
        }).catch((error: unknown) => {
          manifestPromise = null;
          throw error;
        });
        void manifestPromise.then(
          (manifest) => {
            response.statusCode = 200;
            response.setHeader("Content-Type", "application/json; charset=utf-8");
            response.setHeader("Cache-Control", "no-store");
            response.end(`${JSON.stringify(manifest)}\n`);
          },
          (error: unknown) => {
            next(error instanceof Error ? error : new Error(String(error)));
          },
        );
      });
    },
    async generateBundle(_outputOptions, bundle) {
      const manifest = await generateThirdPartyLicenseManifest({
        packageManifests: options.packageManifests,
        bundledModuleIds: moduleIdsFromBundle(bundle),
        bundleName: options.bundleName,
        ...(options.configFile !== undefined ? { configFile: options.configFile } : {}),
      });
      this.emitFile({
        type: "asset",
        fileName: THIRD_PARTY_LICENSES_FILE_NAME,
        source: `${JSON.stringify(manifest)}\n`,
      });
    },
  };
}
