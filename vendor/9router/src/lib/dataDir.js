import fs from "node:fs";
import path from "path";
import os from "os";

const APP_NAME = "9router";

function forbiddenDefaultDirs() {
  const home = os.homedir();
  const list = [path.join(home, `.${APP_NAME}`)];
  if (process.platform === "win32") {
    list.push(path.join(process.env.APPDATA || path.join(home, "AppData", "Roaming"), APP_NAME));
    list.push(path.join(process.env.LOCALAPPDATA || path.join(home, "AppData", "Local"), APP_NAME));
  }
  return list.map((d) => {
    const resolved = path.resolve(d);
    return process.platform === "win32" ? resolved.toLowerCase() : resolved;
  });
}

function isSameOrInside(candidate, base) {
  const normCandidate = process.platform === "win32" ? path.resolve(candidate).toLowerCase() : path.resolve(candidate);
  return normCandidate === base || normCandidate.startsWith(base + path.sep);
}

function defaultDir() {
  if (process.platform === "win32") {
    return path.join(process.env.APPDATA || path.join(os.homedir(), "AppData", "Roaming"), APP_NAME);
  }
  return path.join(os.homedir(), `.${APP_NAME}`);
}

export function getDataDir() {
  const isHeadless = process.env.VON_ROUTER_HEADLESS === "1";
  const configured = process.env.DATA_DIR?.trim();

  if (isHeadless) {
    if (!configured) {
      throw new Error("[DATA_DIR] Refusing to start headless 9Router without explicit DATA_DIR.");
    }
    if (process.platform === "win32" && /^\//.test(configured)) {
      throw new Error(`[DATA_DIR] Invalid Unix-style DATA_DIR '${configured}' on Windows in headless mode.`);
    }
    const resolved = path.resolve(configured);
    for (const forbidden of forbiddenDefaultDirs()) {
      if (isSameOrInside(resolved, forbidden)) {
        throw new Error(`[DATA_DIR] Refusing to use user-home 9Router directory '${resolved}' in headless mode.`);
      }
    }
    fs.mkdirSync(resolved, { recursive: true });
    return resolved;
  }

  if (!configured) return defaultDir();

  // On Windows, ignore Unix-style absolute paths (e.g. /var/lib/...) that come
  // from a Linux-targeted .env or Docker config — they are not valid here.
  if (process.platform === "win32" && /^\//.test(configured)) {
    console.warn(`[DATA_DIR] '${configured}' is a Unix path on Windows → fallback to default`);
    return defaultDir();
  }

  try {
    fs.mkdirSync(configured, { recursive: true });
    return configured;
  } catch (e) {
    if (e?.code === "EACCES" || e?.code === "EPERM") {
      console.warn(`[DATA_DIR] '${configured}' not writable → fallback ~/.${APP_NAME}`);
      return defaultDir();
    }
    throw e;
  }
}

export const DATA_DIR = getDataDir();
