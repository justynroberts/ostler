import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { quoteForCmd, resolveCommand, invocation, desktopConfigPath } from './spawn.mjs';

test('arguments are quoted for the C runtime, then every cmd.exe metacharacter is caret-escaped', () => {
  assert.equal(quoteForCmd('--print'), '^"--print^"');
  assert.equal(quoteForCmd('C:\\Users\\Ann Lee\\mcp.json'), '^"C:\\Users\\Ann^ Lee\\mcp.json^"');
  assert.equal(quoteForCmd('say "hi"'), '^"say^ \\^"hi\\^"^"');
  assert.equal(quoteForCmd('50%&calc'), '^"50^%^&calc^"');
  assert.equal(quoteForCmd('trailing\\'), '^"trailing\\\\^"');
  assert.equal(quoteForCmd('a&b', true), '^^^"a^^^&b^^^"');
});

test('on Windows a bare name is found on PATH with PATHEXT, and a .cmd runs through cmd.exe', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ostler-spawn-'));
  fs.writeFileSync(path.join(dir, 'claude.cmd'), '');
  const env = { PATH: `C:\\nowhere;${dir}`, PATHEXT: '.EXE;.CMD', ComSpec: 'C:\\Windows\\system32\\cmd.exe' };
  assert.equal(resolveCommand('claude', env, 'win32'), path.join(dir, 'claude.cmd'));
  const [file, args, extra] = invocation('claude', ['-p', 'a b'], env, 'win32');
  assert.equal(file, env.ComSpec);
  assert.deepEqual(args.slice(0, 3), ['/d', '/s', '/c']);
  assert.match(args[3], /claude\.cmd \^"-p\^" \^"a\^ b\^""$/);
  assert.equal(extra.windowsVerbatimArguments, true);
  fs.rmSync(dir, { recursive: true });
});

test('elsewhere, and for explicit paths, the command is left alone', () => {
  assert.deepEqual(invocation('claude', ['-p'], { PATH: '/usr/bin' }, 'darwin'), ['claude', ['-p'], {}]);
  assert.equal(resolveCommand('C:\\tools\\claude.exe', {}, 'win32'), 'C:\\tools\\claude.exe');
});

test('Claude Desktop config is looked for where each platform keeps it', () => {
  assert.match(desktopConfigPath('/Users/a', 'darwin'), /Library\/Application Support\/Claude\//);
  assert.equal(desktopConfigPath('/home/a', 'linux', {}), '/home/a/.config/Claude/claude_desktop_config.json');
  assert.match(desktopConfigPath('C:\\Users\\a', 'win32', { APPDATA: 'C:\\Users\\a\\AppData\\Roaming' }), /Roaming.Claude.claude_desktop_config\.json$/);
});
