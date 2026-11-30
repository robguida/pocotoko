'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('../helpers/server-harness.cjs');
const { REPO_TOP } = require('../helpers/tmpdir-sandbox.cjs');
const { NOTICE } = require('../../src/search/server/envelope.cjs');
const { spawnSync } = require('node:child_process');

let root, core, search, launch;
const json = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
test.before(async () => {
  const { buildMarketplace } = await import('../../scripts/build-chatgpt.mjs');
  root = buildMarketplace().root;
  const catalog = json(path.join(root, '.agents', 'plugins', 'marketplace.json'));
  [core, search] = catalog.plugins.map((p) => path.resolve(root, p.source.path));
  const mcp = json(path.join(search, 'mcp.json'));
  launch = Object.values(mcp.mcpServers)[0];
});
test.after(() => {
  H.cleanup();
  if (root && path.dirname(root) === path.join(REPO_TOP, 'sandbox') && path.basename(root).startsWith('chatgpt-marketplace-')) {
    fs.rmSync(root, { recursive: true, force: true });
  }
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

function startSearch(run, direct = true, cwd = run.proj) {
  // As in the existing server harness, the enabled-index test stops the Git
  // ancestor check at the fixture boundary. Real installations retain it.
  return H.start({
    direct, serverFile: launch.args[0].replace('${PLUGIN_ROOT}', search), execPath: launch.command,
    env: H.childEnv(run, { CLAUDE_PROJECT_DIR: run.proj, CODEX_HOME: run.cfg }),
    cwd, seams: { gitCeiling: run.base, globalExcludes: null },
  });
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
  const data = path.join(run.home, '.pocotoko', 'search');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'search-config.json'), JSON.stringify({ projects: [run.proj], never_terms: {} }));
  const client = startSearch(run);
  try {
    await client.initialize();
    const status = await H.status(client);
    assert.equal(status.state, 'off');
    assert.ok(!fs.existsSync(path.join(data, 'indexes')));
  } finally { await client.close(); }
});

test('the packaged search adapter ranks, retrieves and refreshes only the opted-in project', async () => {
  const run = H.makeBase('desktop-search', {
    'notes/orchard.md': '# Grafting\n\nThe orchard uses a scion graft for quince.',
    'notes/skip.md': 'search: do not index\n\nPrivate orchard orchard orchard',
  });
  const data = path.join(run.home, '.pocotoko', 'search');
  fs.mkdirSync(data, { recursive: true });
  fs.writeFileSync(path.join(data, 'search-config.json'), JSON.stringify({ projects: [run.proj] }));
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

test('desktop meter measures one request, rearms after compaction and isolates chat sessions', () => {
  const run = H.makeBase('desktop-meter');
  const { handle } = require(path.join(core, 'hooks', 'desktop-meter.cjs'));
  const env = { PLUGIN_DATA: run.cfg };
  const event = (hook_event_name, fields = {}) => handle({ cwd: run.proj, session_id: 'first', hook_event_name, ...fields }, env, run.base);
  const sample = (size, extra) => event('PostModelRequest', {
    kind: 'sampling', status: 'completed', token_usage: { input_tokens: size, cached_input_tokens: size, total_tokens: size * 4 }, ...extra,
  });
  const prompt = () => event('UserPromptSubmit');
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

test('packaged prompt hook exits cleanly with no output when state would be inside a Git checkout', () => {
  const run = H.makeBase('desktop-hook-entry');
  const hooks = json(path.join(core, 'hooks', 'hooks.json')).hooks;
  for (const e of ['PostModelRequest', 'PostCompact', 'UserPromptSubmit']) assert.equal(hooks[e][0].hooks[0].type, 'command');
  const handler = hooks.UserPromptSubmit[0].hooks[0];
  const windows = process.platform === 'win32';
  const shell = windows ? path.join(process.env.SystemRoot, 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe') : '/bin/sh';
  const args = windows ? ['-NoProfile', '-NonInteractive', '-Command', handler.commandWindows] : ['-c', handler.command];
  const result = spawnSync(shell, args, {
    cwd: run.proj, env: H.childEnv(run, { PLUGIN_ROOT: core, PLUGIN_DATA: run.cfg }), encoding: 'utf8',
    input: JSON.stringify({ hook_event_name: 'UserPromptSubmit', session_id: 'first', cwd: run.proj }),
    timeout: 5000, windowsHide: true,
  });
  assert.equal(result.status, 0);
  assert.equal(result.stdout, '');
  assert.deepEqual(fs.readdirSync(run.cfg), []);
});
