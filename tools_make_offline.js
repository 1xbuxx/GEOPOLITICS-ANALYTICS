// Builds runtime_data/offline/*.js from runtime_data/offline/*.json.
// Browsers block fetch/XHR of local files under file://, but <script src> still loads,
// so each saved copy is wrapped as a script that hands its data to file_mode.js.
// Run after refreshing the .json snapshots:  node tools_make_offline.js
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const dir = path.join(__dirname, 'runtime_data', 'offline');
for (const f of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) {
  const key = f.replace(/\.json$/, '');
  const json = JSON.stringify(JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')))
    .replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029').replace(/<\//g, '<\\/');
  fs.writeFileSync(path.join(dir, `${key}.js`), `window.OSINT_OFFLINE_PUT(${JSON.stringify(key)},${json});\n`);
  console.log(key, fs.statSync(path.join(dir, `${key}.js`)).size);
}
