'use strict';
const path = require('node:path');
const crypto = require('node:crypto');
const meter = require('./meter.cjs');

const EVENTS = new Set(['PostModelRequest', 'PostCompact', 'UserPromptSubmit']);

// Each hook runs in a separate process. A sample contains only the input
// count from a completed main-thread request. Compaction invalidates it. A
// separate receipt prevents a prompt from overwriting a newer sample.
// The host's hook docs list no `kind` field for PostModelRequest, so a request
// without one is measured; a request that names any kind other than sampling
// is skipped.
function handle(input, env, gitCeiling = null) {
  if (!input || !EVENTS.has(input.hook_event_name) || input.agent_id || input.agent_type) return null;
  const event = input.hook_event_name;
  if (event === 'PostModelRequest') {
    if (input.status !== 'completed') return null;
    if (input.kind !== undefined && input.kind !== 'sampling') return null;
  }
  const sid = meter.cleanSessionId(input.session_id);
  const root = env.PLUGIN_DATA;
  if (!sid || !meter.isAbsoluteFor(input.cwd) || !meter.isAbsoluteFor(root)) return null;
  if (meter.isWindowsNetworkOrDevicePath(root) || meter.isWindowsNetworkOrDevicePath(input.cwd)) return null;
  if (meter.nodeInsideProject({ execPath: process.execPath, cwd: input.cwd, home: meter.homeDir() })) return null;
  if (meter.folderProblem(root, root) || meter.isInside(root, meter.realLoose(input.cwd)) || meter.inGitWorkTree(root, gitCeiling)) return null;

  const state = meter.ensureDir(root, 'state');
  const dir = meter.ensureDir(state, 'sessions');
  const key = crypto.createHash('sha256').update(sid).digest('hex').slice(0, 32);
  const sampleName = 'sample-' + key + '.json';
  const receiptName = 'notice-' + key + '.json';
  const read = meter.readSmallJson(path.join(dir, sampleName));
  if (read.absent && event !== 'UserPromptSubmit') {
    meter.pruneSessions(root);
    meter.cleanTemps(root, ['state', 'sessions']);
  }
  const sample = read.value || {};
  const write = (name, value) => meter.atomicWrite({
    dir, expectedDir: dir, rootReal: root, name, data: JSON.stringify(value),
  });

  if (event === 'PostCompact') {
    // A new generation also rearms warnings if there is no prompt between
    // compaction and the next large model request.
    write(sampleName, { generation: crypto.randomUUID(), size: null });
    return null;
  }
  const generation = sample.generation || '';
  if (event === 'PostModelRequest') {
    const size = input.token_usage && input.token_usage.input_tokens;
    write(sampleName, { generation, size: Number.isSafeInteger(size) && size > 0 ? size : null });
    return null;
  }
  if (!Number.isSafeInteger(sample.size) || sample.size <= 0) return null;
  const prior = meter.readSmallJson(path.join(dir, receiptName)).value;
  const options = meter.validateOptions(meter.readSmallJson(path.join(root, 'meter-config.json')).value).options;
  const previous = prior && prior.generation === generation ? prior : {};
  const { fire, state: next } = meter.tierStep(previous, sample.size, options);
  const receipt = { generation, ...next };
  if (JSON.stringify(receipt) !== JSON.stringify(prior)) write(receiptName, receipt);
  if (!fire) return null;
  const measured = 'Last measured model input: ' + sample.size + ' tokens.';
  const message = fire === 'soft' ? measured + ' This chat is getting long.' : measured + ' A fresh chat is recommended.';
  const context = fire !== 'soft' && options.handoff_note ? 'Finish the current step and provide a short handoff note in chat.' : message;
  return { systemMessage: message, hookSpecificOutput: { hookEventName: event, additionalContext: context } };
}

/**
 * Entry. seams (test-only, from a launcher's function call, never from the
 * environment or stdin): { gitCeiling }.
 */
function main(seams = {}) {
  const gitCeiling = seams && typeof seams.gitCeiling === 'string' ? seams.gitCeiling : null;
  const timer = setTimeout(() => process.exit(0), meter.LIMITS.SELF_KILL_MS);
  timer.unref();
  meter.readStdin(process.stdin, meter.LIMITS.STDIN_MAX_BYTES, (text) => {
    try {
      const result = handle(meter.parseJson(text), process.env, gitCeiling);
      if (result) process.stdout.write(meter.asciiJson(result) + '\n');
    } catch (_) { /* An unavailable state directory must leave the prompt usable. */ }
    finally { clearTimeout(timer); }
  });
}

if (process.argv[1] && meter.samePath(meter.realLoose(process.argv[1]), __filename)) main();
module.exports = { handle, main };
