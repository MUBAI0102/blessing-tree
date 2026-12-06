/** 从参考站 HTML 提取 Great Vibes 字体（SIL OFL 1.1），存到 public/fonts/ */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';

const html = readFileSync('.qa/ref/index.html', 'utf8');
const m = html.match(/@font-face\{font-family:"Great Vibes"[\s\S]*?base64,([A-Za-z0-9+/=]+)\)/);
if (!m) {
  console.error('font not found');
  process.exit(1);
}
const buf = Buffer.from(m[1], 'base64');
mkdirSync('public/fonts', { recursive: true });
writeFileSync('public/fonts/GreatVibes.woff2', buf);
console.log('font bytes', buf.length);

try {
  const res = await fetch('https://xmtree.gift4ui.com/vendor/fonts/OFL.txt');
  console.log('OFL', res.status);
  if (res.ok) writeFileSync('public/fonts/OFL.txt', await res.text());
} catch (err) {
  console.log('OFL err', err.message);
}
