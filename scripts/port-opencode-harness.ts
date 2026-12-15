// @effect-diagnostics nodeBuiltinImport:off globalConsole:off - One-time porting utility from D:\opencode to packages/harness-*.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const OPENCODE_ROOT = "D:\\opencode\\packages";
const DECK_ROOT = NodePath.resolve(import.meta.dirname, "..");

const PACKAGE_NAMES = [
  "util",
  "schema",
  "protocol",
  "client",
  "ai",
  "codemode",
  "plugin",
  "core",
] as const;

type PackageShortName = (typeof PACKAGE_NAMES)[number];

const EXCLUDED_REL_PREFIXES: Record<PackageShortName, readonly string[]> = {
  util: [],
  schema: [],
  protocol: [],
  client: ["solid/"],
  ai: [],
  codemode: [],
  plugin: ["tui/"],
  core: [
    "persistent-pty/pty-binding.ts",
    "experimental/browser-tunnel.ts",
    "plugin/provider/claude-agent/",
    "plugin/provider/gitlab.ts",
    "database/drizzle/README.md",
    "plugin/system-prompt/AGENTS.md",
    "tool/AGENTS.md",
  ],
};

function shouldExcludeFile(pkg: PackageShortName, relPosix: string): boolean {
  if (
    relPosix.endsWith(".test.ts") ||
    relPosix.endsWith(".spec.ts") ||
    relPosix.endsWith(".tear.ts") ||
    relPosix.endsWith(".bun.ts") ||
    relPosix.endsWith(".workerd.ts")
  ) {
    return true;
  }
  for (const prefix of EXCLUDED_REL_PREFIXES[pkg]) {
    if (prefix.endsWith("/") ? relPosix.startsWith(prefix) : relPosix === prefix) {
      return true;
    }
  }
  return false;
}

