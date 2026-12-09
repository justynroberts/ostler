# Pane

A glass front end for `claude -p` where MCP servers are switches. Every message
runs a fresh `claude -p` with exactly the servers you have switched on and
nothing from your global config (`--strict-mcp-config`), then resumes the same
session so the conversation carries on.

## Get the Mac app

Download the disk image from the [latest release](https://github.com/justynroberts/pane/releases/latest),
open it and drag Pane to Applications. It is signed and notarised, runs on Apple silicon and Intel
(macOS 12 or later), and needs Claude Code installed and signed in (`claude` works in your terminal).
Node is not needed.

The app and the command-line version below share the same servers and settings.

## Run it from source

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
- "Tools" on any server connects to it directly and shows what it gives the model: tools with their parameters, prompt templates, resources, and the instructions it adds to the system prompt. No chat turn needed.
- The rail is built for long lists: one line per server, sets fold away, a filter box appears past six servers, and the funnel icon shows only what is on. Option+B hides the rail altogether.
- Icons carry the state: a tick for connected last turn, a warning for failed or needs sign-in, a key for signed in. Hover any icon or name for the detail.
- The line above the message box always says what the next turn will load.
- Tool calls show inline with their input and result. Click one to open it.
- After each turn the rail says which servers connected, failed, or need sign-in.
- The model picker beside the message box sets the model for the next turn: your Claude Code default, or fable, opus, sonnet or haiku. A full model ID can be set under Run settings.
- While a run is working you can keep typing. "Add to run" sends the text into that run, and claude reads it when the step it is on finishes, usually at the next tool call. If the run was already writing its answer, your text becomes the next turn straight after.
- Run settings has "Whole setup": export every server, set, switch and run setting to one file, and import one on another Mac or to swap between setups. Importing can add to what you have or replace it. A `.mcp.json` imports too, as servers only.
- Option+N starts a new session. Esc stops a run.

## Adding servers

The quick way: choose "Add server", paste a URL or the command that starts the server, press Enter. Pane names it for you.

If a remote server wants a sign-in, a "Sign in" button appears on it. Pane handles the OAuth flow (discovery, client registration, PKCE), keeps the token in its own state file and refreshes it. The token is passed to claude as a header for that turn only, and never goes into your Claude config.

The tabs underneath cover the rest:

- **Find**: a starter shelf of popular servers, plus live search of the official MCP Registry.
- **Your own**: the full form, with env vars, headers and a set name.
- **Paste JSON**: a `.mcp.json`, a Claude Desktop config, or a bare `{ "name": { ... } }` map.
- **On this Mac**: pulls in what Claude Code and Claude Desktop already have.

Servers and settings are stored in `~/.pane/state.json` (mode 600, since it can hold tokens).

## What each turn runs

```
claude -p --input-format stream-json --output-format stream-json --replay-user-messages \
  --verbose --include-partial-messages \
  --strict-mcp-config --mcp-config <temp file> \
  [--resume <session>] [--model <model>] [--permission-mode <mode>] [--tools ""] \
  --allowedTools mcp__<server> ...
```

The prompt goes in on stdin as a stream-json message, and stdin stays open so more can be added. The temp config is deleted when the run ends.

## Things to know

- The inspect view speaks stdio and streamable HTTP. For the older SSE transport it falls back to the tool names claude reported on the last turn.
- Servers reconnect on every turn. A slow one delays the turn (claude waits up to `MCP_TIMEOUT`, 30s by default).
- Sign-in needs the server to support dynamic client registration. Where it does not, add a token as a header under Edit.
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
