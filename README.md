# Pane

A glass front end for `claude -p` where MCP servers are switches. Every message
runs a fresh `claude -p` with exactly the servers you have switched on and
nothing from your global config (`--strict-mcp-config`), then resumes the same
session so the conversation carries on.

## Run it

Needs Node 20+ and Claude Code installed and signed in (`claude` works in your terminal).

```bash
npm install
npm start          # builds, serves on http://localhost:4747 and opens it
```

After the first build, `npm run serve` starts it without rebuilding.
`npm run dev` gives hot reload on http://localhost:4748.

To keep it in the Dock: open it in Chrome and use "Install page as app", or in
Safari use File > Add to Dock.

## Using it

- Flip a switch in the rail, or press Option+1 to Option+9. Option+0 switches everything off.
- Give servers a Set (PagerDuty, Dash0, whatever you like) under Edit and the set gets one master switch. Shift+Option+1 to 9 flips a whole set.
- "Tools" on any server connects to it directly and lists every tool with its description and parameters. No chat turn needed, and it does not touch your session.
- The line above the message box always says what the next turn will load.
- Tool calls show inline with their input and result. Click one to open it.
- After each turn the rail says which servers connected, failed, or need sign-in.
- Option+N starts a new session. Esc stops a run.

## Adding servers

"Add server" has four routes:

- **Find**: a starter shelf of popular servers, plus live search of the official MCP Registry.
- **Your own**: a command (with env vars) or a remote URL (with headers).
- **Paste JSON**: a `.mcp.json`, a Claude Desktop config, or a bare `{ "name": { ... } }` map.
- **On this Mac**: pulls in what Claude Code and Claude Desktop already have.

Servers and settings are stored in `~/.pane/state.json` (mode 600, since it can hold tokens).

## What each turn runs

```
claude -p --output-format stream-json --verbose --include-partial-messages \
  --strict-mcp-config --mcp-config <temp file> \
  [--resume <session>] [--model <model>] [--permission-mode <mode>] [--tools ""] \
  --allowedTools mcp__<server> ...
```

The prompt goes in on stdin. The temp config is deleted when the run ends.

## Things to know

- The Tools view speaks stdio and streamable HTTP. For the older SSE transport it falls back to the tool names claude reported on the last turn.
- Servers reconnect on every turn. A slow one delays the turn (claude waits up to `MCP_TIMEOUT`, 30s by default).
- Remote servers that sign in with OAuth may show "Needs sign-in". A token in a header is the reliable route for testing.
- Switching a server off mid-session leaves its earlier tool calls in the history. Start a new session for a clean comparison.
- The backend listens on 127.0.0.1 only and refuses requests from other origins, because it can start programs.
- No Docker setup: the app has to run your own `claude` login and your local MCP commands, which a container would not have.

## Environment

| Variable | Default | Purpose |
|---|---|---|
| `PANE_PORT` | 4747 | Port to serve on |
| `CLAUDE_BIN` | `claude` | Path to the Claude Code binary |
| `PANE_HOME` | `~/.pane` | Where state is kept |

## Design notes

Hanken Grotesk and Commit Mono (self-hosted), Iconoir icons, one deep-tide accent.
The rail is fluted glass, the reading pane is clear glass. Light and dark are both designed.
