import { test } from 'node:test';
import assert from 'node:assert/strict';
import { routeDiagnosis } from '../src/model-router.mjs';

const model = 'glm-5.3';
const evidence = { effectiveSeverity: 1, ignored: false, probeExit: 0, evidenceConflict: false, firstRecheckFailed: false };
const single = { mode: 'single', model, evidence };
const reply = (content = 'advice', finish_reason = 'stop', id = model) =>
  Response.json({ model: id, choices: [{ finish_reason, message: { content } }] });

async function run(make, request = single) {
  const calls = [];
  const output = await routeDiagnosis(request, {
    url: 'https://fixture.invalid/v1', token: 'fixture',
    fetchImpl: async (_, options) => {
      const body = JSON.parse(options.body);
      calls.push({ ...body, signal: options.signal });
      return make(body.model, calls.length);
    }
  });
  return { calls, results: output.results };
}

test('successful single response uses one request', async () => {
  const { calls, results } = await run(() => reply());
  assert.equal(calls.length, 1);
  assert.equal(calls[0].max_tokens, 4096);
  assert.equal(results[0].advice, 'advice');
});

for (const [label, first] of [
  ['blank', () => reply('  ')], ['truncated', () => reply('partial', 'length')],
  ['invalid-json', () => new Response('{')], ['503', () => new Response(null, { status: 503 })]
]) {
  test(label + ' recovers on the same model and deadline', async () => {
    const { calls, results } = await run((_, n) => n === 1 ? first() : reply());
    assert.deepEqual(calls.map(c => c.model), [model, model]);
    assert.equal(calls[0].signal, calls[1].signal);
    assert.deepEqual(results[0], { model, status: 'ok', advice: 'advice', attempts: 2 });
  });
}

for (const [reason, make, count] of [
  ['empty', () => reply(null), 2],
  ['truncated', () => reply('partial', 'length'), 2],
  ['invalid-json', () => new Response('{'), 2],
  ['model-mismatch', () => reply('wrong', 'stop', 'glm-5.4'), 1],
  ['unexpected-finish', () => reply('', 'content_filter'), 1],
  ['timeout', () => { throw new DOMException('timeout', 'TimeoutError'); }, 1]
]) {
  test(reason + ' never yields unverified advice', async () => {
    const { calls, results } = await run(make);
    assert.equal(calls.length, count);
    assert.equal(results[0].reason, reason);
    assert.equal(results[0].advice, undefined);
    assert.notEqual(results[0].status, 'ok');
  });
}

for (const status of [401, 403, 429, 503]) {
  test('no replay for ' + status + ' or Retry-After', async () => {
    const { calls, results } = await run(() => new Response(null, { status, headers: status === 503 ? { 'Retry-After': '60' } : {} }));
    assert.equal(calls.length, 1);
    assert.equal(results[0].providerStatus, status);
  });
}

test('collaboration does not replay peers or change their parameters', async () => {
  const peer = 'glm-5.4';
  let blank = true;
  const { calls, results } = await run(id => {
    if (id === model && blank) { blank = false; return reply(''); }
    return reply('advice', 'stop', id);
  }, { mode: 'collaborate', models: [model, peer], evidence });
  assert.deepEqual(calls.map(c => c.max_tokens), [4096, 2048, 4096]);
  assert.deepEqual(results.map(r => r.model), [model, peer]);
  assert.deepEqual(results[1], { model: peer, status: 'ok', advice: 'advice' });
});
