import { readFile } from 'node:fs/promises';
import { audit, confidence, arbitrate, crossCheck } from './assessment.mjs';
import { runWorkflow } from './workflow.mjs';
const [mode,input,...models]=process.argv.slice(2);
try {
  const report=mode==='workflow' ? await runWorkflow({scenario:input}) : JSON.parse(await readFile(input,'utf8'));
  const bundle=report.bundle ?? report;
  if (mode==='cross-check') report.comparison=await crossCheck(bundle,models);
  const result=mode==='audit'?audit(bundle):mode==='confidence'?confidence(bundle):
    mode==='arbitrate'?arbitrate(bundle,report.comparison):['workflow','cross-check'].includes(mode)?report:null;
  if (!result) throw Error();
  console.log(JSON.stringify(result));
} catch { console.error('Assessment stopped: check input, evidence or authorized model configuration.'); process.exitCode=1; }
