import {
  CustomizeRpcError,
  type MarketplaceSkillItem,
  type SkillCreateInput,
  type SkillDeleteInput,
  type SkillDetail,
  type SkillFileEntry,
  type SkillImportInput,
  type SkillImportPreviewResult,
  type SkillMarketplaceCategory,
  type SkillReadInput,
  type SkillScope,
  type SkillSource,
  type SkillSummary,
  type SkillToggleInput,
  type SkillUpdateInput,
  type SkillsListInput,
  type SkillsListResult,
  type SkillsMarketplaceListInput,
  type SkillsMarketplaceListResult,
} from "@von/contracts";
import * as Context from "effect/Context";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Path from "effect/Path";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import * as NodeOS from "node:os";
import { fetch as undiciFetch } from "undici";
import { parse as parseYamlDocument, stringify as stringifyYaml } from "yaml";

import rawSkillsIndex from "./skills-index.json" with { type: "json" };

interface SkillPreferenceRow {
  readonly skill_id: string;
  readonly enabled: number;
  readonly source: string;
  readonly source_url: string | null;
  readonly updated_at: string;
}

const FRONTMATTER_PATTERN = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/;
const isCustomizeRpcError = Schema.is(CustomizeRpcError);

function toRpcError(cause: unknown): CustomizeRpcError {
  if (isCustomizeRpcError(cause)) return cause;
  const message =
    cause && typeof cause === "object" && "message" in cause && typeof cause.message === "string"
      ? cause.message
      : String(cause);
  return new CustomizeRpcError({ message });
}

function slugifySkillName(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "custom-skill";
}

function parseSkillMarkdown(
  raw: string,
  fallbackName: string,
): {
  readonly name: string;
  readonly description: string;
  readonly body: string;
} {
  const match = FRONTMATTER_PATTERN.exec(raw);
  if (!match) {
    return {
      name: fallbackName,
      description: "",
      body: raw.trimStart(),
    };
  }
  const frontmatterText = match[1] ?? "";
  const body = raw.slice(match[0].length);
  try {
    const parsed = parseYamlDocument(frontmatterText) as Record<string, unknown> | null;
    const name =
      parsed && typeof parsed.name === "string" && parsed.name.trim()
        ? parsed.name.trim()
        : fallbackName;
    const description =
      parsed && typeof parsed.description === "string" ? parsed.description.trim() : "";
    return { name, description, body };
  } catch {
    return { name: fallbackName, description: "", body };
  }
}

function formatSkillMarkdown(name: string, description: string, body: string): string {
  const yaml = stringifyYaml({ name: name.trim(), description: description.trim() }).trimEnd();
  const cleanBody = body.replace(/^\r?\n+/, "");
  return `---\n${yaml}\n---\n\n${cleanBody}\n`;
}

function makeSkillId(scope: SkillScope, directory: string): string {
  return `${scope}:${directory}`;
}

function parseGitHubUrl(rawUrl: string): {
  readonly rawSkillUrl: string;
  readonly owner?: string;
  readonly repo?: string;
  readonly branch?: string;
  readonly subPath?: string;
} {
  const trimmed = rawUrl.trim();
  const treeMatch = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/tree\/([^/]+)(?:\/(.*))?$/i.exec(
    trimmed,
  );
  if (treeMatch) {
    const [, owner, repo, branch, subPath = ""] = treeMatch;
    const cleanSub = subPath.replace(/\/+$/, "");
    const skillPath = cleanSub ? `${cleanSub}/SKILL.md` : "SKILL.md";
    return {
      rawSkillUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${skillPath}`,
      owner: owner!,
      repo: repo!,
      branch: branch!,
      subPath: cleanSub,
    };
  }
  const blobMatch = /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/blob\/([^/]+)\/(.*)$/i.exec(
    trimmed,
  );
  if (blobMatch) {
    const [, owner, repo, branch, filePath] = blobMatch;
    return {
      rawSkillUrl: `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${filePath}`,
      owner: owner!,
      repo: repo!,
      branch: branch!,
      subPath: filePath!.replace(/\/?SKILL\.md$/i, ""),
    };
  }
  const repoMatch = /^https?:\/\/github\.com\/([^/]+)\/([^/]+?)(?:\.git)?\/?$/i.exec(trimmed);
  if (repoMatch) {
    const [, owner, repo] = repoMatch;
    return {
      rawSkillUrl: `https://raw.githubusercontent.com/${owner}/${repo}/main/SKILL.md`,
      owner: owner!,
      repo: repo!,
      branch: "main",
      subPath: "",
    };
  }
  return { rawSkillUrl: trimmed };
}

