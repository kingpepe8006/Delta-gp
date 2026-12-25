// Removes declarations in src/vendor_studio that nothing in the game can reach.
// Run after tools/extract_studios.py: node tools/prune_vendor.mjs
// Source text of everything that is kept stays byte-for-byte the same.
import { readFileSync, writeFileSync } from 'node:fs';
import { parseAst } from 'rolldown/parseAst';

const USERS = { A: ['src/cars/carBuilder.js'], B: ['src/scene/landmarks.js'], C: ['src/scene/landmarks.js'], E: ['src/scene/landmarks.js'] };

const idents = (node, out = new Set()) => {
  if (Array.isArray(node)) for (const n of node) idents(n, out);
  else if (node && typeof node === 'object') {
    if (node.type === 'Identifier') out.add(node.name);
    for (const v of Object.values(node)) if (v && typeof v === 'object') idents(v, out);
  }
  return out;
};

for (const [ns, users] of Object.entries(USERS)) {
  const file = `src/vendor_studio/group${ns}.js`;
  const src = readFileSync(file, 'utf8');
  const used = new Set(users.flatMap((u) => [...readFileSync(u, 'utf8').matchAll(new RegExp(`\\b${ns}\\.(\\w+)`, 'g'))].map((m) => m[1])));
  const items = [], roots = new Set(used);
  let exportNode = null;
  for (const node of parseAst(src).body) {
    if (node.type === 'ImportDeclaration') continue;
    if (node.type === 'ExportNamedDeclaration' && !node.declaration) { exportNode = node; continue; }
    const d = node.declaration ?? node;
    const names = d.type === 'VariableDeclaration' ? d.declarations.flatMap((v) => [...idents(v.id)]) : d.id ? [d.id.name] : [];
    const item = { node, names, refs: idents(d) };
    items.push(item);
    if (!names.length) item.refs.forEach((r) => roots.add(r)); // side effect: always kept
  }
  const live = new Set(items.filter((i) => !i.names.length));
  for (let grew = true; grew;) {
    grew = false;
    for (const i of items) {
      if (live.has(i) || !i.names.some((n) => roots.has(n))) continue;
      live.add(i); i.refs.forEach((r) => roots.add(r)); grew = true;
    }
  }
  // Each item owns the text since the previous one, so its comments leave with it.
  let out = '', prev = 0;
  for (const node of parseAst(src).body) {
    const item = items.find((i) => i.node.start === node.start);
    let text = src.slice(prev, node.end);
    prev = node.end;
    if (item && !live.has(item)) continue;
    if (exportNode && node.start === exportNode.start) {
      const keep = exportNode.specifiers.map((s) => s.local.name).filter((n) => used.has(n));
      text = src.slice(text.length ? node.end - text.length : node.start, node.start) + (keep.length ? `export { ${keep.join(', ')} };` : '');
    }
    out += text;
  }
  out += src.slice(prev);
  writeFileSync(file, out.replace(/\n{3,}/g, '\n\n'));
  console.log(file, src.split('\n').length, '->', out.replace(/\n{3,}/g, '\n\n').split('\n').length, `dropped ${items.length - live.size}`);
}
