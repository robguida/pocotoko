'use strict';
// Test-only launcher for the desktop meter's own entry line. Usage:
//   node desktop-meter-entry-launch.cjs <absolute path of a desktop-meter.cjs>
// It reads { gitCeiling } from DESKTOP_METER_TEST_SEAMS and removes that variable, makes the
// shared meter.cjs beside the meter stop its Git work-tree search at that folder (the tests
// run inside this repo's own work tree), sets process.argv[1] to the meter path, and only
// require()s the meter. So the meter runs only if its shipped "am I the entry script" line
// fires. The shipped meter never reads seams from the environment or from hook stdin.
const path = require('node:path');

const file = path.resolve(process.argv[2]);
const raw = process.env.DESKTOP_METER_TEST_SEAMS || '{}';
delete process.env.DESKTOP_METER_TEST_SEAMS;
const { gitCeiling } = JSON.parse(raw);
// The meter under test is loaded from a computed path (a built package copy); this is a
// test helper, not shipped code.
const meter = require(path.join(path.dirname(file), 'meter.cjs'));
const inGitWorkTree = meter.inGitWorkTree;
meter.inGitWorkTree = (p) => inGitWorkTree(p, gitCeiling);
process.argv.splice(1, 2, file);
require(file);
