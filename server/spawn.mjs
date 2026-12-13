// Starting programs the same way on macOS, Linux and Windows.
//
// On Windows `claude`, `npx` and most npm-installed tools are .cmd shims. Node refuses to spawn
// those without a shell, and a shell joins the arguments unquoted, so a temp path with a space in
// it would split. Here the command is looked up on PATH (with PATHEXT) first, and a .cmd or .bat
// runs through cmd.exe with every argument escaped.

import { spawn as nodeSpawn, execFile as nodeExecFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const isWindows = process.platform === 'win32';

// The escaping cross-spawn uses (MIT), which has survived years of npm on Windows: quote for the
// C runtime's argv parser, then caret-escape every cmd.exe metacharacter, quotes included, so cmd
// passes the text through untouched. npm's own shims in node_modules/.bin re-parse their
// arguments once more, so they get a second round.
const META = /([()\][%!^"`<>&|;, *?])/g;
const SHIM = /node_modules[\\/].bin[\\/][^\\/]+\.cmd$/i;

/** One argument as cmd.exe must see it to hand the program exactly this string. */
export function quoteForCmd(arg, doubleEscape = false) {
  let s = String(arg);
  s = s.replace(/(?=(\\+?)?)\1"/g, '$1$1\\"');
  s = s.replace(/(?=(\\+?)?)\1$/, '$1$1');
  s = `"${s}"`.replace(META, '^$1');
  return doubleEscape ? s.replace(META, '^$1') : s;
}

/** The file a command name resolves to on PATH, trying PATHEXT on Windows; the name itself if not found. */
export function resolveCommand(command, env = process.env, platform = process.platform) {
  if (platform !== 'win32' || /[\\/]/.test(command) || path.extname(command)) return command;
  const dirs = String(env.PATH || env.Path || '').split(';').filter(Boolean);
  const exts = String(env.PATHEXT || '.COM;.EXE;.BAT;.CMD').split(';').filter(Boolean);
  for (const dir of dirs) {
    for (const ext of exts) {
      const file = path.join(dir, command + ext.toLowerCase());
      try {
        if (fs.statSync(file).isFile()) return file;
      } catch {
        /* not here */
      }
    }
  }
  return command;
}

/** How to start command with args on this platform: [file, args, extra spawn options]. */
export function invocation(command, args = [], env = process.env, platform = process.platform) {
  const file = resolveCommand(command, env, platform);
  if (platform === 'win32' && /\.(cmd|bat)$/i.test(file)) {
    const twice = SHIM.test(file);
    const line = [path.normalize(file).replace(META, '^$1'), ...args.map((a) => quoteForCmd(a, twice))].join(' ');
    return [env.ComSpec || 'cmd.exe', ['/d', '/s', '/c', `"${line}"`], { windowsVerbatimArguments: true }];
  }
  return [file, args, {}];
}

export function spawn(command, args, options = {}) {
  const [file, argv, extra] = invocation(command, args, options.env || process.env);
  return nodeSpawn(file, argv, { ...options, ...extra, windowsHide: true });
}

export function execFile(command, args, options, callback) {
  const [file, argv, extra] = invocation(command, args, options?.env || process.env);
  return nodeExecFile(file, argv, { ...options, ...extra, windowsHide: true }, callback);
}

/** Where Claude Desktop keeps its config on this platform. */
export function desktopConfigPath(home, platform = process.platform, env = process.env) {
  if (platform === 'win32') return path.join(env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'Claude', 'claude_desktop_config.json');
  if (platform === 'linux') return path.join(env.XDG_CONFIG_HOME || path.join(home, '.config'), 'Claude', 'claude_desktop_config.json');
  return path.join(home, 'Library', 'Application Support', 'Claude', 'claude_desktop_config.json');
}

export { isWindows };

/** Stop a child and what it started. On Windows the child may be cmd.exe, so end the whole tree. */
export function killTree(child, signal = 'SIGTERM') {
  if (!child || child.exitCode !== null) return;
  if (isWindows && child.pid) {
    nodeSpawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore', windowsHide: true }).on('error', () => child.kill());
    return;
  }
  child.kill(signal);
}