async function fetchTextAsync(url: string): Promise<string> {
  const response = await undiciFetch(url);
  if (!response.ok) {
    throw new Error(`Failed to fetch SKILL.md (${response.status}) from ${url}`);
  }
  return await response.text();
}

async function fetchGitHubFolderFilesAsync(
  owner: string,
  repo: string,
  branch: string,
  subPath: string,
): Promise<ReadonlyArray<{ readonly relativePath: string; readonly content: Uint8Array }>> {
  const treeUrl = `https://api.github.com/repos/${owner}/${repo}/git/trees/${branch}?recursive=1`;
  const response = await undiciFetch(treeUrl, {
    headers: { "User-Agent": "deck-code-skill-installer" },
  });
  if (!response.ok) return [];
  const data = (await response.json()) as {
    readonly tree?: ReadonlyArray<{
      readonly path?: string;
      readonly type?: string;
      readonly size?: number;
    }>;
  };
  const prefix = subPath ? `${subPath}/` : "";
  const blobs = (data.tree ?? [])
    .filter(
      (entry) =>
        entry.type === "blob" &&
        typeof entry.path === "string" &&
        entry.path.startsWith(prefix) &&
        (entry.size ?? 0) <= 512 * 1024,
    )
    .slice(0, 40);

  if (blobs.length === 0) return [];

  const downloaded: Array<{ readonly relativePath: string; readonly content: Uint8Array }> = [];
  for (const blob of blobs) {
    const fullPath = blob.path!;
    const relativePath = prefix ? fullPath.slice(prefix.length) : fullPath;
    if (!relativePath || relativePath.includes("..")) continue;
    const rawUrl = `https://raw.githubusercontent.com/${owner}/${repo}/${branch}/${fullPath}`;
    try {
      const fileRes = await undiciFetch(rawUrl);
      if (!fileRes.ok) continue;
      const buf = new Uint8Array(await fileRes.arrayBuffer());
      downloaded.push({ relativePath, content: buf });
    } catch {
      // Skip individual non-essential files if one fails.
    }
  }
  return downloaded;
}

export interface SkillRegistryServiceShape {
  readonly list: (input: SkillsListInput) => Effect.Effect<SkillsListResult, CustomizeRpcError>;
  readonly read: (input: SkillReadInput) => Effect.Effect<SkillDetail, CustomizeRpcError>;
  readonly create: (input: SkillCreateInput) => Effect.Effect<SkillSummary, CustomizeRpcError>;
  readonly update: (input: SkillUpdateInput) => Effect.Effect<SkillSummary, CustomizeRpcError>;
  readonly toggle: (input: SkillToggleInput) => Effect.Effect<void, CustomizeRpcError>;
  readonly importFromUrl: (
    input: SkillImportInput,
  ) => Effect.Effect<SkillImportPreviewResult, CustomizeRpcError>;
  readonly delete: (input: SkillDeleteInput) => Effect.Effect<void, CustomizeRpcError>;
  readonly listMarketplace: (
    input: SkillsMarketplaceListInput,
  ) => Effect.Effect<SkillsMarketplaceListResult, CustomizeRpcError>;
}

export class SkillRegistryService extends Context.Service<
  SkillRegistryService,
  SkillRegistryServiceShape
>()("von/skills/SkillRegistryService") {}

