import { mkdir, copyFile, cp } from 'node:fs/promises';
const target = new URL('../skills/upgrade-sentinel/assets/runtime/', import.meta.url);
await mkdir(target, { recursive: true });
for (const name of ['package.json', 'package-lock.json']) await copyFile(new URL('../' + name, import.meta.url), new URL(name, target));
await cp(new URL('../src/', import.meta.url), new URL('src/', target), { recursive: true });
console.log('Skill runtime assembled. Zip only the upgrade-sentinel folder, excluding node_modules.');
