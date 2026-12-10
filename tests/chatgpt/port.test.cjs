'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('../helpers/server-harness.cjs');
const { REPO_TOP, makeTempDir, removeDir } = require('../helpers/tmpdir-sandbox.cjs');
const { NOTICE } = require('../../src/search/server/envelope.cjs');
const { LINES } = require('../../src/search/server/server.cjs');
const { spawnSync } = require('node:child_process');

const IS_WIN = process.platform === 'win32';
const BUILD_SCRIPT = path.join(REPO_TOP, 'scripts', 'build-chatgpt.mjs');
const METER_LAUNCHER = path.join(REPO_TOP, 'tests', 'helpers', 'desktop-meter-launch.cjs');
const METER_ENTRY_LAUNCHER = path.join(REPO_TOP, 'tests', 'helpers', 'desktop-meter-entry-launch.cjs');
const REFUSED_PROTECTED = 'refused: the folder is a configuration or plugin data directory';
const REFUSED_PLUGINS = 'refused: the folder is the plugins folder or inside it';
const UNSAFE_SETTINGS = 'Search is off: the local settings folder is unsafe or unreadable.';

let build, root, core, search, launch;
const builtRoots = [];
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));

/** Remove a marketplace folder this file built; only ever a sandbox/chatgpt-marketplace-* folder. */
function removeBuilt(dir) {
  if (dir && path.dirname(dir) === path.join(REPO_TOP, 'sandbox') && path.basename(dir).startsWith('chatgpt-marketplace-')) {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test.before(async () => {
  build = await import('../../scripts/build-chatgpt.mjs');
  root = build.buildMarketplace().root;
  builtRoots.push(root);
  const catalog = json(path.join(root, '.agents', 'plugins', 'marketplace.json'));
  [core, search] = catalog.plugins.map((p) => path.resolve(root, p.source.path));
  const mcp = json(path.join(search, 'mcp.json'));
  launch = Object.values(mcp.mcpServers)[0];
});
test.after(() => {
  H.cleanup();
  for (const dir of builtRoots.splice(0)) removeBuilt(dir);
});

test('the browser package discovers both skills and has no local hooks or MCP server', () => {
  const browser = path.join(REPO_TOP, 'src', 'core', 'chatgpt');
  assert.equal(json(path.join(browser, 'plugin.json')).name, 'pocotoko');
  for (const skill of ['handoff', 'model-routing']) {
    const file = path.join('skills', skill, 'SKILL.md');
    const text = fs.readFileSync(path.join(browser, file), 'utf8');
    assert.ok(text.includes('name: ' + skill));
    assert.equal(fs.readFileSync(path.join(core, file), 'utf8'), text);
  }
  assert.ok(!fs.existsSync(path.join(browser, 'hooks')));
  assert.ok(!fs.existsSync(path.join(browser, 'mcp.json')));
  assert.equal(launch.type, 'stdio');
  assert.equal(launch.command, process.execPath);
  assert.deepEqual(launch.args, ['${PLUGIN_ROOT}/desktop.cjs']);
});

function startSearch(run, direct = true, cwd = run.proj, { args = [], execPath = launch.command, env = {} } = {}) {
  // As in the existing server harness, the enabled-index test stops the Git
  // ancestor check at the fixture boundary. Real installations retain it.
  return H.start({
    direct, serverFile: launch.args[0].replace('${PLUGIN_ROOT}', search), execPath, args,
    env: H.childEnv(run, { CLAUDE_PROJECT_DIR: run.proj, CODEX_HOME: run.cfg, ...env }),
    cwd, seams: { gitCeiling: run.base, globalExcludes: null },
  });
}

/** Write <home>/.pocotoko/search/search-config.json and return the search data folder. */
function writeSearchConfig(run, config) {
  const data = path.join(run.home, '.pocotoko', 'search');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'search-config.json'), JSON.stringify(config));
  return data;
}

/** A hard link (or copy) of the running Node inside dir, as the core meter tests plant one. */
function plantNode(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const target = path.join(dir, path.basename(process.execPath));
  try {
    fs.linkSync(process.execPath, target);
  } catch (_) {
    fs.copyFileSync(process.execPath, target);
    fs.chmodSync(target, 0o755);
  }
  return target;
}

