// @effect-diagnostics nodeBuiltinImport:off globalConsole:off globalErrorInEffectFailure:off - Build runner for compiled OpenCode harness packages.
import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

const ROOT_DIR = NodePath.resolve(import.meta.dirname, "..");

const HARNESS_PACKAGES = [
  "harness-util",
  "harness-schema",
  "harness-protocol",
  "harness-client",
  "harness-ai",
  "harness-codemode",
  "harness-computer",
  "harness-plugin",
  "harness-core",
] as const;

const TSGO_SCRIPT = NodePath.join(
  ROOT_DIR,
  "node_modules",
  "@effect",
  "tsgo",
  "dist",
  "effect-tsgo.cjs",
);

function copyJsonAssets(srcDir: string, distDir: string): void {
  if (!NodeFS.existsSync(srcDir)) return;
  for (const entry of NodeFS.readdirSync(srcDir, { withFileTypes: true })) {
    const srcPath = NodePath.join(srcDir, entry.name);
    const distPath = NodePath.join(distDir, entry.name);
    if (entry.isDirectory()) {
      copyJsonAssets(srcPath, distPath);
      continue;
    }
    if (entry.name.endsWith(".json")) {
      NodeFS.mkdirSync(NodePath.dirname(distPath), { recursive: true });
      NodeFS.copyFileSync(srcPath, distPath);
    }
  }
}

for (const pkg of HARNESS_PACKAGES) {
  const pkgDir = NodePath.join(ROOT_DIR, "packages", pkg);
  if (!NodeFS.existsSync(pkgDir)) continue;
  const distDir = NodePath.join(pkgDir, "dist");
  const srcDir = NodePath.join(pkgDir, "src");
  NodeFS.rmSync(distDir, { recursive: true, force: true });

  console.log(`[build:harness] Compiling packages/${pkg}...`);
  const res = NodeChildProcess.spawnSync(
    process.execPath,
    [TSGO_SCRIPT, "tsrs", "-p", "tsconfig.build.json"],
    {
      cwd: pkgDir,
      stdio: "inherit",
    },
  );
  if (res.status !== 0) {
    throw new Error(
      `[build:harness] Failed to compile packages/${pkg} (exit ${res.status ?? "unknown"})`,
    );
  }
  copyJsonAssets(srcDir, distDir);
}

console.log("[build:harness] All harness packages built successfully.");
