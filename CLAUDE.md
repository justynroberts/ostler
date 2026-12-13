# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
npm start            # vite build, then serve on http://localhost:4747 and open the browser
npm run dev          # backend with --watch on 4747, Vite with hot reload on 4748 (proxies /api)
npm run build        # tsc --noEmit && vite build (the type check lives here; there is no lint)
npm run serve        # backend only, serving the existing dist/
npm test             # node --test over the test files named in package.json (a new
                     # server/*.test.mjs is not run until it is added to that list)
node --test server/oauth.test.mjs                      # one file
node --test --test-name-pattern="refresh" server/      # one test by name
npm run app          # build and run the Mac app (Electron) from source
npm run app:build    # signed Ostler.app per arch in release/mac-arm64 and release/mac, not notarised
npm run dist:win     # unsigned Windows installer (cross-built here; no Wine, so the default exe icon)
npm run dist:linux   # x86_64 and arm64 AppImages
scripts/release.sh <version> [--dry-run] [--notes file]
```

## Architecture

Ostler is a local front end for `claude -p`. Three parts, one process at runtime:

- `server/` is a dependency-free Node HTTP server (`index.mjs`). It serves `dist/`, keeps the
  server registry in `~/.ostler/state.json` (mode 600, holds OAuth tokens), and for each chat turn
  writes a temporary `--mcp-config` containing only the servers switched on, spawns
  `claude -p --strict-mcp-config --input-format stream-json --output-format stream-json`, and relays the NDJSON to the browser
  with its own `ostler_start` / `ostler_error` / `ostler_exit` events added. `claude.mjs` holds the pure
  helpers that build that invocation (the tested part); `mcp.mjs` is a minimal MCP client used only
  by the "Tools" inspect view (stdio and streamable HTTP; its test drives
  `server/fixtures/stdio-server.mjs`); `oauth.mjs` does discovery, dynamic client registration
  and PKCE.
- `src/` is the React UI (Vite, Tailwind, Radix). `api.ts` is the only thing that talks to the
  backend; `App.tsx` owns all state.
- `src/trace.ts` turns one run's events into a trace (spans for the run, start-up, each model and
  tool call, subagents nested) and into OTLP/JSON. It is pure and has no runtime imports, because
  `server/trace.test.mjs` imports the `.ts` file directly and Node strips the types; keep it that
  way (no enums, no import of non-type modules). `components/Waterfall.tsx` draws it.
  `server/otlp.mjs` stores the collector and posts traces to it.
- `electron/main.mjs` is the Mac app. It imports `server/index.mjs` into the Electron main process
  and points a window at it, so the app and `npm start` are the same backend and share state.

Things that are deliberate and easy to break:

- stdin to `claude` stays open for the whole run so `/api/chat/add` can write more messages to it.
  Nothing else ends the process, so `runTracker()` in `claude.mjs` decides when to close it: on a
  `result` with every written message already echoed back (`--replay-user-messages`). A message
  claude reads at a tool boundary joins the current turn (one result); one that arrives after the
  last step starts a second turn in the same process (two results). Break this and runs hang.
- The backend stamps every relayed event with `ostler_ts` (arrival time, ms). claude's events carry no
  times, and the waterfall is built only from these stamps. Keep the stamping in the stdout loop and
  in `emit()`.
- The trace builder follows how current Claude Code reports work, learned from real runs: a model
  call starts at the last `system`/`status: requesting` event, not at `message_start`; agents run
  in the background (`task_started` ... `task_notification`, while the Agent call's own
  `tool_result` comes back at once); subagents emit no `stream_event`s, so their model calls are
  inferred from their `assistant` messages; a run can hold several `result`s, where
  `total_cost_usd` and `duration_api_ms` are running totals and turns, `duration_ms` and usage are
  per answer.
- Collector header values (API tokens) never reach the browser. `publicOtlp()` shows them as
  `Name: (saved)`, and `parseHeaders()` turns a `(saved)` value back into the stored one.
- Every write to `state.json` goes through `updateState()` in `server/index.mjs`, which serialises
  changes and writes by rename. The UI sends servers and settings saves together; a bare
  read-then-write there interleaves and corrupts the file, which `readState()` then treats as empty.
- `src/bundle.ts` is the whole-setup export and import (Run settings). It is browser-side, and
  the browser never holds a secret. Keys and sign-ins go in only when asked for, as a `secrets`
  blob that `server/vault.mjs` seals with a passphrase (scrypt, AES-256-GCM) via
  `/api/vault/export`; import checks the passphrase first (`check: true`), saves the servers, then
  `/api/vault/import` opens the blob and applies it by server name, headers only to the same host
  and sign-ins only to the same URL. The plaintext never leaves the backend.
- The splash is one block in `index.html` and `electron/splash.html`, kept identical by
  `server/splash.test.mjs`. The app window shows `splash.html` while the backend starts, then loads
  the page with `?splashed` so it does not replay; the page plays it once per tab and removes it
  when `App` calls `window.ostlerReady()`.
- OAuth discovery in `oauth.mjs` reads every authorisation-server metadata location and merges
  them, because servers disagree with themselves (PagerDuty's RFC 8414 document omits the
  registration endpoint its OpenID one lists). `chooseScopes()` never requests a whole scope
  catalogue: the 401 `scope=` hint wins, else the listed scopes only if there are 12 or fewer.
- `components/ConnectDialog.tsx` is the one way in for credentials on a remote server: automatic
  OAuth, else a hand-registered client ID (`begin()` errors carry `ownApp`), else an API key saved
  as `auth = {kind:'header', header, value}` via `/api/auth/key`. `withAuth()` applies either kind.
  Per-host key formats (PagerDuty's `Token token=`) live in `src/authHints.ts`.
- Secret-looking env vars and headers in a server's own config (`server/secrets.mjs`) reach the
  browser as `(saved)`; `restoreConfig()` swaps the stored value back on save, and only restores a
  header while the URL stays on the same host.
- Everything the backend starts (`claude`, stdio MCP servers) goes through `server/spawn.mjs`, so
  Windows `.cmd` shims run via cmd.exe with cross-spawn's escaping and Stop kills the whole tree.
- Tokens never reach the browser. `publicServers()` strips `auth`; `cleanServers()` carries tokens
  over by id when the UI saves the list back, and drops them if the URL changed.
- The backend can start programs, so it binds to 127.0.0.1 and `isLocalRequest()` rejects other
  hosts and origins. Keep both.
- `server/index.mjs` starts listening when imported and reads `OSTLER_PORT` at import time
  (other env: `OSTLER_HOME` for the state folder, `CLAUDE_BIN` for the claude binary). The
  Electron shell sets the port (4747, or a free one if that is taken) before importing it.
- A Finder-launched app has no shell PATH. `repairPath()` in `electron/main.mjs` rebuilds it from
  the login shell so `claude`, `npx` and `uvx` resolve. Anything new the backend spawns relies on it.
- External links and OAuth sign-in open in the system browser, not the app window
  (`setWindowOpenHandler` and `will-navigate`). The OAuth callback lands on the local server.
- Ostler was called Pane until 0.3.0. Three one-time migrations carry a Pane user across, and
  must stay: `~/.pane` is copied to `~/.ostler` (top of `server/index.mjs`), `pane.*` localStorage
  keys (sessions, theme, rail) are copied to `ostler.*` (inline script in `index.html`), and the
  Electron profile `~/Library/Application Support/Pane` is copied for the app (`electron/main.mjs`).
- Only `dist/`, `server/*.mjs` and `electron/` are packaged. The UI's npm dependencies are bundled
  by Vite, and `node_modules` is excluded from the app on purpose.

## Releasing

`scripts/release.sh` is the only thing that ships. It runs locally (the Developer ID certificate and
the `notarytool` keychain profile are on this machine, not in CI), refuses on a dirty tree, an
existing tag or failing tests, launches a copy of the packaged app in an empty environment
(`OSTLER_SMOKE=1`) to prove it starts away from the checkout, notarises and staples the app and then
the disk image, verifies both with Gatekeeper, and only then tags and publishes. It does this for an
arm64 and an x64 app (the x64 smoke test runs under Rosetta), then builds the unsigned Windows
installer and Linux AppImages and attaches all five files. `src/components/UpdateBar.tsx` and the
site pick a download by the file-name suffixes (`-arm64.dmg`, `-x64.dmg`, `-setup-x64.exe`,
`-x86_64.AppImage`), so keep those names. Do not run it
without `--dry-run` unless a release was asked for.

`site/` is the GitHub Pages landing page (https://justynroberts.github.io/ostler/), deployed by
`.github/workflows/pages.yml` on pushes touching `site/**`. Its download links are baked for the
no-JavaScript case and `release.sh` rewrites them to the new version in the release commit; a
script on the page upgrades them to `releases/latest` at view time. Screenshots in `site/shots/`
come from a seeded demo backend (`OSTLER_HOME` in a scratch folder), never a real setup.

`build/icon.icns` and `site/icon-512.png` are generated by `swift scripts/make-icon.swift`;
`public/favicon.svg` and `site/logo.svg` are the same horseshoe drawn by hand, keep them in step.
`DESIGN.md` records the design and the FintonLabs credit (`components/AboutButton.tsx`).
