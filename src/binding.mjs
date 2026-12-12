import { createHash } from 'node:crypto';

export function bindEvidence(record) {
  return createHash('sha256').update(JSON.stringify([
    record.task_id, record.run_id, record.contract_id, record.config_sha256,
    record.summary, record.results
  ])).digest('hex');
}
