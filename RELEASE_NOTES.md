## What's New in v1.0.7

### Built-in 9Router Engine & Full OpenCode AI Loop (Experimental)

- **Single opt-in switch (`nativeAiLoopEnabled`):** Defaults to **OFF** with zero change to existing providers, legacy proxies, or chats. Turn it ON in Settings → Labs or Providers to automatically run the bundled headless 9Router engine in the background.
- **Full 9Router provider catalog:** Access 151+ providers (OAuth, device-code, API key, cookie/web, local/no-auth, and custom OpenAI/Anthropic-compatible endpoints) directly inside Settings → Providers with bare brand logos and one connection per provider (no combos, round-robin, or hidden cross-provider fallback).
- **Clean grouped model picker & effort routing:** Effort/tiered model variants (such as Gemini Helium/Hydrogen and Codex models) collapse into one clean model entry with an effort selector, and non-suffixed reasoning models forward `reasoning_effort` directly through 9Router. Cold-start restarts lazily rebuild effort routes automatically.
- **Full OpenCode agent loop parity:** Native tools (`read`, `write`, `edit`, `patch`, `glob`, `grep`, `bash`, `todo`, `question`, `websearch`, `webfetch`, `skill`, `subagent`, MCP stdio/SSE/HTTP, media, plugins), `AGENTS.md` instructions, slash commands, plan mode, granular permissions, compaction, and persistent root/child sessions.
- **Strict state isolation:** All 9Router data, tokens, and logs stay strictly inside Von's state directory (`<stateDir>/9router`), never touching `~/.9router` or `%APPDATA%\9router`.
- **OAuth reconnect hint fix:** Normalized legacy migration hints so OAuth drivers map to their real 9Router provider ids (eliminating stale duplicate "Sign in again" rows).
