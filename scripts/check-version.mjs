import { readFileSync } from 'node:fs';

// Release tag guard: GITHUB_REF_NAME on a `v*` tag push must match the
// package.json version, otherwise the draft release would carry binaries
// stamped with the wrong version.
const tag = process.env.GITHUB_REF_NAME ?? '';
const expected = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  .version;
const actual = tag.replace(/^v/i, '');

if (!tag) {
  console.error('check:version 需要环境变量 GITHUB_REF_NAME（仅应在发布工作流中运行）');
  process.exit(1);
}
if (actual !== expected) {
  console.error(`版本不一致：tag ${tag} 解析为 ${actual}，与 package.json 的 ${expected} 不匹配`);
  process.exit(1);
}
console.log(`版本一致：${tag} → ${expected}`);