test('the packaged stdio entry advertises four tools and stays off until the current folder is enabled', async () => {
  const run = H.makeBase('desktop-off', { 'note.md': 'Unlisted document.' });
  const client = startSearch(run);
  try {
    await client.initialize();
    const list = await client.request('tools/list', {});
    assert.deepEqual(list.result.tools.map((t) => t.name).sort(), ['get', 'refresh', 'search', 'status']);
    for (const tool of list.result.tools) assert.equal(tool.annotations.readOnlyHint, tool.name !== 'refresh');
    assert.equal((await H.status(client)).state, 'off');
    assert.ok(!fs.existsSync(path.join(run.home, '.pocotoko')));
  } finally { await client.close(); }
});

test('an unreadable exclusion list leaves the desktop search index disabled', async () => {
  const run = H.makeBase('desktop-config');
  const data = writeSearchConfig(run, { projects: [run.proj], never_terms: {} });
  const client = startSearch(run);
  try {
    await client.initialize();
    const status = await H.status(client);
    assert.equal(status.state, 'off');
    assert.ok(!fs.existsSync(path.join(data, 'indexes')));
  } finally { await client.close(); }
});

test('desktop search reads only JSON-array lists of non-empty strings; any other list form turns search off', async () => {
  const run = H.makeBase('desktop-strict', { 'note.md': 'Listed document.' });
  const cases = [
    ['projects as a word', { projects: 'x' }],
    ['projects as one path string', { projects: run.proj }],
    ['never_globs with an empty entry', { projects: [run.proj], never_globs: [''] }],
    ['never_folders with a number', { projects: [run.proj], never_folders: [1] }],
  ];
  const failed = [];
  let succeeded = 0;
  for (const [label, config] of cases) {
    const data = writeSearchConfig(run, config);
    const client = startSearch(run);
    try {
      await client.initialize();
      const status = await H.status(client);
      if (status.state !== 'off') failed.push(label + ': state ' + status.state);
      else if (!status.warnings.includes(LINES.CONFIG_UNREADABLE)) failed.push(label + ': no unreadable-config warning');
      else if (fs.existsSync(path.join(data, 'indexes'))) failed.push(label + ': an index was written');
      else succeeded++;
    } catch (err) {
      failed.push(label + ': ' + err.message);
    } finally { await client.close(); }
  }
  assert.deepEqual(failed, []);
  assert.equal(succeeded, cases.length);
});

test('the desktop entry refuses a project root that is, or sits inside, a configuration or plugin folder', async () => {
  const run = H.makeBase('desktop-protected');
  // startSearch sets CODEX_HOME to run.cfg.
  const cases = [
    ['~/.codex', path.join(run.home, '.codex'), REFUSED_PROTECTED],
    ['inside ~/.codex', path.join(run.home, '.codex', 'work'), REFUSED_PROTECTED],
    ['~/.agents', path.join(run.home, '.agents'), REFUSED_PROTECTED],
    ['inside ~/.agents', path.join(run.home, '.agents', 'plugins'), REFUSED_PROTECTED],
    ['~/.claude', path.join(run.home, '.claude'), REFUSED_PROTECTED],
    ['inside ~/.claude', path.join(run.home, '.claude', 'projects'), REFUSED_PROTECTED],
    ['~/.pocotoko', path.join(run.home, '.pocotoko'), REFUSED_PROTECTED],
    ['inside ~/.pocotoko', path.join(run.home, '.pocotoko', 'work'), REFUSED_PROTECTED],
    ['CODEX_HOME', run.cfg, REFUSED_PROTECTED],
    ['inside CODEX_HOME', path.join(run.cfg, 'work'), REFUSED_PROTECTED],
    // The plugin folder has its own, older refusal line.
    ['the plugin folder', search, REFUSED_PLUGINS],
    ['inside the plugin folder', path.join(search, 'server'), REFUSED_PLUGINS],
  ];
  for (const [, dir] of cases) fs.mkdirSync(dir, { recursive: true });
  const data = writeSearchConfig(run, { projects: cases.map(([, dir]) => dir) });
  const failed = [];
  let succeeded = 0;
  for (const [label, dir, reason] of cases) {
    const client = startSearch(run, true, dir, { env: { CLAUDE_PROJECT_DIR: undefined } });
    try {
      await client.initialize();
      const status = await H.status(client);
      if (status.state !== 'off' || status.reason !== reason) failed.push(label + ': ' + status.state + ' / ' + status.reason);
      else succeeded++;
    } catch (err) {
      failed.push(label + ': ' + err.message);
    } finally { await client.close(); }
  }
  assert.deepEqual(failed, []);
  assert.equal(succeeded, cases.length);
  assert.ok(!fs.existsSync(path.join(data, 'indexes')));
});