const make = Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;
  const fs = yield* FileSystem.FileSystem;
  const path = yield* Path.Path;

  const getSkillRoots = (projectPath?: string) => {
    const home = NodeOS.homedir();
    const roots: Array<{ readonly rootDir: string; readonly scope: SkillScope }> = [
      { rootDir: path.join(home, ".agents", "skills"), scope: "global" },
      { rootDir: path.join(home, ".claude", "skills"), scope: "global" },
      { rootDir: path.join(home, ".gemini", "config", "skills"), scope: "global" },
    ];
    if (projectPath?.trim()) {
      const trimmed = projectPath.trim();
      roots.push(
        { rootDir: path.join(trimmed, ".agents", "skills"), scope: "project" },
        { rootDir: path.join(trimmed, ".claude", "skills"), scope: "project" },
      );
    }
    return roots;
  };

  const listFilesRecursive = Effect.fn("SkillRegistryService.listFilesRecursive")(function* (
    dir: string,
    baseDir = dir,
  ): Effect.fn.Return<Array<SkillFileEntry>, never> {
    const entries = yield* fs.readDirectory(dir).pipe(Effect.orElseSucceed(() => [] as string[]));
    const results: Array<SkillFileEntry> = [];
    for (const name of entries) {
      const full = path.join(dir, name);
      const stat = yield* fs.stat(full).pipe(Effect.orElseSucceed(() => null));
      if (!stat) continue;
      if (stat.type === "Directory") {
        const nested = yield* listFilesRecursive(full, baseDir);
        results.push(...nested);
      } else if (stat.type === "File") {
        results.push({
          relativePath: path.relative(baseDir, full).replace(/\\/g, "/"),
          sizeBytes: Number(stat.size),
        });
      }
    }
    return results;
  });

  const scanDiskSkills = Effect.fn("SkillRegistryService.scanDiskSkills")(function* (
    projectPath?: string,
  ) {
    const roots = getSkillRoots(projectPath);
    const found: Array<{
      readonly scope: SkillScope;
      readonly directory: string;
      readonly skillFilePath: string;
      readonly name: string;
      readonly description: string;
      readonly body: string;
      readonly rawContent: string;
      readonly files: Array<SkillFileEntry>;
      readonly updatedAt: string;
    }> = [];
    const seenDirs = new Set<string>();
    const seenScopedNames = new Set<string>();
    const fallbackIso = DateTime.formatIso(yield* DateTime.now);

    for (const { rootDir, scope } of roots) {
      const entries = yield* fs
        .readDirectory(rootDir)
        .pipe(Effect.orElseSucceed(() => [] as string[]));
      for (const name of entries) {
        const skillDir = path.join(rootDir, name);
        const dirStat = yield* fs.stat(skillDir).pipe(Effect.orElseSucceed(() => null));
        if (!dirStat || (dirStat.type !== "Directory" && dirStat.type !== "SymbolicLink")) continue;

        const resolvedDir = yield* fs.realPath(skillDir).pipe(Effect.orElseSucceed(() => skillDir));
        if (seenDirs.has(resolvedDir)) continue;

        const skillFilePath = path.join(skillDir, "SKILL.md");
        const fileStat = yield* fs.stat(skillFilePath).pipe(Effect.orElseSucceed(() => null));
        if (!fileStat || fileStat.type !== "File") continue;

        seenDirs.add(resolvedDir);
        const rawContent = yield* fs
          .readFileString(skillFilePath)
          .pipe(Effect.orElseSucceed(() => ""));
        if (!rawContent) continue;

        const parsed = parseSkillMarkdown(rawContent, name);
        const scopedNameKey = `${scope}:${parsed.name.trim().toLowerCase()}`;
        if (seenScopedNames.has(scopedNameKey)) continue;
        seenScopedNames.add(scopedNameKey);

        const files = yield* listFilesRecursive(skillDir);
        const updatedAt = Option.match(fileStat.mtime, {
          onNone: () => fallbackIso,
          onSome: (date) => date.toISOString(),
        });

        found.push({
          scope,
          directory: skillDir,
          skillFilePath,
          name: parsed.name,
          description: parsed.description,
          body: parsed.body,
          rawContent,
          files,
          updatedAt,
        });
      }
    }
    return found;
  });

  const writeSkillFile = Effect.fn("SkillRegistryService.writeSkillFile")(function* (
    skillDir: string,
    skillFilePath: string,
    content: string,
  ) {
    yield* fs.makeDirectory(skillDir, { recursive: true }).pipe(Effect.mapError(toRpcError));
    yield* fs.writeFileString(skillFilePath, content).pipe(Effect.mapError(toRpcError));
    return DateTime.formatIso(yield* DateTime.now);
  });

  const readPreferences = () =>
    sql<SkillPreferenceRow>`
      SELECT skill_id, enabled, source, source_url, updated_at
      FROM skill_preferences
    `.pipe(
      Effect.map((rows) => new Map(rows.map((r) => [r.skill_id, r]))),
      Effect.mapError(toRpcError),
    );

  const upsertPreference = Effect.fn("SkillRegistryService.upsertPreference")(function* (input: {
    readonly skillId: string;
    readonly enabled: boolean;
    readonly source: SkillSource;
    readonly sourceUrl: string | null;
  }) {
    const now = DateTime.formatIso(yield* DateTime.now);
    return yield* sql`
      INSERT INTO skill_preferences (skill_id, enabled, source, source_url, updated_at)
      VALUES (${input.skillId}, ${input.enabled ? 1 : 0}, ${input.source}, ${input.sourceUrl}, ${now})
      ON CONFLICT(skill_id) DO UPDATE SET
        enabled = excluded.enabled,
        source = excluded.source,
        source_url = COALESCE(excluded.source_url, skill_preferences.source_url),
        updated_at = excluded.updated_at
    `.pipe(Effect.asVoid, Effect.mapError(toRpcError));
  });

  const list: SkillRegistryServiceShape["list"] = Effect.fn("SkillRegistryService.list")(
    function* (input) {
      const prefs = yield* readPreferences();
      const diskSkills = yield* scanDiskSkills(input.projectPath);

      const skills: Array<SkillSummary> = diskSkills.map((s) => {
        const id = makeSkillId(s.scope, s.directory);
        const pref = prefs.get(id);
        const source: SkillSource =
          pref?.source === "github" || pref?.source === "builtin" || pref?.source === "custom"
            ? pref.source
            : s.scope === "builtin"
              ? "builtin"
              : "custom";
        return {
          id,
          name: s.name,
          description: s.description,
          scope: s.scope,
          source,
          enabled: pref ? pref.enabled !== 0 : true,
          directory: s.directory,
          skillFilePath: s.skillFilePath,
          hasScripts: s.files.some((f) => f.relativePath.startsWith("scripts/")),
          sourceUrl: pref?.source_url ?? null,
          updatedAt: s.updatedAt,
        };
      });

      skills.sort((a, b) => a.name.localeCompare(b.name));
      return { skills };
    },
  );

  const read: SkillRegistryServiceShape["read"] = Effect.fn("SkillRegistryService.read")(
    function* (input) {
      const prefs = yield* readPreferences();
      const diskSkills = yield* scanDiskSkills(input.projectPath);
      const match = diskSkills.find((s) => makeSkillId(s.scope, s.directory) === input.skillId);
      if (!match) {
        return yield* new CustomizeRpcError({ message: `Skill not found: ${input.skillId}` });
      }
      const pref = prefs.get(input.skillId);
      const source: SkillSource =
        pref?.source === "github" || pref?.source === "builtin" || pref?.source === "custom"
          ? pref.source
          : "custom";
      return {
        id: input.skillId,
        name: match.name,
        description: match.description,
        scope: match.scope,
        source,
        enabled: pref ? pref.enabled !== 0 : true,
        directory: match.directory,
        skillFilePath: match.skillFilePath,
        hasScripts: match.files.some((f) => f.relativePath.startsWith("scripts/")),
        sourceUrl: pref?.source_url ?? null,
        updatedAt: match.updatedAt,
        body: match.body,
        rawContent: match.rawContent,
        files: match.files,
      };
    },
  );

  const create: SkillRegistryServiceShape["create"] = Effect.fn("SkillRegistryService.create")(
    function* (input) {
      if (input.scope === "project" && !input.projectPath?.trim()) {
        return yield* new CustomizeRpcError({
          message: "Select or open a project to create a project-scoped skill.",
        });
      }
      const slug = slugifySkillName(input.name);
      const baseRoot =
        input.scope === "project"
          ? path.join(input.projectPath!.trim(), ".agents", "skills")
          : path.join(NodeOS.homedir(), ".agents", "skills");
      const skillDir = path.join(baseRoot, slug);
      const skillFilePath = path.join(skillDir, "SKILL.md");
      const content = formatSkillMarkdown(input.name, input.description, input.body);

      const updatedAt = yield* writeSkillFile(skillDir, skillFilePath, content);

      const id = makeSkillId(input.scope, skillDir);
      yield* upsertPreference({
        skillId: id,
        enabled: true,
        source: "custom",
        sourceUrl: null,
      });

      return {
        id,
        name: input.name.trim(),
        description: input.description.trim(),
        scope: input.scope,
        source: "custom",
        enabled: true,
        directory: skillDir,
        skillFilePath,
        hasScripts: false,
        sourceUrl: null,
        updatedAt,
      };
    },
  );

  const update: SkillRegistryServiceShape["update"] = Effect.fn("SkillRegistryService.update")(
    function* (input) {
      const existing = yield* read({
        skillId: input.skillId,
        ...(input.projectPath ? { projectPath: input.projectPath } : {}),
      });
      const content = formatSkillMarkdown(input.name, input.description, input.body);
      const updatedAt = yield* writeSkillFile(existing.directory, existing.skillFilePath, content);
      return {
        ...existing,
        name: input.name.trim(),
        description: input.description.trim(),
        updatedAt,
      };
    },
  );

  const toggle: SkillRegistryServiceShape["toggle"] = Effect.fn("SkillRegistryService.toggle")(
    function* (input) {
      const prefs = yield* readPreferences();
      const existing = prefs.get(input.skillId);
      const source: SkillSource =
        existing?.source === "github" || existing?.source === "builtin"
          ? existing.source
          : "custom";
      yield* upsertPreference({
        skillId: input.skillId,
        enabled: input.enabled,
        source,
        sourceUrl: existing?.source_url ?? null,
      });
    },
  );

  const importFromUrl: SkillRegistryServiceShape["importFromUrl"] = Effect.fn(
    "SkillRegistryService.importFromUrl",
  )(function* (input) {
    if (input.scope === "project" && !input.projectPath?.trim()) {
      return yield* new CustomizeRpcError({
        message: "Select or open a project to install a project-scoped skill.",
      });
    }
    const parsedUrl = parseGitHubUrl(input.url);
    const rawContent = yield* Effect.tryPromise({
      try: () => fetchTextAsync(parsedUrl.rawSkillUrl),
      catch: toRpcError,
    });

    const fallbackName = parsedUrl.subPath?.split("/").pop() || parsedUrl.repo || "imported-skill";
    const parsed = parseSkillMarkdown(rawContent, fallbackName);

    if (!input.confirm) {
      return {
        installed: false,
        name: parsed.name,
        description: parsed.description,
        rawContent,
        files: ["SKILL.md"],
        skill: null,
      };
    }

    const slug = slugifySkillName(parsed.name);
    const baseRoot =
      input.scope === "project"
        ? path.join(input.projectPath!.trim(), ".agents", "skills")
        : path.join(NodeOS.homedir(), ".agents", "skills");
    const skillDir = path.join(baseRoot, slug);
    const skillFilePath = path.join(skillDir, "SKILL.md");

    const updatedAt = yield* writeSkillFile(skillDir, skillFilePath, rawContent);

    const writtenFiles = ["SKILL.md"];
    if (parsedUrl.owner && parsedUrl.repo && parsedUrl.branch && parsedUrl.subPath) {
      const folderFiles = yield* Effect.tryPromise({
        try: () =>
          fetchGitHubFolderFilesAsync(
            parsedUrl.owner!,
            parsedUrl.repo!,
            parsedUrl.branch!,
            parsedUrl.subPath!,
          ),
        catch: toRpcError,
      }).pipe(Effect.orElseSucceed(() => []));

      for (const file of folderFiles) {
        if (file.relativePath === "SKILL.md") continue;
        const targetPath = path.join(skillDir, file.relativePath);
        yield* fs
          .makeDirectory(path.dirname(targetPath), { recursive: true })
          .pipe(Effect.mapError(toRpcError));
        yield* fs.writeFile(targetPath, file.content).pipe(Effect.mapError(toRpcError));
        writtenFiles.push(file.relativePath);
      }
    }

    const hasScripts = writtenFiles.some(
      (f) => f.startsWith("scripts/") || f.endsWith(".sh") || f.endsWith(".py"),
    );

    const id = makeSkillId(input.scope, skillDir);
    yield* upsertPreference({
      skillId: id,
      enabled: true,
      source: "github",
      sourceUrl: input.url.trim(),
    });

    const summary: SkillSummary = {
      id,
      name: parsed.name,
      description: parsed.description,
      scope: input.scope,
      source: "github",
      enabled: true,
      directory: skillDir,
      skillFilePath,
      hasScripts,
      sourceUrl: input.url.trim(),
      updatedAt,
    };

    return {
      installed: true,
      name: parsed.name,
      description: parsed.description,
      rawContent,
      files: writtenFiles,
      skill: summary,
    };
  });

  const listMarketplace: SkillRegistryServiceShape["listMarketplace"] = Effect.fn(
    "SkillRegistryService.listMarketplace",
  )(function* (input) {
    const installedResult = yield* list(
      input.projectPath ? { projectPath: input.projectPath } : {},
    );
    const bySourceUrl = new Map<string, SkillSummary>();
    const byName = new Map<string, SkillSummary>();
    for (const s of installedResult.skills) {
      if (s.sourceUrl) bySourceUrl.set(s.sourceUrl.trim().toLowerCase(), s);
      byName.set(s.name.trim().toLowerCase(), s);
    }

    const rawItems = rawSkillsIndex as ReadonlyArray<{
      readonly id: string;
      readonly name: string;
      readonly description: string;
      readonly category: SkillMarketplaceCategory;
      readonly author: string;
      readonly repo: string;
      readonly subPath: string;
      readonly sourceUrl: string;
      readonly rawSkillUrl: string;
      readonly tags: ReadonlyArray<string>;
      readonly featured: boolean;
      readonly hasScripts: boolean;
    }>;

    const skills: Array<MarketplaceSkillItem> = rawItems
      .map((item) => {
        const match =
          bySourceUrl.get(item.sourceUrl.trim().toLowerCase()) ??
          byName.get(item.name.trim().toLowerCase()) ??
          null;
        return {
          ...item,
          installed: match !== null,
          installedSkillId: match?.id ?? null,
        };
      })
      .sort((a, b) => {
        if (a.featured !== b.featured) return a.featured ? -1 : 1;
        return a.name.localeCompare(b.name);
      });

    return { skills };
  });

  const remove: SkillRegistryServiceShape["delete"] = Effect.fn("SkillRegistryService.delete")(
    function* (input) {
      const existing = yield* read({
        skillId: input.skillId,
        ...(input.projectPath ? { projectPath: input.projectPath } : {}),
      });
      if (existing.scope === "builtin") {
        return yield* new CustomizeRpcError({ message: "Built-in skills cannot be deleted." });
      }
      yield* fs
        .remove(existing.directory, { recursive: true, force: true })
        .pipe(Effect.mapError(toRpcError));
      yield* sql`
        DELETE FROM skill_preferences
        WHERE skill_id = ${input.skillId}
      `.pipe(Effect.asVoid, Effect.mapError(toRpcError));
    },
  );

  return SkillRegistryService.of({
    list,
    read,
    create,
    update,
    toggle,
    importFromUrl,
    delete: remove,
    listMarketplace,
  });
});

export const layer = Layer.effect(SkillRegistryService, make);
