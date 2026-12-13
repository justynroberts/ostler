<img src="site/icon-512.png" alt="" width="96" height="96">

# Ostler

Choose exactly which MCP servers Claude gets. Ostler is a desktop app for Mac, Windows and
Linux (and a local web app) for Claude Code: every MCP server is a switch, every message runs a fresh `claude -p` with exactly the
servers you have switched on and nothing from your global config (`--strict-mcp-config`), and every
answer ends with a waterfall of the model and tool calls it made.

**Site and download: https://justynroberts.github.io/ostler/**

![Ostler answering from the filesystem server, with the run's waterfall underneath](site/shots/main.png)

Ostler was called Pane until 0.3.0. It picks up a Pane setup (`~/.pane`) and its saved sessions
on first start.

## Get the app

From the [latest release](https://github.com/justynroberts/ostler/releases/latest):

- **Mac:** `Ostler-<version>-arm64.dmg` for Apple silicon, `-x64.dmg` for Intel. Open it and drag
  Ostler to Applications. Signed and notarised, macOS 12 or later.
- **Windows:** `Ostler-<version>-setup-x64.exe`. Not code-signed yet, so SmartScreen asks once
  (More info, then Run anyway).
- **Linux:** `Ostler-<version>-x86_64.AppImage` or `-arm64.AppImage`. `chmod +x` it and run it.

Every version needs Claude Code installed and signed in (`claude` works in a terminal). Node is
not needed. The app checks GitHub for a newer release once a day and offers it in a bar at the
top; it never downloads or installs anything by itself.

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
- The key button on a remote server opens Connect: OAuth sign-in when the server allows Ostler to register, otherwise an API key sent in the header format the server expects (`Bearer`, `Token token=`, or a header you name), or your own OAuth app's client ID. Keys and tokens stay in the backend and are never shown back.
- "Tools" on any server connects to it directly and shows what it gives the model: tools with their parameters, prompt templates, resources, and the instructions it adds to the system prompt. No chat turn needed.
- The rail is built for long lists: one line per server, sets fold away, a filter box appears past six servers, and the funnel icon shows only what is on. Option+B hides the rail altogether.
- Icons carry the state: a tick for connected last turn, a warning for failed or needs sign-in, a key for signed in. Hover any icon or name for the detail.
- The line above the message box always says what the next turn will load.
- Tool calls show inline with their input and result. Click one to open it.
- After each turn the rail says which servers connected, failed, or need sign-in.
- The model picker beside the message box sets the model for the next turn: your Claude Code default, or fable, opus, sonnet or haiku. A full model ID can be set under Run settings.
- While a run is working you can keep typing. "Add to run" sends the text into that run, and claude reads it when the step it is on finishes, usually at the next tool call. If the run was already writing its answer, your text becomes the next turn straight after.
- Run settings has "Whole setup": export every server, set, switch and run setting to one file, and import one on another Mac or to swap between setups. Importing can add to what you have or replace it. A `.mcp.json` imports too, as servers only.
- Option+N (Alt+N on Windows and Linux) starts a new session. Esc stops a run.
- **Compare** (the two-column button in the header) runs one prompt with two setups at once, each with its own model and servers, and shows the answers side by side with time, cost, turns and tool calls. The faster and cheaper side is marked.
- **Export** (the download button in the header) saves the open session as Markdown: your messages, the answers, each tool call with its input and result folded away, errors and run stats.

## Waterfall and traces

Every run has a "Waterfall" row. It appears as soon as the run starts and grows while it works (marked "live"); open it to see the run as a trace: start-up and MCP connect,
each model call (from the request going out, so the wait for the first token is included), each
tool call coloured by kind, and subagents with their own model and tool calls nested underneath.
Ticks on the time axis mark each answer finishing. Click a row for its details: tokens, time to first
token, stop reason, which server, input and result sizes, and the error if it failed.

Some things to know when reading it:

- Times are when Ostler saw each event arrive from claude, to the millisecond. claude's events carry no times of their own.
- MCP servers connect in parallel and claude only reports how each ended up, so start-up is one bar with each server's status in its details.
- Agents run in the background in current Claude Code: the Agent call answers at once, and its bar runs until the agent reports back. Subagents stream no events of their own, so their model calls are inferred from the messages either side, and say so in their details.
- A tool's time includes any hooks you have on it. A Bash call that takes 12 seconds to run `ls` is usually a hook.

Export the trace as OTLP/JSON, using the GenAI semantic conventions (`chat`, `execute_tool` and
`invoke_agent` spans, `gen_ai.*` attributes):

- **Download OTLP JSON** saves the file. Load it into any trace viewer, or post it to a collector yourself:
  `curl -X POST -H 'content-type: application/json' --data @trace.json http://localhost:4318/v1/traces`
- **Send to collector** posts it to the OTLP/HTTP endpoint set under Run settings, with any headers it needs
  (for example `Authorization: Bearer …` and `Dash0-Dataset: …`). "Send every run" does this automatically.

The collector's header values are kept in `~/.ostler/state.json` and never sent to the browser. The
settings show them as `(saved)`, and they are left out of the setup export.

The same goes for the server list: env vars and headers whose names look like secrets (`*_KEY`,
`*TOKEN*`, `*SECRET*`, `Authorization` and so on) stay in the state file and reach the browser as
`(saved)`. Leave that as it is to keep the stored value, or type a new one to replace it. A header
only follows a server while its URL stays on the same host.

## Adding servers

The quick way: choose "Add server", paste a URL or the command that starts the server, press Enter. Ostler names it for you.

If a remote server wants a sign-in, a "Connect" button appears on it. Ostler handles the OAuth flow (discovery, client registration, PKCE), keeps the token in its own state file and refreshes it. The token is passed to claude as a header for that turn only, and never goes into your Claude config.

The tabs underneath cover the rest:

- **Find**: a starter shelf of popular servers, plus live search of the official MCP Registry.
- **Your own**: the full form, with env vars, headers and a set name.
- **Paste JSON**: a `.mcp.json`, a Claude Desktop config, or a bare `{ "name": { ... } }` map.
- **On this computer**: pulls in what Claude Code and Claude Desktop already have.

Servers and settings are stored in `~/.ostler/state.json` (mode 600, since it can hold tokens).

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
| `OSTLER_PORT` | 4747 | Port to serve on |
| `CLAUDE_BIN` | `claude` | Path to the Claude Code binary |
| `OSTLER_HOME` | `~/.ostler` | Where state is kept |

## Design notes

Hanken Grotesk and Commit Mono (self-hosted), Iconoir icons. One near-black theme, solid
surfaces, squared switches and a single deep-tide teal accent.
The full record, including the mark, is in [DESIGN.md](DESIGN.md).

Made by [FintonLabs](https://fintonlabs.com). MIT licence.
