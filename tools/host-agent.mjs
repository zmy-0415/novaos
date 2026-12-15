/* NovaOS host agent: actions invoked by tools/host-api.ps1.
 * Usage: node tools/host-agent.mjs <toolchains|idea-runs|db>  (JSON request on stdin)
 * Always writes a JSON object to stdout; business errors use { ok:false, error }.
 */
import fs from 'node:fs';
import { scanToolchains } from './lib/host-toolchains.mjs';
import { readIdeaProject } from './lib/host-idea.mjs';

const action = process.argv[2] || '';
let req = {};
try {
  const raw = fs.readFileSync(0, 'utf8').trim();
  req = raw ? JSON.parse(raw) : {};
} catch (e) {
  process.stdout.write(JSON.stringify({ ok: false, error: `请求体不是合法 JSON: ${e.message}` }));
  process.exit(0);
}

async function main() {
  if (action === 'toolchains') return { ok: true, ...scanToolchains() };
  if (action === 'idea-runs') return { ok: true, ...readIdeaProject(req.path) };
  if (action === 'db') {
    const m = await import('./lib/host-db.mjs');
    return await m.runDb(req);
  }
  throw new Error(`未知 host-agent 动作: ${action}`);
}

main().then(result => {
  process.stdout.write(JSON.stringify(result));
}).catch(err => {
  process.stdout.write(JSON.stringify({ ok: false, error: String(err?.message || err) }));
});
