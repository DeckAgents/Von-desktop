import { describe, expect, it, vi } from "vite-plus/test";

import {
  installVonCli,
  VON_CLI_PACKAGE_NAME,
  VON_INSTALL_SCRIPT_URL,
  type InstallCommandResult,
} from "./install.ts";

describe("installVonCli", () => {
  it("skips installation when VON_CLI_INSTALL_DISABLE=1", async () => {
    const fetchImpl = vi.fn();
    const runCommand = vi.fn();

    const result = await installVonCli({
      channel: "dev",
      env: { VON_CLI_INSTALL_DISABLE: "1" },
      fetchImpl: fetchImpl as unknown as typeof fetch,
      runCommand,
    });

    expect(result.status).toBe("disabled");
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(runCommand).not.toHaveBeenCalled();
  });

  it("downloads the official von.ai installer script and runs bash with --no-modify-path", async () => {
    const calls: Array<ReadonlyArray<string>> = [];
    const removed: Array<string> = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/update/api/")) {
        return new Response(
          JSON.stringify({ version: "2.7.0", metadata: { package: "@vonai/cli" } }),
          { status: 200, headers: { "content-type": "application/json" } },
        );
      }
      expect(url).toBe(VON_INSTALL_SCRIPT_URL);
      return new Response("#!/usr/bin/env bash\necho ok\n", { status: 200 });
    });

    const result = await installVonCli({
      channel: "latest",
      platform: "darwin",
      env: {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
      hasCommand: (cmd) => cmd === "bash",
      writeTempInstaller: async () => "/tmp/von-cli-install-test/install.sh",
      removeTempFile: async (filePath) => {
        removed.push(filePath);
      },
      runCommand: async (command): Promise<InstallCommandResult> => {
        calls.push(command);
        return { exitCode: 0, stdout: "ok", stderr: "" };
      },
    });

    expect(result).toEqual({
      status: "installed",
      method: "curl",
      packageName: "@vonai/cli",
      version: "2.7.0",
    });
    expect(calls).toEqual([
      ["bash", "/tmp/von-cli-install-test/install.sh", "--version", "2.7.0", "--no-modify-path"],
    ]);
    expect(removed).toEqual(["/tmp/von-cli-install-test/install.sh"]);
  });

  it("falls back to bun install --global --trust when bash is absent", async () => {
    const calls: Array<ReadonlyArray<string>> = [];
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 500 }));

    const result = await installVonCli({
      channel: "latest",
      targetVersion: "2.6.2",
      platform: "win32",
      env: {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
      hasCommand: (cmd) => cmd === "bun" || cmd === "npm",
      runCommand: async (command): Promise<InstallCommandResult> => {
        calls.push(command);
        return { exitCode: 0, stdout: "installed", stderr: "" };
      },
    });

    expect(result).toEqual({
      status: "installed",
      method: "bun",
      packageName: VON_CLI_PACKAGE_NAME,
      version: "2.6.2",
    });
    expect(calls).toEqual([["bun", "install", "--global", "--trust", "@vonai/cli@2.6.2"]]);
  });

  it("falls back to npm install --global on Windows when bash and bun fail or are absent", async () => {
    const calls: Array<ReadonlyArray<string>> = [];
    const fetchImpl = vi.fn(async () => new Response("nope", { status: 503 }));

    const result = await installVonCli({
      channel: "latest",
      platform: "win32",
      env: {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
      hasCommand: (cmd) => cmd === "npm",
      runCommand: async (command): Promise<InstallCommandResult> => {
        calls.push(command);
        return { exitCode: 0, stdout: "added 1 package", stderr: "" };
      },
    });

    expect(result).toEqual({
      status: "installed",
      method: "npm",
      packageName: VON_CLI_PACKAGE_NAME,
    });
    expect(calls).toEqual([["cmd.exe", "/c", "npm.cmd", "install", "--global", "@vonai/cli"]]);
  });

  it("returns failed with attempt details when no installer method succeeds", async () => {
    const result = await installVonCli({
      channel: "latest",
      platform: "win32",
      env: {},
      fetchImpl: (async () => new Response("offline", { status: 503 })) as unknown as typeof fetch,
      hasCommand: (cmd) => cmd === "npm",
      runCommand: async (): Promise<InstallCommandResult> => ({
        exitCode: 1,
        stdout: "",
        stderr: "ECONNREFUSED",
      }),
    });

    expect(result.status).toBe("failed");
    if (result.status !== "failed") return;
    expect(result.attempts).toEqual([{ method: "npm", detail: "ECONNREFUSED" }]);
    expect(result.detail).toContain("ECONNREFUSED");
  });

  it("falls back to npm registry latest version when von.ai/update/api is unreachable", async () => {
    const calls: Array<ReadonlyArray<string>> = [];
    const fetchImpl = vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/update/api/")) {
        throw new Error("connection closed");
      }
      if (url === "https://registry.npmjs.org/@vonai/cli/latest") {
        return new Response(JSON.stringify({ version: "2.6.2" }), {
          status: 200,
          headers: { "content-type": "application/json" },
        });
      }
      throw new Error(`Unexpected URL: ${url}`);
    });

    const result = await installVonCli({
      channel: "beta",
      platform: "win32",
      env: {},
      fetchImpl: fetchImpl as unknown as typeof fetch,
      hasCommand: (cmd) => cmd === "npm",
      runCommand: async (command): Promise<InstallCommandResult> => {
        calls.push(command);
        return { exitCode: 0, stdout: "ok", stderr: "" };
      },
    });

    expect(result).toEqual({
      status: "installed",
      method: "npm",
      packageName: VON_CLI_PACKAGE_NAME,
      version: "2.6.2",
    });
    expect(calls).toEqual([
      ["cmd.exe", "/c", "npm.cmd", "install", "--global", "@vonai/cli@2.6.2"],
    ]);
  });

  it("coalesces concurrent install calls for the same channel and targetVersion", async () => {
    let runCount = 0;
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const opts = {
      channel: "coalesce-test",
      targetVersion: "2.8.0",
      platform: "win32" as const,
      env: {},
      hasCommand: (cmd: string) => cmd === "bun",
      runCommand: async (): Promise<InstallCommandResult> => {
        runCount += 1;
        await gate;
        return { exitCode: 0, stdout: "ok", stderr: "" };
      },
    };

    const p1 = installVonCli(opts);
    const p2 = installVonCli(opts);
    release();
    const [r1, r2] = await Promise.all([p1, p2]);

    expect(runCount).toBe(1);
    expect(r1.status).toBe("installed");
    expect(r2.status).toBe("installed");
  });
});
