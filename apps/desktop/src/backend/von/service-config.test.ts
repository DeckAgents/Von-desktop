// @effect-diagnostics nodeBuiltinImport:off -- Unit test verifies host XDG path resolution.
import * as NodeOS from "node:os";
import * as NodePath from "node:path";

import { describe, expect, it } from "vite-plus/test";

import {
  defaultServicePort,
  parseServiceInfo,
  resolveRegistrationFile,
  resolveStateDir,
  sameServiceInfo,
  sameServiceRegistration,
  serviceFilename,
  versionBelongsToChannel,
} from "./service-config.ts";

describe("service-config", () => {
  it("resolves channel registration filenames matching ServiceConfig.filename", () => {
    expect(serviceFilename("latest")).toBe("service.json");
    expect(serviceFilename("dev")).toBe("service.json");
    expect(serviceFilename("beta")).toBe("service.json");
    expect(serviceFilename("next")).toBe("service.json");
    expect(serviceFilename("local")).toBe("service-local.json");
    expect(serviceFilename("feat/my branch")).toBe("service-feat-my-branch.json");
    expect(serviceFilename("release_1.2")).toBe("service-release_1.2.json");
  });

  it("resolves default ports per channel and platform", () => {
    expect(defaultServicePort("latest", "darwin")).toBe(0xc0de);
    expect(defaultServicePort("dev", "linux")).toBe(0xc0de);
    expect(defaultServicePort("beta", "linux")).toBe(0xc0de);
    expect(defaultServicePort("next", "linux")).toBe(0xc0de);
    expect(defaultServicePort("local", "linux")).toBe(0xc0df);
    expect(defaultServicePort("latest", "win32")).toBe(0x70de);
    expect(defaultServicePort("local", "win32")).toBe(0x70df);
  });

  it("resolves XDG_STATE_HOME identically for unset, empty, and set values", () => {
    const home = NodeOS.homedir();
    expect(resolveStateDir({}, home)).toBe(NodePath.join(home, ".local", "state"));
    expect(resolveStateDir({ XDG_STATE_HOME: "" }, home)).toBe(
      NodePath.join(home, ".local", "state"),
    );
    expect(resolveStateDir({ XDG_STATE_HOME: "/tmp/von-state" }, home)).toBe("/tmp/von-state");
    expect(resolveRegistrationFile("dev", { XDG_STATE_HOME: "/tmp/von-state" }, home)).toBe(
      NodePath.join("/tmp/von-state", "von", "service.json"),
    );
    expect(resolveRegistrationFile("local", { XDG_STATE_HOME: "/tmp/von-state" }, home)).toBe(
      NodePath.join("/tmp/von-state", "von", "service-local.json"),
    );
  });

  it("parses valid Service.Info JSON and rejects invalid payloads", () => {
    expect(
      parseServiceInfo(
        JSON.stringify({
          id: "svc-1",
          version: "2.6.1",
          url: "http://127.0.0.1:49374",
          pid: 1234,
          password: "secret",
        }),
      ),
    ).toEqual({
      id: "svc-1",
      version: "2.6.1",
      url: "http://127.0.0.1:49374",
      pid: 1234,
      password: "secret",
    });

    expect(parseServiceInfo(JSON.stringify({ url: "http://127.0.0.1:49374", pid: 1 }))).toEqual({
      url: "http://127.0.0.1:49374",
      pid: 1,
    });
    expect(parseServiceInfo("not json")).toBeUndefined();
    expect(
      parseServiceInfo(JSON.stringify({ url: "http://127.0.0.1:49374", pid: 0 })),
    ).toBeUndefined();
    expect(
      parseServiceInfo(JSON.stringify({ url: "http://127.0.0.1:49374", pid: -5 })),
    ).toBeUndefined();
    expect(
      parseServiceInfo(JSON.stringify({ url: "http://127.0.0.1:49374", pid: 1.5 })),
    ).toBeUndefined();
    expect(parseServiceInfo(JSON.stringify({ pid: 42 }))).toBeUndefined();
  });

  it("matches versionBelongsToChannel identically to the CLI", () => {
    expect(versionBelongsToChannel(undefined, "dev", "2.6.1")).toBe(false);
    expect(versionBelongsToChannel("2.6.1", "dev", "2.6.1")).toBe(true);
    expect(versionBelongsToChannel("0.0.0-dev-42", "dev", "2.6.1")).toBe(true);
    expect(versionBelongsToChannel("0.0.0-dev-42.7", "dev", "2.6.1")).toBe(true);
    expect(versionBelongsToChannel("0.0.0-dev-42.7.1", "dev", "2.6.1")).toBe(false);
    expect(versionBelongsToChannel("0.0.0-beta-42", "dev", "2.6.1")).toBe(false);
    expect(versionBelongsToChannel("0.0.0-dev-abc", "dev", "2.6.1")).toBe(false);
    expect(versionBelongsToChannel("0.0.0-local-1", "local")).toBe(true);
  });

  it("distinguishes sameServiceInfo from sameServiceRegistration", () => {
    const a = { id: "s1", version: "2.0.0", url: "http://127.0.0.1:4096", pid: 10, password: "p1" };
    const b = { id: "s1", version: "2.0.0", url: "http://127.0.0.1:4096", pid: 10, password: "p2" };
    const c = { id: "s1", version: "2.0.0", url: "http://127.0.0.1:4096", pid: 11, password: "p1" };
    expect(sameServiceInfo(a, b)).toBe(true);
    expect(sameServiceRegistration(a, b)).toBe(false);
    expect(sameServiceInfo(a, c)).toBe(false);
  });
});
