// Resolve a writable data directory: DATA_DIR first, then ~/.9router, then
// tmpdir. Some installs point DATA_DIR at root-owned paths (e.g. /var/lib) that
// the server process cannot write browser profiles or runtime installs into.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";

let cached = null;

export function getWritableDataDir() {
  if (cached) return cached;
  if (process.env.VON_ROUTER_HEADLESS === "1") {
    const configured = process.env.DATA_DIR?.trim();
    if (!configured) {
      throw new Error("[DATA_DIR] Headless mode requires explicit DATA_DIR.");
    }
    const resolved = path.resolve(configured);
    fs.mkdirSync(resolved, { recursive: true });
    fs.accessSync(resolved, fs.constants.W_OK);
    cached = resolved;
    return resolved;
  }
  const candidates = [
    process.env.DATA_DIR,
    path.join(os.homedir(), ".9router"),
    path.join(os.tmpdir(), "9router"),
  ].filter(Boolean);
  for (const base of candidates) {
    try {
      fs.mkdirSync(base, { recursive: true });
      fs.accessSync(base, fs.constants.W_OK);
      cached = base;
      return base;
    } catch {
      // Not writable — try the next candidate.
    }
  }
  cached = process.cwd();
  return cached;
}
