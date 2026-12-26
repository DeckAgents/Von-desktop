// @effect-diagnostics nodeBuiltinImport:off globalTimers:off

import * as NodeChildProcess from "node:child_process";

import { resolvePath, ToolError, truncateToolOutput, type ToolRegistration } from "./common.ts";

function killShellTree(proc: NodeChildProcess.ChildProcess): void {
  const pid = proc.pid;
  if (!pid) return;
  // oxlint-disable-next-line deckcode/no-global-process-runtime -- platform-specific shell process tree kill
  if (process.platform === "win32") {
    try {
      NodeChildProcess.spawn("taskkill", ["/F", "/T", "/PID", String(pid)], {
        stdio: "ignore",
        windowsHide: true,
      });
    } catch {
      try {
        proc.kill("SIGKILL");
      } catch {
        /* ignore */
      }
    }
    return;
  }
  try {
    process.kill(-pid, "SIGTERM");
  } catch {
    try {
      proc.kill("SIGTERM");
    } catch {
      /* ignore */
    }
  }
}

export const shellTool: ToolRegistration = {
  definition: {
    name: "bash",
    description:
      "Execute a shell command in the workspace directory (PowerShell on Windows, bash/sh on POSIX). Captures stdout/stderr and exit code.",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "Command to execute." },
        cwd: { type: "string", description: "Optional working directory override." },
        timeout_ms: {
          type: "number",
          description: "Optional timeout in milliseconds (default 120000).",
        },
      },
      required: ["command"],
    },
  },
  execute: async (input, ctx) => {
    const command = input["command"];
    if (typeof command !== "string" || !command.trim()) {
      throw new ToolError("bash requires a non-empty command");
    }
    const cwd =
      typeof input["cwd"] === "string" && input["cwd"].trim()
        ? resolvePath(ctx.cwd, input["cwd"])
        : ctx.cwd;
    const timeout =
      typeof input["timeout_ms"] === "number" && input["timeout_ms"] > 0
        ? Math.min(600_000, Math.floor(input["timeout_ms"]))
        : 120_000;

    return new Promise<string>((resolve, reject) => {
      // oxlint-disable-next-line deckcode/no-global-process-runtime -- selects PowerShell on Windows
      const isWin = process.platform === "win32";
      const file = isWin ? "powershell.exe" : "/bin/sh";
      const wrappedWinCmd = `${command}\n$__vonExit = if ($null -ne $LASTEXITCODE) { $LASTEXITCODE } elseif ($?) { 0 } else { 1 }\nexit $__vonExit`;
      const args = isWin
        ? [
            "-NoProfile",
            "-NonInteractive",
            "-EncodedCommand",
            Buffer.from(wrappedWinCmd, "utf16le").toString("base64"),
          ]
        : ["-c", command];

      const proc = NodeChildProcess.spawn(file, args, {
        cwd,
        env: process.env,
        stdio: ["ignore", "pipe", "pipe"],
        windowsHide: true,
        detached: !isWin,
      });

      const chunks: string[] = [];
      let totalChars = 0;
      const maxBuf = 256_000;

      const pushChunk = (data: Buffer | string) => {
        const text = String(data);
        if (totalChars < maxBuf) {
          chunks.push(text.slice(0, maxBuf - totalChars));
          totalChars += text.length;
        }
        ctx.onProgress?.(text.slice(0, 500));
      };

      proc.stdout?.on("data", pushChunk);
      proc.stderr?.on("data", pushChunk);

      let settled = false;
      let timedOut = false;

      const timer = setTimeout(() => {
        if (settled) return;
        timedOut = true;
        killShellTree(proc);
      }, timeout);

      const onAbort = () => {
        if (settled) return;
        killShellTree(proc);
      };
      ctx.signal?.addEventListener("abort", onAbort, { once: true });

      const cleanup = () => {
        settled = true;
        clearTimeout(timer);
        ctx.signal?.removeEventListener("abort", onAbort);
      };

      proc.once("error", (err) => {
        cleanup();
        reject(new ToolError(`Failed to spawn shell: ${err.message}`));
      });

      proc.once("exit", (code) => {
        cleanup();
        if (ctx.signal?.aborted) {
          reject(new ToolError("Command cancelled"));
          return;
        }
        const combined = chunks.join("").trim();
        if (timedOut) {
          resolve(truncateToolOutput(`Command timed out after ${timeout}ms\n${combined}`.trim()));
          return;
        }
        if (code && code !== 0) {
          resolve(truncateToolOutput(`Command exited with code ${code}\n${combined}`.trim()));
          return;
        }
        resolve(truncateToolOutput(combined || "(command completed with no output)"));
      });
    });
  },
};
