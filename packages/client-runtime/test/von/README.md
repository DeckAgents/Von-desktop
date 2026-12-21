# Von Parity & Cross-Client Test Harness

Shared HTTP + SSE parity tests and recorded fixtures verifying that the Von CLI TUI client and the desktop client-runtime observe identical sessions, transcripts, events, and cross-client permission approvals.

## 1. CLI Repo (`D:\Von CLI`)

Runs an isolated loopback HTTP + SSE server (`ServerFetch.make` + `Bun.serve`, Basic auth `von:<password>`, isolated temp workspace, `:memory:` SQLite) with two independent clients (`tui` and `desktop`). No external API keys required.

Always run from `packages/cli` (never the repo root):

```powershell
# Windows (PowerShell)
cd "D:\Von CLI\packages\cli"
bun test test/e2e/desktop-parity.test.ts
```

```sh
# macOS / Linux
cd packages/cli
bun test test/e2e/desktop-parity.test.ts
```

### Regenerate the Recorded Fixture

```powershell
# Windows (PowerShell)
cd "D:\Von CLI\packages\cli"
$env:VON_WRITE_PARITY_FIXTURE = "D:\Von desktop\packages\client-runtime\test\von\fixtures\session-replay.json"
bun test test/e2e/desktop-parity.test.ts
Remove-Item Env:VON_WRITE_PARITY_FIXTURE
```

```sh
# macOS / Linux
cd packages/cli
VON_WRITE_PARITY_FIXTURE="/path/to/Von desktop/packages/client-runtime/test/von/fixtures/session-replay.json" \
  bun test test/e2e/desktop-parity.test.ts
```

## 2. Desktop Repo (`D:\Von desktop`)

> Note: `packages/client-runtime/vite.config.ts` currently sets `include: ["src/**/*.test.ts"]`, so pass `-c test/von/vite.config.ts` until Gate G2/G3 adds `test/**/*.test.ts` to the package config.

### Fixture & WS-3 Contract Tests (offline, always runnable)

```powershell
# Windows (PowerShell)
cd "D:\Von desktop\packages\client-runtime"
pnpm exec vp test run -c test/von/vite.config.ts
```

```sh
# macOS / Linux
cd packages/client-runtime
pnpm exec vp test run -c test/von/vite.config.ts
```

### Live Cross-Client E2E Tests

Spawns an ephemeral `von serve --service` under an isolated `VON_TEST_HOME` (or connects to an existing server via `VON_PARITY_URL` + `VON_PARITY_PASSWORD`):

```powershell
# Windows (PowerShell)
cd "D:\Von desktop\packages\client-runtime"
$env:VON_PARITY_E2E = "1"
# Optional: $env:VON_PARITY_BIN = "C:\path\to\von.exe"
# Or attach to a running server:
# $env:VON_PARITY_URL = "http://127.0.0.1:4096"
# $env:VON_PARITY_PASSWORD = "<password>"
pnpm exec vp test run -c test/von/vite.config.ts
```

```sh
# macOS / Linux
cd packages/client-runtime
VON_PARITY_E2E=1 pnpm exec vp test run -c test/von/vite.config.ts
```

## WS-4 / WS-5 Adapter Assertions (Wired)

Both suites in `parity.test.ts` now exercise the real WS-4/WS-5 desktop adapter:

1. **Replay fixture suite (WS-4):** Decodes `fixture.events` via `decodeVonEvent`, builds the initial snapshot via `buildThreadProjectionSnapshot`, and feeds recorded events through `translateVonEventToDomainEvents`, asserting monotonic sequence numbers and expected `command_execution`, `user_message`, and `approval_request` items.
2. **Live E2E suite (WS-4/WS-5):** Spawns an ephemeral `von serve --service --hostname 127.0.0.1 --port 0` under an isolated `VON_TEST_HOME` (torn down with `taskkill /PID <pid> /T /F` on Windows so no Bun shim child leaks), attaches `createVonRpcSessionFromRegistration` inside an Effect `Scope`, verifies `ready` and `initialConfig`, subscribes via `orchestration.subscribeThread`, checks snapshot + live `command_execution` and `user_message` translation when `tui` runs shell/prompt work, and approves a pending `effect: "ask"` permission request via WS-5's `orchestration.dispatchCommand` (`runtime-request.respond`, `decision: "accept"` -> Von `"once"`).

Verified single-file live E2E command (PowerShell, ~45s cold start on Windows; 90s test timeout):

```powershell
cd "D:\Von desktop\packages\client-runtime"
$env:VON_PARITY_E2E = "1"
pnpm exec vp test run -c test/von/vite.config.ts test/von/parity.test.ts
```
