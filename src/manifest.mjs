import {createHash} from 'node:crypto';

function validateSource(ref) {
  const part = /^[\w-][\w.-]{0,99}$/;
  if (!ref || Object.keys(ref).length !== 4 ||
      !['github','gitee','gitlab'].includes(ref.platform) ||
      ![ref.owner,ref.repo].every(value => typeof value === 'string' && part.test(value)) ||
      typeof ref.revision !== 'string' || !/^[0-9a-f]{40}$/.test(ref.revision)) {
    throw Error('Invalid public repository reference');
  }
  return ref;
}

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
  const ref = validateSource(input);
  const {owner,repo,revision} = ref;
  const path = owner + '/' + repo;
  const urls = {
    github: 'https://raw.githubusercontent.com/' + path + '/' + revision + '/package.json',
    gitee: 'https://gitee.com/api/v5/repos/' + path + '/contents/package.json?ref=' + revision,
    gitlab: 'https://gitlab.com/' + path + '/-/raw/' + revision + '/package.json'
  };
  let bytes = await fetchJson(urls[ref.platform], transport);
  if (ref.platform === 'gitee') {
    const file = JSON.parse(bytes.toString());
    if (file.encoding !== 'base64' || file.path !== 'package.json' || typeof file.content !== 'string') {
      throw Error('Unexpected Gitee response');
    }
    bytes = Buffer.from(file.content, 'base64');
  }
  const manifest = JSON.parse(bytes.toString());
  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) throw Error('Invalid manifest');
  const versions = [];
  for (const key of ['dependencies','devDependencies','peerDependencies']) {
    const group = manifest[key];
    if (group === undefined) continue;
    if (!group || typeof group !== 'object' || Array.isArray(group) ||
        Object.values(group).some(value => typeof value !== 'string')) throw Error('Invalid dependencies');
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
  if (typeof name !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9._-]{0,99}$/.test(name) || !['npm','pypi'].includes(registry)) {
    throw Error('Invalid public package');
  }
  const url = registry === 'npm' ? 'https://registry.npmjs.org/'+name+'/latest'
    : 'https://pypi.org/pypi/'+name+'/json';
  const data = JSON.parse((await fetchJson(url, transport)).toString());
  const version = registry === 'npm' ? data.version : data.info?.version;
  if (typeof version !== 'string' || !/^[\w.+-]{1,100}$/.test(version)) throw Error('Invalid version');
  return {registry,name,version};
}
