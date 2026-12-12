import test from 'node:test';
import assert from 'node:assert/strict';
import { configureRuntime, runtimeUrl } from '../scripts/runtime-config.mjs';

test('map only the selected runtime and its key', () => {
  const env = { SENTINEL_RUNTIME_KEY: 'fixture' };
  configureRuntime(env);
  assert.equal(env.SENTINEL_GATEWAY_URL, runtimeUrl);
  assert.equal(env.SENTINEL_GATEWAY_TOKEN, 'fixture');
  assert.equal(new URL(runtimeUrl).pathname, '/runtimes/sentinel-v4-mcp/invocations');
  assert.equal(new URL(runtimeUrl).search, '?endpoint=Latest');
});
for (const [key,value] of Object.entries({
  SENTINEL_GATEWAY_URL: 'https://example.invalid/mcp',
  SENTINEL_RUNTIME_URL: runtimeUrl + '&other=1',
  SENTINEL_REVIEW_TOKEN: 'fixture',
  SENTINEL_GATEWAY_TOKEN: 'different',
  SENTINEL_TOOL_PREFIX: 'old-',
  SENTINEL_RUNTIME_KEY: '******'
})) test('reject conflict without mutation or disclosure: ' + key, () => {
  const env = { SENTINEL_RUNTIME_KEY: 'fixture', [key]: value };
  const before = { ...env };
  assert.throws(() => configureRuntime(env), e => !e.message.includes(value));
  assert.deepEqual(env, before);
});
test('reject missing key', () => assert.throws(() => configureRuntime({})));
