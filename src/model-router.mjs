import { createHash } from 'node:crypto';
import { z } from 'zod';

export const verifiedModels = [
  'deepseek-v4.1-flash-1017', 'glm-5.3', 'glm-5.4', 'glm-5.2',
  'openpangu-2.1-pro', 'openpangu-2.0-pro', 'openpangu-2.0-flash'
];

// Deployment operators map aliases to approved proxy deployment IDs.
const aliases = ['qwen','kimi','doubao','ernie','glm-arkts','zhipu'];
const routes = new Map();
for (const alias of aliases) {
  const deployment = process.env['SENTINEL_MODEL_' + alias.toUpperCase().replaceAll('-', '_')];
  if (deployment && /^[A-Za-z0-9._:-]{1,128}$/.test(deployment) &&
      !verifiedModels.includes(deployment) && ![...routes.values()].includes(deployment)) {
    routes.set(alias, deployment);
  }
}
export const availableModels = [...verifiedModels, ...routes.keys()];
const model = z.enum(availableModels);
const evidence = z.object({
  effectiveSeverity: z.union([z.literal(0), z.literal(1), z.literal(2), z.null()]),
  ignored: z.boolean(),
  probeExit: z.number().int().min(0).max(255),
  evidenceConflict: z.boolean(),
  firstRecheckFailed: z.boolean()
}).strict();
export const requestSchema = z.discriminatedUnion('mode', [
  z.object({ mode: z.literal('single'), model, evidence }).strict(),
  z.object({ mode: z.literal('collaborate'), models: z.array(model).min(2).max(3), evidence }).strict(),
  z.object({ mode: z.literal('auto'), evidence }).strict()
]);

export async function routeDiagnosis(input, {
  url = process.env.SENTINEL_REVIEW_URL,
  token = process.env.SENTINEL_REVIEW_TOKEN,
  structured = false, fetchImpl = fetch
} = {}) {
  const request = requestSchema.parse(input);
  if (!url || !token) throw new Error('Model proxy unavailable');
  const endpoint = new URL(url);
  if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password) throw new Error('Invalid model proxy');
  let models;
  if (request.mode === 'single') models = [request.model];
  if (request.mode === 'collaborate') {
    models = [...new Set(request.models)];
    if (models.length !== request.models.length) throw new Error('Select distinct models');
  }
  if (request.mode === 'auto') {
    models = ['deepseek-v4.1-flash-1017'];
    if (request.evidence.evidenceConflict || request.evidence.firstRecheckFailed) models.push('glm-5.4');
  }

  const results = await Promise.all(models.map(async id => {
    const deployment = routes.get(id) ?? id;
    const glm = id === 'glm-5.3';
    // Keep a single deadline per model. A retry never replays successful peers.
    const signal = AbortSignal.timeout(45000);
    for (let attempts = 1; ; attempts++) {
      const retry = glm && attempts === 1;
      const meta = glm ? { attempts } : {};
      const fail = (status, reason) => ({ model: id, status, ...(glm ? { attempts, reason } : {}) });
      if (signal.aborted) return fail('unavailable', 'timeout');
      try {
        const response = await fetchImpl(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal,
          headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            model: deployment, stream: false, max_tokens: glm ? 4096 : 2048,
            messages: [
              { role: 'system', content: structured ? '分析 ESLint no-debugger，期望等级 2。仅输出 JSON 对象，字段 verdict 按顺序判断：evidenceConflict 为 true 时输出 uncertain；ignored 为 true 时输出 file-ignored；否则 effectiveSeverity 为 0 输出 rule-disabled，为 null 输出 rule-missing，为 1 输出 rule-severity-changed，为 2 输出 none。字段 suggestion 用中文简述修复和复验建议。不得声称已执行。' : '依据给出的 ESLint no-debugger 证据给出简短诊断和复验建议。期望等级是 2。不得声称已执行复验。' },
              { role: 'user', content: JSON.stringify(request.evidence) }
            ]
          })
        });
        if (!response.ok) {
          if (retry && [502, 503, 504].includes(response.status) && !response.headers?.has?.('retry-after')) {
            await response.body?.cancel();
            continue;
          }
          return { model: id, status: 'unavailable', providerStatus: response.status, ...meta };
        }
        const result = await response.json();
        if (result?.model !== deployment) return fail('invalid-response', 'model-mismatch');
        const choice = result.choices?.[0];
        const advice = choice?.message?.content;
        const finish = choice?.finish_reason;
        if (glm && finish && !['stop', 'length'].includes(finish)) {
          return fail('invalid-response', 'unexpected-finish');
        }
        if (glm && finish === 'length') {
          if (retry) continue;
          return fail('invalid-response', 'truncated');
        }
        if (advice == null || (typeof advice === 'string' && !advice.trim())) {
          if (retry) continue;
          return fail('invalid-response', 'empty');
        }
        if (typeof advice !== 'string') return fail('invalid-response', 'invalid-content');
        return { model: id, status: 'ok', advice, ...meta, ...(structured ? {httpStatus:response.status,responseHash:createHash("sha256").update(JSON.stringify(result)).digest("hex").slice(0,20)} : {}) };
      } catch (error) {
        if (!glm) return { model: id, status: 'unavailable' };
        if (signal.aborted || error?.name === 'TimeoutError') return fail('unavailable', 'timeout');
        if (error instanceof SyntaxError) {
          if (retry) continue;
          return fail('invalid-response', 'invalid-json');
        }
        return fail('unavailable', 'request-failed');
      }
    }
  }));
  return { mode: request.mode, advisoryOnly: true, results };
}
