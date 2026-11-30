'use strict';
// The stdio entry for local ChatGPT threads. The trusted process working
// directory selects the project; tools never accept a project path.
const server = require('./server/server.cjs');
const path = require('node:path');
const binder = require('./server/binder.cjs');
const fsx = require('./server/fsx.cjs');
function main(seams) {
  return server.main(seams, '.pocotoko');
}
if (process.argv[1] && fsx.samePath(binder.realLoose(path.resolve(process.argv[1])), __filename)) main();
module.exports = { main };
