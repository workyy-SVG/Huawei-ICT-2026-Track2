import {runWorkflow} from '../src/workflow.mjs';
import {summarizeBundle} from '../src/operations.mjs';
import {scenarios} from '../src/executor.mjs';
const scenario=process.argv[2];
if(!scenarios.includes(scenario)) throw Error('Unknown scenario');
const report=await runWorkflow({scenario});
if(!report.bundle) throw Error('Stopped at '+report.stage);
console.log(JSON.stringify({...summarizeBundle(report.bundle),workflow:report.status}));
