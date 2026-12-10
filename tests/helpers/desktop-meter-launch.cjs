'use strict';
// Test-only launcher for the desktop meter. Usage:
//   node desktop-meter-launch.cjs <absolute path of a desktop-meter.cjs>
// It reads test seams from DESKTOP_METER_TEST_SEAMS (JSON: { gitCeiling }), removes that
// variable, and calls the meter's main(seams). The shipped meter never reads seams from
// the environment or from hook stdin; only this helper turns them into function arguments.
const path = require('node:path');

const file = path.resolve(process.argv[2]);
const raw = process.env.DESKTOP_METER_TEST_SEAMS || '{}';
delete process.env.DESKTOP_METER_TEST_SEAMS;
// The meter under test is loaded from a computed path (a built package copy); this is a
// test helper, not shipped code.
require(file).main(JSON.parse(raw));
