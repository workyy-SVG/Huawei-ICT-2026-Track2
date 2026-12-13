const {createWorker,PSM}=require('tesseract.js');
const {langPath}=require('@tesseract.js-data/eng');
const fs=require('node:fs'), path=require('node:path');
async function main(){
  const folder=process.argv[2];
  const report=JSON.parse(fs.readFileSync(path.join(folder,'report.json'),'utf8'));
  if(!report.text_box) throw Error('No text detected');
  if(!path.isAbsolute(langPath)||!fs.existsSync(path.join(langPath,'eng.traineddata.gz'))) throw Error('Local English data missing');
  const worker=await createWorker('eng',1,{langPath,cacheMethod:'none'});
  try{
    await worker.setParameters({tessedit_pageseg_mode:PSM.SINGLE_LINE});
    const {data}=await worker.recognize(path.join(folder,'line.png'));
    console.log(JSON.stringify({untrustedText:data.text.trim(),confidence:data.confidence,review:report.review||!data.text.trim()||!(data.confidence>=85)}));
  }finally{await worker.terminate()}
}
main().catch(()=>{console.error('OCR unavailable. Manual review required.');process.exitCode=1});
