/** 把 vendored three addons 里的裸 import 'three' 改成相对路径（因为站点 CSP 禁止 inline importmap） */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

const ROOT = join(process.cwd(), 'public', 'vendor', 'three');
const TARGET = join(ROOT, 'build', 'three.module.min.js');

function walk(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...walk(p));
    else if (p.endsWith('.js')) out.push(p);
  }
  return out;
}

let changed = 0;
for (const file of walk(ROOT)) {
  if (file === TARGET) continue;
  let text = readFileSync(file, 'utf8');
  const rel = relative(dirname(file), TARGET).split(sep).join('/');
  const spec = rel.startsWith('.') ? rel : `./${rel}`;
  const before = text;
  text = text.replace(/from\s+(['"])three\1/g, `from '${spec}'`);
  text = text.replace(/import\s+(['"])three\1/g, `import '${spec}'`);
  if (text !== before) {
    writeFileSync(file, text);
    changed++;
    console.log('patched', relative(process.cwd(), file), '->', spec);
  }
}
console.log('done, files changed:', changed);
