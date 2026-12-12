import { z } from 'zod';

export const verifiedModels = [
  'deepseek-v4.1-flash-1017', 'glm-5.3', 'glm-5.4', 'glm-5.2',
  'openpangu-2.1-pro', 'openpangu-2.0-pro', 'openpangu-2.0-flash'
];

const model = z.enum(verifiedModels);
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
  fetchImpl = fetch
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
    try {
      const response = await fetchImpl(endpoint, {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(45000),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: id, stream: false, max_tokens: 2048,
          messages: [
            { role: 'system', content: '依据给出的 ESLint no-debugger 证据给出简短诊断和复验建议。期望等级是 2。不得声称已执行复验。' },
            { role: 'user', content: JSON.stringify(request.evidence) }
          ]
        })
      });
      if (!response.ok) return { model: id, status: 'unavailable', providerStatus: response.status };
      const result = await response.json();
      const advice = result.choices?.[0]?.message?.content;
      if (result.model !== id || typeof advice !== 'string' || !advice.trim()) return { model: id, status: 'invalid-response' };
      return { model: id, status: 'ok', advice };
    } catch {
      return { model: id, status: 'unavailable' };
    }
  }));
  return { mode: request.mode, advisoryOnly: true, results };
}
