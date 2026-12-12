import { mkdir, copyFile, cp } from 'node:fs/promises';
for (const skill of ['upgrade-sentinel', 'baseline-audit', 'sentinel-inspection-v8']) {
  const target = new URL(`../skills/${skill}/assets/runtime/`, import.meta.url);
  await mkdir(target, { recursive: true });
  for (const name of ['package.json', 'package-lock.json']) {
    await copyFile(new URL('../' + name, import.meta.url), new URL(name, target));
  }
  await cp(new URL('../src/', import.meta.url), new URL('src/', target), { recursive: true });
}
console.log('Skill runtimes assembled. Zip each Skill folder independently.');
