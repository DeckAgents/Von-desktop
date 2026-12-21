// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- Synchronous filesystem/date check invoked from Effect.sync.
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

import { detectProjectTestCommand } from "./ProjectTestRunner.ts";

export interface RepoHealthItem {
  readonly id:
    | "test_command"
    | "ci_configured"
    | "readme_present"
    | "license_present"
    | "lockfile_present"
    | "dependencies_outdated";
  readonly label: string;
  readonly ok: boolean;
  readonly detail: string;
}

export interface RepoHealthReport {
  readonly checkedAt: string;
  readonly items: ReadonlyArray<RepoHealthItem>;
}

const README_NAMES = ["README.md", "README.mdx", "README.txt", "README", "readme.md"];
const LICENSE_NAMES = ["LICENSE", "LICENSE.md", "LICENSE.txt", "COPYING", "license"];
const LOCKFILE_NAMES = [
  "pnpm-lock.yaml",
  "package-lock.json",
  "yarn.lock",
  "bun.lockb",
  "bun.lock",
  "Cargo.lock",
  "poetry.lock",
  "uv.lock",
  "go.sum",
  "Gemfile.lock",
];
const CI_FILES = [
  ".gitlab-ci.yml",
  ".circleci/config.yml",
  "Jenkinsfile",
  ".buildkite/pipeline.yml",
];

function findFirstExisting(cwd: string, names: ReadonlyArray<string>): string | null {
  for (const name of names) {
    const full = NodePath.join(cwd, name);
    if (NodeFS.existsSync(full)) return name;
  }
  return null;
}

function detectCiConfigured(cwd: string): string | null {
  const workflowsDir = NodePath.join(cwd, ".github", "workflows");
  if (NodeFS.existsSync(workflowsDir)) {
    try {
      const entries = NodeFS.readdirSync(workflowsDir);
      const workflow = entries.find((entry) => /\.ya?ml$/i.test(entry));
      if (workflow) return `.github/workflows/${workflow}`;
    } catch {
      // Ignore unreadable directory
    }
  }
  return findFirstExisting(cwd, CI_FILES);
}

function checkDependenciesHeuristic(
  cwd: string,
  lockfile: string | null,
  nowMs: number,
): { readonly ok: boolean; readonly detail: string } {
  const pkgPath = NodePath.join(cwd, "package.json");
  if (!NodeFS.existsSync(pkgPath)) {
    return { ok: true, detail: "No Node manifest detected" };
  }
  try {
    const pkg = JSON.parse(NodeFS.readFileSync(pkgPath, "utf8")) as {
      dependencies?: Record<string, unknown>;
      devDependencies?: Record<string, unknown>;
    };
    const depCount =
      Object.keys(pkg.dependencies ?? {}).length + Object.keys(pkg.devDependencies ?? {}).length;
    if (depCount === 0) {
      return { ok: true, detail: "No dependencies declared" };
    }
    if (!lockfile) {
      return { ok: false, detail: "Dependencies declared without a lockfile" };
    }
    const lockStat = NodeFS.statSync(NodePath.join(cwd, lockfile));
    const ageDays = Math.floor((nowMs - lockStat.mtimeMs) / (1000 * 60 * 60 * 24));
    if (ageDays > 180) {
      return { ok: false, detail: `Lockfile last updated ${ageDays} days ago` };
    }
    const pkgStat = NodeFS.statSync(pkgPath);
    if (pkgStat.mtimeMs - lockStat.mtimeMs > 7 * 24 * 60 * 60 * 1000) {
      return { ok: false, detail: "package.json is newer than lockfile" };
    }
    return { ok: true, detail: `Lockfile up to date (${ageDays}d old)` };
  } catch {
    return { ok: true, detail: "Could not parse package.json" };
  }
}

export function checkRepoHealth(cwd: string, nowMs = Date.now()): RepoHealthReport {
  const resolved = NodePath.resolve(cwd);
  const testCommand = detectProjectTestCommand(resolved);
  const ciFile = detectCiConfigured(resolved);
  const readmeFile = findFirstExisting(resolved, README_NAMES);
  const licenseFile = findFirstExisting(resolved, LICENSE_NAMES);
  const lockfile = findFirstExisting(resolved, LOCKFILE_NAMES);
  const depsStatus = checkDependenciesHeuristic(resolved, lockfile, nowMs);

  return {
    checkedAt: new Date(nowMs).toISOString(),
    items: [
      {
        id: "test_command",
        label: "Test command found",
        ok: testCommand !== null,
        detail: testCommand ? testCommand.displayCommand : "No test command detected",
      },
      {
        id: "ci_configured",
        label: "CI configured",
        ok: ciFile !== null,
        detail: ciFile ?? "No CI workflow found",
      },
      {
        id: "readme_present",
        label: "README present",
        ok: readmeFile !== null,
        detail: readmeFile ?? "Missing README",
      },
      {
        id: "license_present",
        label: "License present",
        ok: licenseFile !== null,
        detail: licenseFile ?? "Missing LICENSE file",
      },
      {
        id: "lockfile_present",
        label: "Lockfile present",
        ok: lockfile !== null,
        detail: lockfile ?? "Missing lockfile",
      },
      {
        id: "dependencies_outdated",
        label: "Dependencies up to date (local check)",
        ok: depsStatus.ok,
        detail: depsStatus.detail,
      },
    ],
  };
}
