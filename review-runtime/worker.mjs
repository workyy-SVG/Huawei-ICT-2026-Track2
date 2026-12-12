import {readFileSync} from 'node:fs';
import {z} from 'zod';
import {compareModels} from '../src/compare-models.mjs';
import {requestSchema} from '../src/model-router.mjs';

const url = 'https://sentinel-review-proxy-defaultgw-mjtdmylbga.cn-southwest-2.huaweicloud-agentarts.com/inference/v1/chat/completions';
try {
  const [req,token] = z.tuple([requestSchema,z.string().min(1)]).parse(JSON.parse(readFileSync(0,'utf8')));
  if(req.mode !== 'collaborate') throw Error();
  const {ignored,effectiveSeverity:s} = req.evidence;
  const observed = ignored ? 'file-ignored' : !s ? 'rule-missing' : s===1 ? 'rule-severity-changed' : 'none';
  const {judgments,agreement} = await compareModels({mode:req.mode,models:req.models},req.evidence,observed,{url,token});
  console.log(JSON.stringify({observed,agreement,advisoryOnly:true,
    judgments:judgments.map(({model,status,verdict})=>({model,status,verdict}))}));
} catch {
  process.exitCode = 1;
}
