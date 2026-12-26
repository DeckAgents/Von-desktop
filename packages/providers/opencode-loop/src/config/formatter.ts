// @effect-diagnostics nodeBuiltinImport:off globalTimers:off
// Best-effort post-write formatter runner mirroring D:\Opencode\packages\core\src\formatter.ts

import * as NodeChildProcess from "node:child_process";
import * as NodeFS from "node:fs";
import * as NodePath from "node:path";

export interface FormatterDefinition {
  readonly name: string;
  readonly extensions: ReadonlyArray<string>;
  readonly command: ReadonlyArray<string>;
  readonly env?: Record<string, string> | undefined;
}

const DEFAULT_FORMATTERS: ReadonlyArray<FormatterDefinition> = [
  {
    name: "prettier",
    extensions: [
      ".js",
      ".jsx",
      ".ts",
      ".tsx",
      ".mjs",
      ".cjs",
      ".json",
      ".css",
      ".md",
      ".yaml",
      ".yml",
    ],
    command: ["npx", "--no-install", "prettier", "--write", "$FILE"],
  },
  {
    name: "biome",
    extensions: [".js", ".jsx", ".ts", ".tsx", ".mjs", ".cjs", ".json"],
    command: ["npx", "--no-install", "biome", "format", "--write", "$FILE"],
  },
  {
    name: "gofmt",
    extensions: [".go"],
    command: ["gofmt", "-w", "$FILE"],
  },
  {
    name: "rustfmt",
    extensions: [".rs"],
    command: ["rustfmt", "$FILE"],
  },
  {
    name: "ruff",
    extensions: [".py"],
    command: ["ruff", "format", "$FILE"],
  },
];

function hasLocalBinary(cwd: string, bin: string): boolean {
  if (bin === "npx") return true;
  const pathEnv = process.env["PATH"] ?? "";
  const dirs = pathEnv.split(NodePath.delimiter);
  // oxlint-disable-next-line deckcode/no-global-process-runtime -- Windows executable extensions
  const exts = process.platform === "win32" ? [".exe", ".cmd", ".bat", ""] : [""];
  for (const dir of dirs) {
    if (!dir) continue;
    for (const ext of exts) {
      if (NodeFS.existsSync(NodePath.join(dir, `${bin}${ext}`))) return true;
    }
  }
  return NodeFS.existsSync(NodePath.join(cwd, "node_modules", ".bin", bin));
}

function loadProjectFormatters(cwd: string): ReadonlyArray<FormatterDefinition> {
  for (const cfgFile of ["opencode.json", ".opencode/config.json"]) {
    const full = NodePath.join(cwd, cfgFile);
    if (!NodeFS.existsSync(full)) continue;
    try {
      const parsed = JSON.parse(NodeFS.readFileSync(full, "utf8")) as {
        formatter?: Record<
          string,
          {
            disabled?: boolean;
            command?: string[];
            extensions?: string[];
            environment?: Record<string, string>;
          }
        >;
      };
      if (!parsed.formatter || typeof parsed.formatter !== "object") continue;
      const custom: FormatterDefinition[] = [];
      for (const [name, cfg] of Object.entries(parsed.formatter)) {
        if (cfg.disabled || !Array.isArray(cfg.command) || cfg.command.length === 0) continue;
        custom.push({
          name,
          extensions: Array.isArray(cfg.extensions) ? cfg.extensions : [],
          command: cfg.command,
          env: cfg.environment,
        });
      }
      if (custom.length > 0) return custom;
    } catch {
      /* ignore invalid config */
    }
  }
  return DEFAULT_FORMATTERS;
}

export async function runFormatterForFile(
  cwd: string,
  filePath: string,
  enabled = true,
): Promise<boolean> {
  if (!enabled) return false;
  const ext = NodePath.extname(filePath).toLowerCase();
  if (!ext) return false;

  const formatters = loadProjectFormatters(cwd).filter((f) =>
    f.extensions.some((e) => e.toLowerCase() === ext),
  );
  if (formatters.length === 0) return false;

  // For prettier/biome defaults, skip quickly if project doesn't ship the binary locally.
  for (const fmt of formatters) {
    const bin = fmt.command[0]!;
    if (bin === "npx" && fmt.command[2]) {
      const toolName = fmt.command[2];
      const localBin = NodePath.join(
        cwd,
        "node_modules",
        ".bin",
        // oxlint-disable-next-line deckcode/no-global-process-runtime -- Windows .cmd shim
        process.platform === "win32" ? `${toolName}.cmd` : toolName,
      );
      if (!NodeFS.existsSync(localBin)) continue;
    } else if (!hasLocalBinary(cwd, bin)) {
      continue;
    }

    const args = fmt.command.slice(1).map((a) => a.replace(/\$FILE/g, filePath));
    const ok = await new Promise<boolean>((resolve) => {
      try {
        const proc = NodeChildProcess.spawn(bin, args, {
          cwd,
          env: fmt.env ? { ...process.env, ...fmt.env } : process.env,
          stdio: "ignore",
          windowsHide: true,
          // oxlint-disable-next-line deckcode/no-global-process-runtime -- Windows npx requires shell
          shell: process.platform === "win32" && bin === "npx",
        });
        const timer = setTimeout(() => {
          try {
            proc.kill("SIGKILL");
          } catch {
            /* ignore */
          }
          resolve(false);
        }, 10_000);
        proc.once("error", () => {
          clearTimeout(timer);
          resolve(false);
        });
        proc.once("exit", (code) => {
          clearTimeout(timer);
          resolve(code === 0);
        });
      } catch {
        resolve(false);
      }
    });
    if (ok) return true;
  }
  return false;
}