test('a local settings folder that is a file turns desktop search off', async () => {
  const run = H.makeBase('desktop-unsafe-file');
  fs.writeFileSync(path.join(run.home, '.pocotoko'), 'not a folder');
  const client = startSearch(run);
  try {
    await client.initialize();
    const status = await H.status(client);
    assert.equal(status.install_mode, 'none');
    assert.equal(status.state, 'off');
    assert.equal(status.reason, UNSAFE_SETTINGS);
    assert.ok(fs.statSync(path.join(run.home, '.pocotoko')).isFile());
  } finally { await client.close(); }
});

test('a local settings folder that links elsewhere turns desktop search off, even with a valid config behind it', async (t) => {
  const run = H.makeBase('desktop-unsafe-link', { 'note.md': 'Listed document.' });
  const elsewhere = path.join(run.base, 'elsewhere');
  const data = path.join(elsewhere, 'search');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'search-config.json'), JSON.stringify({ projects: [run.proj] }));
  try {
    // A junction on Windows (no admin rights needed), a folder symlink elsewhere.
    fs.symlinkSync(elsewhere, path.join(run.home, '.pocotoko'), IS_WIN ? 'junction' : 'dir');
  } catch (err) {
    t.skip('this system refused to make a folder link: ' + err.code);
    return;
  }
  const client = startSearch(run);
  try {
    await client.initialize();
    const status = await H.status(client);
    assert.equal(status.install_mode, 'none');
    assert.equal(status.state, 'off');
    assert.equal(status.reason, UNSAFE_SETTINGS);
    assert.ok(!fs.existsSync(path.join(data, 'indexes')));
  } finally { await client.close(); }
});

test('a Node program inside the launch folder keeps desktop search off', async () => {
  const run = H.makeBase('desktop-node', { 'note.md': 'Listed document.' });
  const planted = plantNode(path.join(run.proj, 'tools'));
  const data = writeSearchConfig(run, { projects: [run.proj] });
  // No CLAUDE_PROJECT_DIR: in desktop mode the launch folder is the project.
  const client = startSearch(run, true, run.proj, { execPath: planted, env: { CLAUDE_PROJECT_DIR: undefined } });
  try {
    await client.initialize();
    const status = await H.status(client);
    assert.equal(status.state, 'off');
    assert.equal(status.reason, LINES.NODE_IN_PROJECT);
    assert.ok(!fs.existsSync(path.join(data, 'indexes')));
  } finally { await client.close(); }
  // Desktop mode judges the launch folder, never CLAUDE_PROJECT_DIR.
  const elsewhere = path.join(run.base, 'elsewhere');
  fs.mkdirSync(elsewhere);
  const other = startSearch(run, true, elsewhere, { execPath: planted, env: { CLAUDE_PROJECT_DIR: run.proj } });
  try {
    await other.initialize();
    const status = await H.status(other);
    assert.equal(status.state, 'off');
    assert.equal(status.reason, 'not enabled for this project');
  } finally { await other.close(); }
});

