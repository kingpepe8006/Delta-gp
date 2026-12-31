import { createServer } from '/home/claude/delta-gp/node_modules/vite/dist/node/index.js';
import { createRequire } from 'node:module';
import fs from 'node:fs';
const { chromium } = createRequire(import.meta.url)('playwright');
const S = new URL('.', import.meta.url).pathname;
const every = Number(process.argv[2] || 1), dir = S + (process.argv[3] || 'frames'), only = process.argv[4];
fs.mkdirSync(dir, { recursive: true });
const frames = fs.readFileSync(S + 'frames.jsonl', 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const server = await createServer({ root: S + 'game', server: { port: 5300 }, logLevel: 'error', configFile: false });
await server.listen();
const b = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
for (const [map, time] of [['macau', 'dusk'], ['spa_francorchamps', 'day']]) {
  const todo = frames.map((f, i) => [f, i]).filter(([f, i]) => f.map === map && i % every === 0 && !fs.existsSync(`${dir}/${String(i).padStart(5, '0')}.jpg`) && (!only || only.split(',').includes(String(i))));
  if (!todo.length) continue;
  const p = await b.newPage({ viewport: { width: 1280, height: 720 } });
  p.on('pageerror', (e) => console.log('ERR', e.message));
  await p.goto(`http://localhost:5300/film.html?map=${map}&time=${time}`);
  await p.waitForFunction('window.ready', null, { timeout: 120000 });
  const t0 = Date.now();
  for (const [k, [f, i]] of todo.entries()) {
    const url = await p.evaluate((f) => window.draw(f), f);
    fs.writeFileSync(`${dir}/${String(i).padStart(5, '0')}.jpg`, Buffer.from(url.split(',')[1], 'base64'));
    if (k % 100 === 99) console.log(map, k + 1, todo.length, ((Date.now() - t0) / (k + 1)).toFixed(0), 'ms');
  }
  await p.close();
}
await b.close(); await server.close();
