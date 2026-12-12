import {rankGuides, readScreenshot} from './auxiliary.mjs';
import {inspectManifest, lookupVersion} from './manifest.mjs';
import { readFile } from 'node:fs/promises';
import { audit, confidence, arbitrate, crossCheck } from './assessment.mjs';
import { runWorkflow } from './workflow.mjs';
const [mode,input,...models]=process.argv.slice(2);
try {
  if (mode === 'rank-guides') {
    console.log(JSON.stringify(await rankGuides(input)));
  } else if (mode === 'read-redacted-png') {
    console.log(JSON.stringify(await readScreenshot(await readFile(input))));
  } else if (mode === 'manifest' || mode === 'version') {
    const result = mode === 'manifest'
      ? await inspectManifest(JSON.parse(input))
      : await lookupVersion(JSON.parse(input));
    console.log(JSON.stringify(result));
  } else {
    const selection = models.length === 0 ? undefined : models[0] === 'auto' ? {mode:'auto'}
      : models.length === 1 ? {mode:'single',model:models[0]} : {mode:'collaborate',models};
    const report=mode==='workflow' ? await runWorkflow({scenario:input,selection}) : JSON.parse(await readFile(input,'utf8'));
    const bundle=report.bundle ?? report;
    if (mode==='cross-check') report.comparison=await crossCheck(bundle,models);
    const result=mode==='audit'?audit(bundle):mode==='confidence'?confidence(bundle):
      mode==='arbitrate'?arbitrate(bundle,report.comparison):['workflow','cross-check'].includes(mode)?report:null;
    if (!result) throw Error();
    console.log(JSON.stringify(result));
  }
} catch { console.error('Assessment stopped: check input, evidence or authorized model configuration.'); process.exitCode=1; }
