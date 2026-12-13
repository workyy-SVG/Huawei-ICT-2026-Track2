import { z } from 'zod';
import { routeDiagnosis } from './model-router.mjs';

const opinion = z.object({
  verdict: z.enum(['rule-disabled', 'rule-missing', 'rule-severity-changed', 'file-ignored', 'none', 'uncertain']),
  suggestion: z.string().trim().min(1).max(1500)
}).strict();

export async function compareModels(selection, evidence, observed, options = {}) {
  const result = await routeDiagnosis({ ...selection, evidence }, { ...options, structured: true });
  const judgments = result.results.map(({ advice, ...meta }) => {
    if (meta.status !== 'ok') return meta;
    try {
      const parsed = opinion.parse(JSON.parse(advice.trim().replace(/^```(?:json)?\s*|\s*```$/gi, '')));
      return { ...meta, ...parsed, matchesEvidence: parsed.verdict === 'uncertain' ? null : parsed.verdict === observed };
    } catch {
      return { ...meta, status: 'invalid-opinion' };
    }
  });
  const groups = {};
  for (const { model, verdict } of judgments) {
    if (verdict && verdict !== 'uncertain') (groups[verdict] ??= []).push(model);
  }
  const count = Object.values(groups).flat().length;
  const agreement = Object.keys(groups).length > 1 ? 'disagreement' :
    count < 2 ? 'insufficient' : count < judgments.length ? 'partial' : 'agreement';
  return { observed, judgments, groups, agreement, advisoryOnly: true };
}
