import {createHash} from 'node:crypto';
import {z} from 'zod';

const part = z.string().regex(/^[\w-][\w.-]{0,99}$/);
const source = z.object({
  platform: z.enum(['github','gitee','gitlab']),
  owner: part, repo: part, revision: z.string().regex(/^[0-9a-f]{40}$/)
}).strict();

async function fetchJson(url, transport) {
  const response = await transport(url, {redirect:'error', signal:AbortSignal.timeout(12000)});
  if (!response.ok) throw Error('Manifest source HTTP ' + response.status);
  const chunks = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.length;
    if (size > 1024 * 1024) throw Error('Metadata too large');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

export async function inspectManifest(input, transport = fetch) {
  const ref = source.parse(input);
  const {owner,repo,revision} = ref;
  const path = owner + '/' + repo;
  const urls = {
    github: 'https://raw.githubusercontent.com/' + path + '/' + revision + '/package.json',
    gitee: 'https://gitee.com/api/v5/repos/' + path + '/contents/package.json?ref=' + revision,
    gitlab: 'https://gitlab.com/' + path + '/-/raw/' + revision + '/package.json'
  };
  let bytes = await fetchJson(urls[ref.platform], transport);
  if (ref.platform === 'gitee') {
    const file = z.object({encoding:z.literal('base64'), path:z.literal('package.json'),
      content:z.string()}).parse(JSON.parse(bytes.toString()));
    bytes = Buffer.from(file.content, 'base64');
  }
  const declarations = z.record(z.string(),z.string());
  const manifest = z.object({
    dependencies: declarations.optional(), devDependencies: declarations.optional(),
    peerDependencies: declarations.optional()
  }).parse(JSON.parse(bytes.toString()));
  const versions = [];
  for (const group of Object.values(manifest)) {
    if (group.eslint) versions.push(group.eslint);
    for (const value of Object.values(group)) {
      if (value.startsWith('npm:eslint@')) versions.push(value.slice('npm:eslint@'.length));
    }
  }
  const ranges = versions.map(value => /^[0-9.xX~^<>=|* -]{1,80}$/.test(value) ? value : 'nonstandard');
  return {source:ref, sha256:createHash('sha256').update(bytes).digest('hex'),
    eslintRanges:ranges, requiresMigrationReview:ranges.some(x => /(^|[^0-9])8\./.test(x)),
    scope:'manifest-only'};
}

export async function lookupVersion({registry, name}, transport = fetch) {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(name) || !['npm','pypi'].includes(registry)) {
    throw Error('Invalid public package');
  }
  const url = registry === 'npm' ? 'https://registry.npmjs.org/'+name+'/latest'
    : 'https://pypi.org/pypi/'+name+'/json';
  const data = JSON.parse((await fetchJson(url, transport)).toString());
  const version = registry === 'npm' ? data.version : data.info?.version;
  return {registry,name,version:z.string().regex(/^[\w.+-]{1,100}$/).parse(version)};
}