const OPENCODE_PKG_REGEX =
  /@opencode\/(util|schema|protocol|client|ai|codemode|plugin|core)((?:\/[^"']*)?)/g;

function rewriteImportSpecifiers(source: string): string {
  // Rewrite static ES import/export specifiers: from "@opencode/..."
  let out = source.replace(
    /(\b(?:from|import)\s*)(["'])(@opencode\/(?:util|schema|protocol|client|ai|codemode|plugin|core)(?:\/[^"']*)?)\2/g,
    (_m, prefix: string, quote: string, spec: string) =>
      `${prefix}${quote}${spec.replace(OPENCODE_PKG_REGEX, "@deckcode/harness-$1$2")}${quote}`,
  );
  // Rewrite dynamic import("@opencode/...")
  out = out.replace(
    /(\bimport\s*\(\s*)(["'])(@opencode\/(?:util|schema|protocol|client|ai|codemode|plugin|core)(?:\/[^"']*)?)\2(\s*\))/g,
    (_m, prefix: string, quote: string, spec: string, suffix: string) =>
      `${prefix}${quote}${spec.replace(OPENCODE_PKG_REGEX, "@deckcode/harness-$1$2")}${quote}${suffix}`,
  );
  return out;
}

function convertExports(
  rawExports: Record<string, unknown>,
  pkg: PackageShortName,
): Record<string, { types: string; import: string }> {
  const result: Record<string, { types: string; import: string }> = {};
  for (const [key, value] of Object.entries(rawExports)) {
    if (typeof value !== "string") continue;
    if (pkg === "plugin" && (key === "./tui" || key.startsWith("./gui-experimental"))) continue;
    if (pkg === "client" && key === "./solid") continue;
    if (!value.startsWith("./src/") || !value.endsWith(".ts")) continue;
    const distPath = "./dist/" + value.slice("./src/".length, -".ts".length) + ".js";
    result[key] = { types: value, import: distPath };
  }
  return result;
}

function buildPackageJson(pkg: PackageShortName): Record<string, unknown> {
  const sourcePkg = JSON.parse(
    NodeFS.readFileSync(NodePath.join(OPENCODE_ROOT, pkg, "package.json"), "utf8"),
  ) as {
    exports?: Record<string, unknown>;
  };
  const exportsField = convertExports(sourcePkg.exports ?? {}, pkg);

  const base = {
    name: `@deckcode/harness-${pkg}`,
    private: true,
    type: "module",
    exports: exportsField,
    scripts: {
      build: "effect-tsgo tsrs -p tsconfig.build.json",
      typecheck: "effect-tsgo tsrs --noEmit",
    },
  };

  switch (pkg) {
    case "util":
      return {
        ...base,
        imports: {
          "#global-roots": {
            types: "./src/global-roots.ts",
            default: "./dist/global-roots.js",
          },
          "#runtime-import": {
            types: "./src/runtime/import.node.ts",
            default: "./dist/runtime/import.node.js",
          },
        },
        dependencies: {
          "@effect/platform-node": "catalog:",
          "@effect/platform-node-shared": "catalog:",
          "@npmcli/arborist": "9.4.0",
          "@npmcli/config": "10.8.1",
          "cross-spawn": "7.1.2",
          effect: "catalog:",
          glob: "13.0.5",
          "mime-types": "3.0.2",
          minimatch: "10.2.5",
          "npm-package-arg": "13.0.2",
          open: "11.0.4",
          pacote: "21.5.1",
        },
        devDependencies: {
          "@types/cross-spawn": "6.0.6",
          "@types/mime-types": "3.0.1",
          "@types/node": "catalog:",
          "@types/npm-package-arg": "6.1.4",
          "@types/npmcli__arborist": "6.3.3",
          "@types/pacote": "11.1.8",
        },
      };
    case "schema":
      return {
        ...base,
        dependencies: {
          "@standard-schema/spec": "1.1.0",
          effect: "catalog:",
        },
        devDependencies: {
          "@types/node": "catalog:",
        },
      };
    case "protocol":
      return {
        ...base,
        dependencies: {
          "@deckcode/harness-schema": "workspace:*",
          effect: "catalog:",
        },
        devDependencies: {
          "@types/node": "catalog:",
        },
      };
    case "client":
      return {
        ...base,
        dependencies: {
          "@deckcode/harness-protocol": "workspace:*",
          "@deckcode/harness-schema": "workspace:*",
          effect: "catalog:",
        },
        devDependencies: {
          "@effect/platform-node": "catalog:",
          "@modelcontextprotocol/client": "2.4.0",
          "@types/node": "catalog:",
        },
      };
    case "ai":
      return {
        ...base,
        sideEffects: false,
        dependencies: {
          "@aws-sdk/credential-providers": "3.1057.0",
          "@deckcode/harness-schema": "workspace:*",
          "@smithy/eventstream-codec": "4.2.14",
          "@smithy/util-utf8": "4.2.2",
          "@standard-schema/spec": "1.1.0",
          aws4fetch: "1.0.20",
          effect: "catalog:",
          "google-auth-library": "10.9.1",
        },
        devDependencies: {
          "@effect/platform-node": "catalog:",
          "@types/node": "catalog:",
        },
      };
    case "codemode":
      return {
        ...base,
        dependencies: {
          acorn: "8.15.0",
          effect: "catalog:",
          psychoscript: "0.20.0",
        },
        devDependencies: {
          "@types/node": "catalog:",
        },
      };
    case "plugin":
      return {
        ...base,
        imports: {
          "#plugin-source": {
            types: "./src/source.node.ts",
            default: "./dist/source.node.js",
          },
        },
        dependencies: {
          "@ai-sdk/provider": "3.0.19",
          "@deckcode/harness-ai": "workspace:*",
          "@deckcode/harness-client": "workspace:*",
          "@deckcode/harness-protocol": "workspace:*",
          "@deckcode/harness-schema": "workspace:*",
          "@deckcode/harness-util": "workspace:*",
          effect: "catalog:",
        },
        devDependencies: {
          "@types/node": "catalog:",
        },
      };
    case "core":
      return {
        ...base,
        imports: {
          "#sqlite": {
            types: "./src/database/sqlite.node.ts",
            default: "./dist/database/sqlite.node.js",
          },
          "#pty": {
            types: "./src/pty/pty.node.ts",
            default: "./dist/pty/pty.node.js",
          },
          "#persistent-pty-binary": {
            types: "./src/persistent-pty/binary.node.ts",
            default: "./dist/persistent-pty/binary.node.js",
          },
          "#fff": {
            types: "./src/filesystem/fff.node.ts",
            default: "./dist/filesystem/fff.node.js",
          },
          "#photon-wasm": {
            types: "./src/image/photon-wasm.node.ts",
            default: "./dist/image/photon-wasm.node.js",
          },
          "#client-tls": {
            types: "./src/effect/client-tls/client-tls.node.ts",
            default: "./dist/effect/client-tls/client-tls.node.js",
          },
          "#websocket-constructor": {
            types: "./src/effect/websocket-constructor/websocket-constructor.node.ts",
            default: "./dist/effect/websocket-constructor/websocket-constructor.node.js",
          },
          "#config-host": {
            types: "./src/config/host.ts",
            default: "./dist/config/host.js",
          },
          "#x25519": {
            types: "./src/machine/x25519.ts",
            default: "./dist/machine/x25519.js",
          },
          "#zstd": {
            types: "./src/codemode/zstd.ts",
            default: "./dist/codemode/zstd.js",
          },
          "#v1-migration": {
            types: "./src/database/v1-migration.noop.ts",
            default: "./dist/database/v1-migration.noop.js",
          },
        },
        dependencies: {
          "@ai-sdk/provider": "3.0.19",
          "@deckcode/harness-ai": "workspace:*",
          "@deckcode/harness-codemode": "workspace:*",
          "@deckcode/harness-plugin": "workspace:*",
          "@deckcode/harness-schema": "workspace:*",
          "@deckcode/harness-util": "workspace:*",
          "@effect/platform-node": "catalog:",
          "@effect/platform-node-shared": "catalog:",
          "@effect/sql-sqlite-node": "catalog:",
          "@ff-labs/fff-node": "0.11.0",
          "@modelcontextprotocol/client": "2.4.0",
          "@modelcontextprotocol/core": "2.4.0",
          "@standard-schema/spec": "1.1.0",
          diff: "8.0.4",
          "drizzle-orm": "catalog:",
          effect: "catalog:",
          fuzzysort: "3.1.0",
          "gray-matter": "4.0.3",
          htmlparser2: "8.0.2",
          "http-proxy-agent": "7.0.2",
          "https-proxy-agent": "7.0.6",
          immer: "11.1.4",
          "jsonc-parser": "3.3.1",
          "mime-types": "3.0.2",
          "node-pty": "1.2.0-beta.15",
          undici: "catalog:",
          which: "6.0.1",
          zod: "4.6.7",
        },
        devDependencies: {
          "@types/mime-types": "3.0.1",
          "@types/node": "catalog:",
          "@types/which": "3.0.4",
        },
      };
  }
}

function copyTree(pkg: PackageShortName, srcRoot: string, destRoot: string, currentDir = ""): void {
  const absSrc = NodePath.join(srcRoot, currentDir);
  for (const entry of NodeFS.readdirSync(absSrc, { withFileTypes: true })) {
    const rel = currentDir ? `${currentDir}/${entry.name}` : entry.name;
    const relPosix = rel.replaceAll("\\", "/");
    if (entry.isDirectory()) {
      if (entry.name === "node_modules" || entry.name === "test") continue;
      if (EXCLUDED_REL_PREFIXES[pkg].some((p) => p.endsWith("/") && `${relPosix}/` === p)) {
        continue;
      }
      copyTree(pkg, srcRoot, destRoot, rel);
      continue;
    }
    if (shouldExcludeFile(pkg, relPosix)) continue;
    const srcFile = NodePath.join(srcRoot, rel);
    const destFile = NodePath.join(destRoot, rel);
    NodeFS.mkdirSync(NodePath.dirname(destFile), { recursive: true });
    if (entry.name.endsWith(".ts")) {
      const content = NodeFS.readFileSync(srcFile, "utf8");
      NodeFS.writeFileSync(destFile, rewriteImportSpecifiers(content), "utf8");
    } else {
      NodeFS.copyFileSync(srcFile, destFile);
    }
  }
}

function convertCoreTextAndMarkdownImports(coreSrcDir: string): void {
  const textAssetFilesToDelete = new Set<string>();
  const tsFiles: string[] = [];

  const collect = (dir: string) => {
    for (const entry of NodeFS.readdirSync(dir, { withFileTypes: true })) {
      const full = NodePath.join(dir, entry.name);
      if (entry.isDirectory()) collect(full);
      else if (entry.name.endsWith(".ts") && !entry.name.endsWith(".d.ts")) tsFiles.push(full);
    }
  };
  collect(coreSrcDir);

  let rewrittenCount = 0;
  for (const file of tsFiles) {
    let text = NodeFS.readFileSync(file, "utf8");
    let changed = false;

    // Strip /// <reference path="...markdown.d.ts" />
    if (text.includes("markdown.d.ts")) {
      text = text.replace(
        /^\/\/\/\s*<reference\s+path=["'][^"']*markdown\.d\.ts["']\s*\/>\r?\n?/gm,
        "",
      );
      changed = true;
    }

    const importRegex =
      /(import\s+[\w*{}\s,]+\s+from\s+)(["'])(\.[^"']+\.(?:txt|md))\2(?:\s+with\s*\{\s*type\s*:\s*["']text["']\s*\})?/g;
    text = text.replace(importRegex, (_match, prefix: string, quote: string, spec: string) => {
      const assetPath = NodePath.resolve(NodePath.dirname(file), spec);
      if (!NodeFS.existsSync(assetPath)) {
        throw new Error(`Missing text/md asset imported by ${file}: ${spec} (${assetPath})`);
      }
      const raw = NodeFS.readFileSync(assetPath, "utf8");
      const moduleTsPath = `${assetPath}.ts`;
      NodeFS.writeFileSync(moduleTsPath, `export default ${JSON.stringify(raw)};\n`, "utf8");
      textAssetFilesToDelete.add(assetPath);
      changed = true;
      rewrittenCount++;
      return `${prefix}${quote}${spec}.js${quote}`;
    });

    if (changed) {
      NodeFS.writeFileSync(file, text, "utf8");
    }
  }

  for (const asset of textAssetFilesToDelete) {
    NodeFS.rmSync(asset, { force: true });
  }
  const markdownDts = NodePath.join(coreSrcDir, "markdown.d.ts");
  if (NodeFS.existsSync(markdownDts)) {
    NodeFS.rmSync(markdownDts, { force: true });
  }
  console.log(
    `[port] Converted ${rewrittenCount} .txt/.md imports across ${textAssetFilesToDelete.size} asset modules in harness-core.`,
  );
}

for (const pkg of PACKAGE_NAMES) {
  const srcDir = NodePath.join(OPENCODE_ROOT, pkg, "src");
  const destPkgDir = NodePath.join(DECK_ROOT, "packages", `harness-${pkg}`);
  const destSrcDir = NodePath.join(destPkgDir, "src");
  NodeFS.rmSync(destPkgDir, { recursive: true, force: true });
  NodeFS.mkdirSync(destSrcDir, { recursive: true });

  copyTree(pkg, srcDir, destSrcDir);

  if (pkg === "core") {
    convertCoreTextAndMarkdownImports(destSrcDir);
  }

  NodeFS.writeFileSync(
    NodePath.join(destPkgDir, "package.json"),
    JSON.stringify(buildPackageJson(pkg), null, 2) + "\n",
    "utf8",
  );
  NodeFS.writeFileSync(
    NodePath.join(destPkgDir, "tsconfig.json"),
    JSON.stringify(
      {
        extends: "../../scripts/tsconfig.harness.json",
        include: ["src"],
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  NodeFS.writeFileSync(
    NodePath.join(destPkgDir, "tsconfig.build.json"),
    JSON.stringify(
      {
        extends: "./tsconfig.json",
        compilerOptions: {
          noEmit: false,
          rootDir: "./src",
          outDir: "./dist",
          declaration: false,
          sourceMap: true,
        },
        include: ["src"],
      },
      null,
      2,
    ) + "\n",
    "utf8",
  );
  console.log(`[port] Ported packages/harness-${pkg}`);
}