test('desktop --skip-report refuses a project that is not enabled and lists an enabled one', async () => {
  const run = H.makeBase('desktop-skip', { 'notes/a.md': '# A\n\nfine\n', '.hidden.md': 'hidden\n' });
  writeSearchConfig(run, { projects: [] });
  const off = startSearch(run, false, run.proj, { args: ['--skip-report'], env: { CLAUDE_PROJECT_DIR: undefined } });
  assert.equal(await off.exited, 1);
  assert.deepEqual(off.lines, ['skip report: not enabled for this project']);
  assert.ok(!off.lines.some((l) => l.includes('a.md') || l.includes('.hidden')));
  writeSearchConfig(run, { projects: [run.proj] });
  const on = startSearch(run, false, run.proj, { args: ['--skip-report'], env: { CLAUDE_PROJECT_DIR: undefined } });
  assert.equal(await on.exited, 0);
  assert.ok(on.lines.includes('hidden\t".hidden.md"'), on.lines.join('\n'));
  assert.match(on.lines[on.lines.length - 1], /indexable 1$/);
});

test('the packaged search adapter ranks, retrieves and refreshes only the opted-in project', async () => {
  const run = H.makeBase('desktop-search', {
    'notes/orchard.md': '# Grafting\n\nThe orchard uses a scion graft for quince.',
    'notes/skip.md': 'search: do not index\n\nPrivate orchard orchard orchard',
  });
  const data = writeSearchConfig(run, { projects: [run.proj] });
  const other = startSearch(run, true, run.tmp);
  try {
    await other.initialize();
    assert.equal((await H.status(other)).state, 'off');
  } finally { await other.close(); }
  const client = startSearch(run, false);
  try {
    await client.initialize();
    assert.equal((await H.waitFresh(client)).state, 'fresh');
    const results = H.payloadOf(await client.call('search', { query: 'quince' }), NOTICE).results;
    assert.equal(results[0].file, 'notes/orchard.md');
    assert.match(H.textOf(await client.call('get', { id: results[0].id })), /scion graft/);
    fs.writeFileSync(path.join(run.proj, 'notes', 'new.md'), 'Apple rootstock for the nursery.');
    const refreshed = await client.call('refresh', {});
    assert.ok(!refreshed.error && !refreshed.result.isError);
    const updated = H.payloadOf(await client.call('search', { query: 'rootstock' }), NOTICE);
    assert.equal(updated.results[0].file, 'notes/new.md');
    assert.ok(fs.existsSync(path.join(data, 'indexes')));
    assert.ok(!H.holds(data, 'Private orchard'));
  } finally { await client.close(); }
});

/** The packaged meter's handle(), and event helpers bound to one run. */
function meterFor(run, env = { PLUGIN_DATA: run.cfg }) {
  const { handle } = require(path.join(core, 'hooks', 'desktop-meter.cjs'));
  const event = (hook_event_name, fields = {}) => handle({ cwd: run.proj, session_id: 'first', hook_event_name, ...fields }, env, run.base);
  const sample = (size, extra) => event('PostModelRequest', {
    kind: 'sampling', status: 'completed', token_usage: { input_tokens: size, cached_input_tokens: size, total_tokens: size * 4 }, ...extra,
  });
  return { handle, event, sample, prompt: () => event('UserPromptSubmit') };
}

test('desktop meter measures one request, rearms after compaction and isolates chat sessions', () => {
  const run = H.makeBase('desktop-meter');
  const { event, sample, prompt } = meterFor(run);
  assert.equal(prompt(), null);
  sample(90000);
  assert.equal(prompt(), null);
  sample(110000);
  assert.match(prompt().systemMessage, /110000 tokens/);
  assert.equal(prompt(), null);
  sample(160000, { agent_id: 'helper' });
  sample(160000, { kind: 'foreground_compaction' });
  sample(160000, { status: 'failed' });
  assert.equal(prompt(), null);
  sample(160000);
  assert.equal(event('UserPromptSubmit', { session_id: 'other' }), null);
  assert.match(prompt().hookSpecificOutput.additionalContext, /handoff/);
  event('PostCompact', { trigger: 'auto' });
  assert.equal(prompt(), null);
  sample(105000);
  assert.match(prompt().systemMessage, /105000 tokens/);
  sample(180000);
  sample(null);
  assert.equal(prompt(), null);
});

