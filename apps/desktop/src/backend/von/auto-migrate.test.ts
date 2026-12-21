// @effect-diagnostics nodeBuiltinImport:off globalDate:off -- Unit tests for Promise-based auto-migration helper.
import * as NodePath from "node:path";
import { describe, expect, it, vi } from "vite-plus/test";

import {
  resolveAutoMigrateSentinelPath,
  resolveLegacyDesktopDatabaseCandidates,
  runVonAutoMigrationOnce,
  type VonAutoMigrateSentinel,
} from "./auto-migrate.ts";

describe("runVonAutoMigrationOnce", () => {
  const userDataPath = NodePath.resolve("/mock/userdata");
  const homeDirectory = NodePath.resolve("/mock/home");

  it("does nothing when the sentinel already exists", async () => {
    const resolveCommand = vi.fn(async () => ["von"]);
    const runCommand = vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "" }));
    const writeSentinel = vi.fn(async () => undefined);

    const result = await runVonAutoMigrationOnce({
      userDataPath,
      homeDirectory,
      appVersion: "2.6.1",
      env: {},
      resolveCommand,
      readSentinel: async () => true,
      runCommand,
      writeSentinel,
    });

    expect(result).toEqual({
      status: "already-completed",
      sentinelPath: resolveAutoMigrateSentinelPath(userDataPath),
    });
    expect(resolveCommand).not.toHaveBeenCalled();
    expect(runCommand).not.toHaveBeenCalled();
    expect(writeSentinel).not.toHaveBeenCalled();
  });

  it("writes the no-legacy-db sentinel and skips spawning when no database exists", async () => {
    const resolveCommand = vi.fn(async () => ["von"]);
    const runCommand = vi.fn(async () => ({ exitCode: 0, stdout: "", stderr: "" }));
    let written: VonAutoMigrateSentinel | undefined;

    const result = await runVonAutoMigrationOnce({
      userDataPath,
      homeDirectory,
      appVersion: "2.6.1",
      env: {},
      resolveCommand,
      readSentinel: async () => false,
      exists: () => false,
      runCommand,
      writeSentinel: async (_path, payload) => {
        written = payload;
      },
      now: () => new Date("2026-12-21T12:00:00.000Z"),
    });

    expect(result.status).toBe("skipped-no-legacy-db");
    expect(resolveCommand).not.toHaveBeenCalled();
    expect(runCommand).not.toHaveBeenCalled();
    expect(written).toEqual({
      schemaVersion: 1,
      appVersion: "2.6.1",
      completedAt: "2026-12-21T12:00:00.000Z",
      status: "no-legacy-db",
      sources: [],
    });
  });

  it("runs `von migrate desktop --from <db>` once and persists the sentinel on exit 0", async () => {
    const candidates = resolveLegacyDesktopDatabaseCandidates({
      userDataPath,
      homeDirectory,
      env: {},
    });
    const dbPath = candidates[0]!;
    const calls: Array<ReadonlyArray<string>> = [];
    const sentinelStore = new Set<string>();
    let written: VonAutoMigrateSentinel | undefined;

    const run = () =>
      runVonAutoMigrationOnce({
        userDataPath,
        homeDirectory,
        appVersion: "2.6.1",
        env: { APPIMAGE: "/tmp/app.AppImage", VON_CHANNEL: "dev" },
        resolveCommand: async () => ["C:\\von.exe"],
        readSentinel: async (filePath) => sentinelStore.has(filePath),
        exists: (filePath) => filePath === dbPath,
        runCommand: async (command, env) => {
          calls.push(command);
          expect(env.APPIMAGE).toBeUndefined();
          expect(env.VON_CHANNEL).toBe("dev");
          return { exitCode: 0, stdout: "Imported 1 session", stderr: "" };
        },
        writeSentinel: async (filePath, payload) => {
          sentinelStore.add(filePath);
          written = payload;
        },
        now: () => new Date("2026-12-21T12:00:00.000Z"),
      });

    const first = await run();
    expect(first).toEqual({
      status: "migrated",
      sentinelPath: resolveAutoMigrateSentinelPath(userDataPath),
      sources: [dbPath],
    });
    expect(calls).toEqual([["C:\\von.exe", "migrate", "desktop", "--from", dbPath]]);
    expect(written?.status).toBe("migrated");
    expect(written?.sources).toEqual([dbPath]);

    // Second launch never runs again.
    const second = await run();
    expect(second.status).toBe("already-completed");
    expect(calls).toHaveLength(1);
  });

  it("defers without writing the sentinel when the von binary is unavailable", async () => {
    const candidates = resolveLegacyDesktopDatabaseCandidates({
      userDataPath,
      homeDirectory,
      env: {},
    });
    const writeSentinel = vi.fn(async () => undefined);

    const result = await runVonAutoMigrationOnce({
      userDataPath,
      homeDirectory,
      appVersion: "2.6.1",
      env: {},
      resolveCommand: async () => {
        throw new Error("von not found");
      },
      readSentinel: async () => false,
      exists: (filePath) => filePath === candidates[0],
      writeSentinel,
    });

    expect(result).toEqual({
      status: "deferred-binary-missing",
      detail: "von not found",
    });
    expect(writeSentinel).not.toHaveBeenCalled();
  });

  it("does not write the sentinel when migration exits non-zero so the next launch retries", async () => {
    const candidates = resolveLegacyDesktopDatabaseCandidates({
      userDataPath,
      homeDirectory,
      env: {},
    });
    const writeSentinel = vi.fn(async () => undefined);

    const result = await runVonAutoMigrationOnce({
      userDataPath,
      homeDirectory,
      appVersion: "2.6.1",
      env: {},
      resolveCommand: async () => ["von"],
      readSentinel: async () => false,
      exists: (filePath) => filePath === candidates[0],
      runCommand: async () => ({ exitCode: 1, stdout: "", stderr: "database is locked" }),
      writeSentinel,
    });

    expect(result).toEqual({
      status: "failed",
      source: candidates[0]!,
      exitCode: 1,
      detail: "database is locked",
    });
    expect(writeSentinel).not.toHaveBeenCalled();
  });
});
