// @effect-diagnostics nodeBuiltinImport:off -- Unit test asserts POSIX and Win32 path formatting.
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  ERR_CLI_NOT_FOUND,
  officialAppCliCandidates,
  officialUserDataDirs,
  parseCliVersion,
  resolveVonCli,
  searchPathForVon,
  stageDirName,
  standardInstallCandidates,
} from "./binary.ts";

describe("von/binary resolution", () => {
  it("parses CLI version strings", () => {
    expect(parseCliVersion("von v2.6.1\n")).toBe("2.6.1");
    expect(parseCliVersion("2.6.1")).toBe("2.6.1");
    expect(parseCliVersion("   ")).toBeUndefined();
  });

  it("builds deterministic stage directory names", () => {
    expect(stageDirName("2.6.1", "x86_64", "abcdef012345")).toBe("2.6.1-x64-abcdef012345");
    expect(stageDirName("0.0.0-dev+1", "aarch64", "112233445566")).toBe(
      "0.0.0-dev-1-arm64-112233445566",
    );
  });

  it("resolves official Von Desktop userData directories in channel priority order", () => {
    expect(
      officialUserDataDirs({ channel: "stable", platform: "darwin", homeDirectory: "/Users/me" }),
    ).toEqual(["/Users/me/Library/Application Support/ai.von.desktop"]);
    expect(
      officialUserDataDirs({ channel: "beta", platform: "linux", homeDirectory: "/home/me" }),
    ).toEqual(["/home/me/.config/ai.von.desktop.beta"]);
    expect(
      officialUserDataDirs({
        channel: "dev",
        platform: "win32",
        homeDirectory: "C:\\Users\\me",
        env: { APPDATA: "C:\\Users\\me\\AppData\\Roaming" },
      }),
    ).toEqual([
      NodePath.win32.join("C:\\Users\\me\\AppData\\Roaming", "ai.von.desktop.dev"),
      NodePath.win32.join("C:\\Users\\me\\AppData\\Roaming", "ai.von.desktop"),
    ]);
  });

  it("lists platform-appropriate standard and official app CLI candidates", () => {
    expect(standardInstallCandidates("/home/me", "linux")).toContain("/usr/local/bin/von");
    expect(standardInstallCandidates("/Users/me", "darwin")).toContain("/opt/homebrew/bin/von");
    expect(
      officialAppCliCandidates({
        platform: "win32",
        env: { LOCALAPPDATA: "C:\\Local" },
      }),
    ).toContain(NodePath.win32.join("C:\\Local", "Programs", "Von", "resources", "von-cli.exe"));
  });

  it("searches PATH preferring .exe over .cmd/.bat on Windows", () => {
    const cmdOnly = searchPathForVon("C:\\bin;C:\\other", {
      platform: "win32",
      isFile: (p) => p === NodePath.win32.join("C:\\bin", "von.cmd"),
    });
    expect(cmdOnly).toEqual(["cmd.exe", "/c", NodePath.win32.join("C:\\bin", "von.cmd")]);

    const exeWins = searchPathForVon("C:\\bin;C:\\other", {
      platform: "win32",
      isFile: (p) =>
        p === NodePath.win32.join("C:\\bin", "von.cmd") ||
        p === NodePath.win32.join("C:\\other", "von.exe"),
    });
    expect(exeWins).toEqual([NodePath.win32.join("C:\\other", "von.exe")]);
  });

  it("resolves VON_DESKTOP_CLI_DEV when unpackaged and ignores it when packaged", async () => {
    const dev = await resolveVonCli({
      packaged: false,
      env: { VON_DESKTOP_CLI_DEV: "/repo/packages/cli", VON_VERSION: "0.0.0-dev-1" },
      isFile: () => false,
    });
    expect(dev.bundled).toBe(true);
    expect(dev.version).toBe("0.0.0-dev-1");
    expect(dev.command).toEqual([
      "bun",
      "run",
      "--cwd",
      "/repo/packages/cli",
      "--define=VON_VERSION=process.env.VON_VERSION",
      "src/index.ts",
    ]);

    await expect(
      resolveVonCli({
        packaged: true,
        env: { VON_DESKTOP_CLI_DEV: "/repo/packages/cli" },
        homeDirectory: "/home/nobody",
        isFile: () => false,
      }),
    ).rejects.toThrow(ERR_CLI_NOT_FOUND);
  });

  it("falls back to PATH and official staged CLI when no bundled CLI exists", async () => {
    const fromPath = await resolveVonCli({
      platform: "linux",
      env: { PATH: "/custom/bin" },
      homeDirectory: "/home/me",
      isFile: (p) => p === "/custom/bin/von",
    });
    expect(fromPath).toEqual({
      command: ["/custom/bin/von"],
      bundled: false,
    });

    const stageOld = "/home/me/.config/ai.von.desktop.dev/cli/1.0.0/von-cli";
    const stageNew = "/home/me/.config/ai.von.desktop.dev/cli/2.0.0/von-cli";
    const fromStaged = await resolveVonCli({
      platform: "linux",
      channel: "dev",
      env: {},
      homeDirectory: "/home/me",
      isFile: (p) => p === stageOld || p === stageNew,
      readDir: (d) => (d === "/home/me/.config/ai.von.desktop.dev/cli" ? ["1.0.0", "2.0.0"] : []),
      fileMtimeMs: (p) => (p === stageNew ? 200 : 100),
    });
    expect(fromStaged).toEqual({
      command: [stageNew],
      bundled: false,
    });
  });
});