test('desktop meter measures a completed request that names no kind, and skips one that names another kind', () => {
  const noKind = meterFor(H.makeBase('desktop-meter-nokind'));
  noKind.sample(120000, { kind: undefined });
  assert.match(noKind.prompt().systemMessage, /120000 tokens/);
  const otherKind = meterFor(H.makeBase('desktop-meter-otherkind'));
  otherKind.sample(120000, { kind: 'foreground_compaction' });
  assert.equal(otherKind.prompt(), null);
  const cancelled = meterFor(H.makeBase('desktop-meter-cancelled'));
  cancelled.sample(120000, { kind: undefined, status: 'cancelled' });
  assert.equal(cancelled.prompt(), null);
});

test('desktop meter ignores a request with agent_type but no agent_id', () => {
  const run = H.makeBase('desktop-meter-agent-type');
  const { sample, prompt } = meterFor(run);
  sample(160000, { agent_type: 'worker' });
  assert.equal(prompt(), null);
  sample(160000);
  assert.ok(prompt(), 'the same request from the main thread warns');
});

test('desktop meter with handoff_note false repeats the measured message as context, with no hand-off wording', () => {
  const run = H.makeBase('desktop-meter-no-handoff');
  fs.writeFileSync(path.join(run.cfg, 'meter-config.json'), JSON.stringify({ handoff_note: false }));
  const { sample, prompt } = meterFor(run);
  sample(160000);
  const out = prompt();
  assert.match(out.systemMessage, /160000 tokens\. A fresh chat is recommended\./);
  assert.equal(out.hookSpecificOutput.additionalContext, out.systemMessage);
  assert.doesNotMatch(out.hookSpecificOutput.additionalContext, /handoff/i);
});

test('desktop meter writes nothing when PLUGIN_DATA is missing, relative or a network path, Node is inside the project, or the data root is inside the project', async (t) => {
  const run = H.makeBase('desktop-meter-guards');
  const control = path.join(run.base, 'control');
  fs.mkdirSync(control);
  const projectData = path.join(run.proj, 'data');
  fs.mkdirSync(projectData);
  const relative = 'pocotoko-relative-plugin-data-' + path.basename(run.base);
  const post = (env, cwd = run.proj) => meterFor(run, env).handle({
    cwd, session_id: 'guard', hook_event_name: 'PostModelRequest', status: 'completed', token_usage: { input_tokens: 120000 },
  }, env, run.base);
  // Control: the same request with a sound data folder writes a sample.
  assert.equal(post({ PLUGIN_DATA: control }), null);
  assert.ok(fs.existsSync(path.join(control, 'state', 'sessions')));
  const before = { cfg: H.listingKey(run.cfg), proj: H.listingKey(run.proj) };
  const cases = [
    ['PLUGIN_DATA missing', {}, run.proj],
    ['PLUGIN_DATA relative', { PLUGIN_DATA: relative }, run.proj],
    // The guard compares the real path of the running Node (links resolved), so use that folder.
    ['Node inside the project', { PLUGIN_DATA: run.cfg }, path.dirname(fs.realpathSync.native(process.execPath))],
    ['data root inside the project', { PLUGIN_DATA: projectData }, run.proj],
  ];
  const failed = [];
  for (const [label, env, cwd] of cases) {
    try {
      const out = post(env, cwd);
      if (out !== null) failed.push(label + ': returned ' + JSON.stringify(out));
    } catch (err) {
      failed.push(label + ': threw ' + err.message);
    }
  }
  assert.deepEqual(failed, []);
  assert.equal(H.listingKey(run.cfg), before.cfg, 'the data folder is unchanged');
  assert.equal(H.listingKey(run.proj), before.proj, 'the project is unchanged');
  assert.ok(!fs.existsSync(path.resolve(relative)), 'nothing is made beside the current folder');
  await t.test('a network PLUGIN_DATA (Windows form)', { skip: IS_WIN ? false : 'a UNC path is a Windows path form' }, () => {
    assert.equal(post({ PLUGIN_DATA: '\\\\localhost\\share\\pocotoko-data' }), null);
    assert.equal(post({ PLUGIN_DATA: run.cfg }, '\\\\localhost\\share\\project'), null);
    assert.equal(H.listingKey(run.cfg), before.cfg);
  });
});

