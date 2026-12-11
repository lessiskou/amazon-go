import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Write dist/SHA256SUMS.txt in sha256sum convention (`<hash>  <filename>`,
// two-space separator) so `sha256sum -c SHA256SUMS.txt` works out of the box.
const distDir = join(dirname(fileURLToPath(import.meta.url)), '..', 'dist');

const entries = existsSync(distDir) ? readdirSync(distDir) : [];
const installer = entries.find((name) => name.endsWith('.exe') && name.includes('-Setup-'));
const portable = entries.find((name) => name.endsWith('.exe') && name.includes('-portable'));

const missing = [
  ['NSIS 安装包（*-Setup-*.exe）', installer],
  ['便携版（*-portable.exe）', portable],
].filter(([, name]) => name === undefined);
if (missing.length > 0) {
  for (const [label] of missing) console.error(`缺少构建产物：dist/ 中未找到 ${label}`);
  process.exit(1);
}

const lines = [installer, portable].map((name) => {
  const hash = createHash('sha256').update(readFileSync(join(distDir, name))).digest('hex');
  return `${hash}  ${name}`;
});
writeFileSync(join(distDir, 'SHA256SUMS.txt'), `${lines.join('\n')}\n`);
console.log(`已写入 dist/SHA256SUMS.txt：\n${lines.join('\n')}`);
