// MIT License - Copyright (c) fintonlabs.com
//
// The Mac app: starts Ostler's own backend inside this process and shows it in a
// window. Nothing about the backend changes; it is the same server `npm start`
// runs, on the same port, with the same ~/.ostler state.
import { app, BrowserWindow, dialog, shell } from 'electron';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SMOKE = process.env.OSTLER_SMOKE === '1';
const PREFERRED_PORT = Number(process.env.OSTLER_PORT || 4747);

// An app started from Finder gets launchd's PATH (/usr/bin:/bin:...), not the
// one in your terminal, so `claude`, `npx` and `uvx` would all be missing.
// Ask the login shell what it uses, and add the usual install locations too.
function repairPath() {
  const home = os.homedir();
  const parts = [];
  if (process.platform === 'win32') {
    // Windows apps inherit the user's PATH already; add where Claude Code and npm put things.
    parts.push(
      ...(process.env.PATH || process.env.Path || '').split(path.delimiter),
      path.join(home, '.local', 'bin'),
      path.join(process.env.APPDATA || path.join(home, 'AppData', 'Roaming'), 'npm'),
    );
    process.env.PATH = [...new Set(parts.filter(Boolean))].join(path.delimiter);
    return;
  }
  try {
    const shellBin = process.env.SHELL || (process.platform === 'darwin' ? '/bin/zsh' : '/bin/bash');
    const out = execFileSync(shellBin, ['-ilc', 'printf "__OSTLER__%s__OSTLER__" "$PATH"'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const found = out.match(/__OSTLER__(.*?)__OSTLER__/s);
    if (found) parts.push(...found[1].split(':'));
  } catch {
    /* no usable login shell: the fallbacks below still cover the common cases */
  }
  parts.push(
    ...(process.env.PATH || '').split(':'),
    path.join(home, '.local', 'bin'),
    path.join(home, '.claude', 'local'),
    path.join(home, '.bun', 'bin'),
    path.join(home, '.cargo', 'bin'),
    path.join(home, '.npm-global', 'bin'),
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  );
  process.env.PATH = [...new Set(parts.filter(Boolean))].join(':');
}

function portIsFree(port) {
  return new Promise((resolve) => {
    const probe = net.createServer();
    probe.once('error', () => resolve(false));
    probe.once('listening', () => probe.close(() => resolve(true)));
    probe.listen(port, '127.0.0.1');
  });
}

function anyFreePort() {
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const { port } = probe.address();
      probe.close(() => resolve(port));
    });
  });
}

async function waitForServer(origin) {
  for (let i = 0; i < 100; i++) {
    try {
      const r = await fetch(`${origin}/api/state`);
      if (r.ok) return;
    } catch {
      /* not listening yet */
    }
    await new Promise((r) => setTimeout(r, 100));
  }
  throw new Error(`Ostler's backend did not start on ${origin}`);
}

let origin = '';
let win = null;

const isOurs = (url) => {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
};

function openOutside(url) {
  if (/^https?:\/\//.test(url)) shell.openExternal(url);
}

const SPLASH = path.join(path.dirname(fileURLToPath(import.meta.url)), 'splash.html');

// With no origin yet, the window shows the splash while the backend starts; show() points it at
// the app once it is up.
function createWindow() {
  win = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 720,
    minHeight: 480,
    show: !SMOKE,
    title: 'Ostler',
    backgroundColor: '#0f1214',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  });

  // Sign-in pages and server websites belong in the real browser, where the
  // user's passwords and sessions are. The page falls back to navigating
  // itself when a pop-up is refused, so catch that too.
  win.webContents.setWindowOpenHandler(({ url }) => {
    openOutside(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (event, url) => {
    if (isOurs(url)) return;
    event.preventDefault();
    openOutside(url);
  });

  win.on('closed', () => {
    win = null;
  });
  if (origin) win.loadURL(origin);
  else if (!SMOKE) win.loadFile(SPLASH);
  return win;
}

/** Moves the window from the splash to the app, without replaying the splash there. */
function showApp(window) {
  if (window.isDestroyed()) return;
  window.loadURL(SMOKE ? origin : `${origin}/?splashed`);
}

// Used by the release script: prove the packaged app can start its backend and
// draw its interface on a machine that has none of this checkout around it.
async function smoke(window) {
  const fail = (why) => {
    console.error(`OSTLER_SMOKE_FAIL ${why}`);
    app.exit(1);
  };
  const timer = setTimeout(() => fail('timed out'), 30_000);
  window.webContents.once('did-fail-load', (_e, code, desc) => fail(`load failed: ${code} ${desc}`));
  window.webContents.once('did-finish-load', async () => {
    try {
      let drawn = 0;
      for (let i = 0; i < 50 && !drawn; i++) {
        drawn = await window.webContents.executeJavaScript(
          'document.querySelectorAll("#root button, #root textarea").length',
        );
        if (!drawn) await new Promise((r) => setTimeout(r, 200));
      }
      clearTimeout(timer);
      if (!drawn) return fail('the page loaded but drew no controls');
      console.log(`OSTLER_SMOKE_OK ${drawn} controls at ${origin}`);
      app.exit(0);
    } catch (err) {
      fail(err.message);
    }
  });
}

// Ostler was called Pane until 0.3.0. Its window kept sessions and preferences in the Pane
// profile; copy that profile across once so they survive the rename. The old one is left alone.
function adoptLegacyProfile() {
  if (SMOKE) return;
  const current = app.getPath('userData');
  const legacy = path.join(app.getPath('appData'), 'Pane');
  if (fs.existsSync(current) || !fs.existsSync(legacy)) return;
  try {
    fs.cpSync(legacy, current, { recursive: true, filter: (src) => !/Singleton(Lock|Socket|Cookie)$/.test(src) });
  } catch {
    /* start with a fresh profile */
  }
}
adoptLegacyProfile();

if (!SMOKE && !app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!win) return;
    if (win.isMinimized()) win.restore();
    win.focus();
  });

  app.whenReady().then(async () => {
    try {
      // The window and its splash come up first: finding the login shell's PATH and starting
      // the backend can take a few seconds.
      const window = createWindow();
      // repairPath() blocks this process; let the splash load first so it can play meanwhile.
      if (!SMOKE) await new Promise((r) => { window.webContents.once('did-finish-load', r); setTimeout(r, 1500); });
      repairPath();
      const port = (await portIsFree(PREFERRED_PORT)) ? PREFERRED_PORT : await anyFreePort();
      process.env.OSTLER_PORT = String(port);
      origin = `http://localhost:${port}`;
      await import('../server/index.mjs');
      await waitForServer(origin);
      if (SMOKE) smoke(window);
      showApp(window);
    } catch (err) {
      if (SMOKE) {
        console.error(`OSTLER_SMOKE_FAIL ${err.message}`);
        app.exit(1);
      }
      dialog.showErrorBox('Ostler could not start', err.message || String(err));
      app.exit(1);
    }
  });

  app.on('activate', () => {
    if (!win && origin) createWindow();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