/** The packaged hook command with a test launcher placed before the script part (same shell, same quoting). */
function withLauncher(command, form, launcher) {
  const marker = { posix: '"$PLUGIN_ROOT/hooks/', powershell: '(Join-Path $env:PLUGIN_ROOT', cmd: '"%PLUGIN_ROOT%\\hooks' }[form];
  const at = command.indexOf(marker);
  assert.ok(at > 0, 'the built ' + form + ' command holds its script part');
  assert.ok(!/['"%!$`]/.test(launcher), 'the launcher path needs no escaping');
  const quoted = form === 'cmd' ? '"' + launcher + '"' : "'" + launcher + "'";
  return command.slice(0, at) + quoted + ' ' + command.slice(at);
}

/**
 * Run one built hook command through its shell. seams: null runs it as built. launcher: the
 * test launcher put before the script when seams are given (METER_LAUNCHER calls main();
 * METER_ENTRY_LAUNCHER only loads the meter, so its own entry line must start it).
 */
function runHookCommand(run, pluginRoot, command, form, seams = null, launcher = METER_LAUNCHER) {
  const env = H.childEnv(run, { PLUGIN_ROOT: pluginRoot, PLUGIN_DATA: run.cfg });
  if (seams) env.DESKTOP_METER_TEST_SEAMS = JSON.stringify(seams);
  const text = seams ? withLauncher(command, form, launcher) : command;
  let shell, args, verbatim = false;
  if (form === 'posix') [shell, args] = ['/bin/sh', ['-c', text]];
  else if (form === 'powershell') {
    shell = path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    args = ['-NoProfile', '-NonInteractive', '-Command', text];
  } else {
    shell = path.join(process.env.SystemRoot, 'System32', 'cmd.exe');
    args = ['/d', '/s', '/c', text];
    verbatim = true;
  }
  // The test checks the command form, not speed: a cold PowerShell start on CI can take several seconds.
  return spawnSync(shell, args, {
    cwd: run.proj, env, encoding: 'utf8', windowsVerbatimArguments: verbatim,
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'first', cwd: run.proj }),
    timeout: 30000, windowsHide: true,
  });
}

function promptHandler(pluginRoot) {
  const hooks = json(path.join(pluginRoot, 'hooks', 'hooks.json')).hooks;
  for (const e of ['PostModelRequest', 'PostCompact', 'UserPromptSubmit']) {
    assert.equal(hooks[e][0].hooks[0].type, 'command');
    assert.equal(hooks[e][0].hooks[0].timeout, 30);
  }
  return hooks.UserPromptSubmit[0].hooks[0];
}

/** Store a sample above the soft line for session "first", as a completed request would. */
function storeSample(run, pluginRoot, size) {
  const { handle } = require(path.join(pluginRoot, 'hooks', 'desktop-meter.cjs'));
  handle({
    cwd: run.proj, session_id: 'first', hook_event_name: 'PostModelRequest', status: 'completed', token_usage: { input_tokens: size },
  }, { PLUGIN_DATA: run.cfg }, run.base);
  assert.ok(fs.existsSync(path.join(run.cfg, 'state', 'sessions')));
}

const nativeForm = IS_WIN ? 'powershell' : 'posix';
const nativeCommand = (handler) => (IS_WIN ? handler.commandWindows : handler.command);

test('packaged prompt hook exits cleanly with no output when state would be inside a Git checkout', () => {
  const run = H.makeBase('desktop-hook-entry');
  const result = runHookCommand(run, core, nativeCommand(promptHandler(core)), nativeForm);
  assert.equal(result.status, 0, String(result.error || result.stderr));
  assert.equal(result.stdout, '');
  assert.deepEqual(fs.readdirSync(run.cfg), []);
});

