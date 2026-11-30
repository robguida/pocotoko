// Assemble the local desktop marketplace in a fresh directory. The skills-only
// browser package lives directly in src/core/chatgpt and needs no build.
import fs from 'node:fs';
import path from 'node:path';
import { checkSandboxFolder, kitRoot, sandboxDir } from './lib/guard.mjs';
import { isMain } from './lib/is-main.mjs';

const repo = kitRoot();
const src = path.join(repo, 'src');

function writeJson(file, value) {
  fs.writeFileSync(file, JSON.stringify(value, null, 2) + '\n', { flag: 'wx' });
}

function hookCommand(nodePath, windowsCmd) {
  const quotePosix = (value) => "'" + value.replaceAll("'", "'\\''") + "'";
  const command = quotePosix(nodePath) + ' "$PLUGIN_ROOT/hooks/desktop-meter.cjs"';
  if (process.platform !== 'win32') return { command };
  if (windowsCmd) {
    if (/[%!\r\n"]/.test(nodePath)) throw new Error('Node path cannot be represented safely in Command Prompt.');
    return { command, commandWindows: '""' + nodePath + '" "%PLUGIN_ROOT%\\hooks\\desktop-meter.cjs""' };
  }
  return { command, commandWindows: "& '" + nodePath.replaceAll("'", "''") + "' (Join-Path $env:PLUGIN_ROOT 'hooks/desktop-meter.cjs')" };
}

export function buildMarketplace({ windowsCmd = false } = {}) {
  if (Number(process.versions.node.split('.')[0]) < 22) throw new Error('Use Node.js 22 or later.');
  fs.mkdirSync(sandboxDir(repo), { recursive: true });
  const problems = checkSandboxFolder({ repo });
  if (problems.length) throw new Error(problems.join('\n'));
  const root = fs.mkdtempSync(path.join(sandboxDir(repo), 'chatgpt-marketplace-'));
  const plugins = path.join(root, 'plugins');
  fs.mkdirSync(plugins);
  const entries = [];
  const failures = [];
  for (const part of ['core', 'search']) {
    try {
      const source = path.join(src, part);
      const portable = path.join(source, 'chatgpt');
      const manifest = JSON.parse(fs.readFileSync(path.join(portable, 'plugin.json'), 'utf8'));
      const dest = path.join(plugins, manifest.name);
      fs.mkdirSync(dest);
      fs.copyFileSync(path.join(portable, 'plugin.json'), path.join(dest, 'plugin.json'));
      fs.copyFileSync(path.join(repo, 'LICENSE'), path.join(dest, 'LICENSE'));
      if (part === 'core') {
        fs.cpSync(path.join(portable, 'skills'), path.join(dest, 'skills'), { recursive: true });
        const hooks = path.join(dest, 'hooks');
        fs.mkdirSync(hooks);
        for (const name of ['meter.cjs', 'desktop-meter.cjs']) {
          fs.copyFileSync(path.join(source, 'hooks', name), path.join(hooks, name));
        }
        const handler = { type: 'command', ...hookCommand(process.execPath, windowsCmd), timeout: 5 };
        const events = ['PostModelRequest', 'PostCompact', 'UserPromptSubmit'];
        writeJson(path.join(hooks, 'hooks.json'), {
          hooks: Object.fromEntries(events.map((event) => [event, [{ hooks: [handler] }]])),
        });
      } else {
        fs.cpSync(path.join(source, 'server'), path.join(dest, 'server'), { recursive: true });
        fs.copyFileSync(path.join(source, 'desktop.cjs'), path.join(dest, 'desktop.cjs'));
        const mcp = JSON.parse(fs.readFileSync(path.join(portable, 'mcp.json'), 'utf8'));
        mcp.mcpServers[manifest.name].command = process.execPath;
        writeJson(path.join(dest, 'mcp.json'), mcp);
      }
      entries.push({
        name: manifest.name, source: { source: 'local', path: './plugins/' + manifest.name },
        policy: { installation: 'AVAILABLE', authentication: 'ON_INSTALL' }, category: 'Productivity',
      });
    } catch (err) { failures.push(part + ': ' + err.message); }
  }
  const summary = 'packages succeeded ' + entries.length + ', failed ' + failures.length + ', skipped 0';
  if (failures.length) throw new Error([summary, ...failures].join('\n'));
  const catalog = path.join(root, '.agents', 'plugins');
  fs.mkdirSync(catalog, { recursive: true });
  writeJson(path.join(catalog, 'marketplace.json'), {
    name: 'pocotoko', interface: { displayName: 'PocoToko' }, plugins: entries,
  });
  return { root, summary };
}

if (isMain(import.meta.url)) {
  try {
    const args = process.argv.slice(2);
    if (args.length && !(args.length === 1 && args[0] === '--windows-cmd')) {
      throw new Error('Usage: node scripts/build-chatgpt.mjs [--windows-cmd]');
    }
    const result = buildMarketplace({ windowsCmd: args.includes('--windows-cmd') });
    console.log(result.summary + '\n' + result.root);
  } catch (err) { console.error(err.message); process.exitCode = 1; }
}