test('packaged prompt hook prints a warning through the built hooks.json when a stored sample is above the soft line', () => {
  const run = H.makeBase('desktop-hook-warn');
  storeSample(run, core, 120000);
  const result = runHookCommand(run, core, nativeCommand(promptHandler(core)), nativeForm, { gitCeiling: run.base });
  assert.equal(result.status, 0, String(result.error || result.stderr));
  assert.match(JSON.parse(result.stdout).systemMessage, /120000 tokens/);
});

test('the shipped entry line starts the packaged meter when Node runs it as the main script', () => {
  const run = H.makeBase('desktop-hook-entry-line');
  storeSample(run, core, 120000);
  const result = runHookCommand(run, core, nativeCommand(promptHandler(core)), nativeForm, { gitCeiling: run.base }, METER_ENTRY_LAUNCHER);
  assert.equal(result.status, 0, String(result.error || result.stderr));
  assert.match(JSON.parse(result.stdout).systemMessage, /120000 tokens/);
});

test('the --windows-cmd build runs through Command Prompt', { skip: IS_WIN ? false : 'Command Prompt exists only on Windows' }, () => {
  const cmdRoot = build.buildMarketplace({ windowsCmd: true }).root;
  builtRoots.push(cmdRoot);
  const cmdCore = path.join(cmdRoot, 'plugins', 'pocotoko');
  const handler = promptHandler(cmdCore);
  assert.match(handler.commandWindows, /^""/);
  const declined = H.makeBase('desktop-hook-cmd');
  const quiet = runHookCommand(declined, cmdCore, handler.commandWindows, 'cmd');
  assert.equal(quiet.status, 0, String(quiet.error || quiet.stderr));
  assert.equal(quiet.stdout, '');
  const run = H.makeBase('desktop-hook-cmd-warn');
  storeSample(run, cmdCore, 120000);
  const warned = runHookCommand(run, cmdCore, handler.commandWindows, 'cmd', { gitCeiling: run.base });
  assert.equal(warned.status, 0, String(warned.error || warned.stderr));
  assert.match(JSON.parse(warned.stdout).systemMessage, /120000 tokens/);
});

test('the Command Prompt form refuses a Node path it cannot quote safely, on every OS', () => {
  assert.match(build.hookCommand('C:\\nodejs\\node.exe', true, 'win32').commandWindows, /^""C:\\nodejs\\node\.exe" "%PLUGIN_ROOT%/);
  const failed = [];
  for (const ch of ['%', '!', '"']) {
    try {
      build.hookCommand('C:\\no' + ch + 'de\\node.exe', true, 'win32');
      failed.push(ch + ': accepted');
    } catch (err) {
      if (!/cannot be represented safely/.test(err.message)) failed.push(ch + ': ' + err.message);
    }
  }
  assert.deepEqual(failed, []);
});

test('the builder rejects an unknown flag with its usage line', () => {
  const r = spawnSync(process.execPath, [BUILD_SCRIPT, '--bogus'], { cwd: REPO_TOP, encoding: 'utf8', timeout: 30000, windowsHide: true });
  assert.equal(r.status, 1);
  assert.match(r.stderr, /Usage: node scripts\/build-chatgpt\.mjs \[--windows-cmd\]/);
  assert.equal(r.stdout, '');
});

test('one package failing does not stop the other; the summary counts both and the build throws', () => {
  const broken = makeTempDir('chatgpt-broken-src');
  let err = null;
  try {
    // A source copy with the core package only: the search package cannot be read.
    fs.cpSync(path.join(REPO_TOP, 'src', 'core'), path.join(broken, 'core'), { recursive: true });
    try { build.buildMarketplace({ srcDir: broken }); } catch (e) { err = e; }
    assert.ok(err, 'the build throws');
    if (err.root) builtRoots.push(err.root);
    assert.match(err.message, /^packages succeeded 1, failed 1, skipped 0$/m);
    assert.match(err.message, /^search: /m);
    assert.ok(fs.existsSync(path.join(err.root, 'plugins', 'pocotoko', 'hooks', 'hooks.json')), 'the core package still built');
    assert.ok(!fs.existsSync(path.join(err.root, '.agents')), 'no catalog for a partial build');
  } finally {
    removeDir(broken);
  }
});
