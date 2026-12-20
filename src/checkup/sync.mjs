import fs from 'node:fs';
import {parseArgs} from 'node:util';
import {join} from 'node:path';
import {compareProjects} from './review.mjs';

const help='node src/checkup/sync.mjs --before <旧版.eprj3> --after <新版.eprj3> [--intent <约定.json>] [--out <新目录>] [--eda <专业版路径>]';
try{
  const str={type:'string'};
  const {values}=parseArgs({options:{before:str,after:str,intent:str,out:str,eda:str,help:{type:'boolean'}}});
  if(values.help)console.log(help);
  else{
    if(!values.before||!values.after||values.intent===''||values.out==='')throw Error(help);
    if(values.intent){
      const f=fs.lstatSync(values.intent);
      if(!f.isFile()||f.size>32768)throw Error('请提供小于 32 KB 的本地任务 JSON');
      values.intent=JSON.parse(fs.readFileSync(values.intent,'utf8').replace(/^\uFEFF/,''));
    }
    const {dir,review:r}=await compareProjects(values);
    const {unexpected,...decision}=r.result;
    console.log(JSON.stringify({report:join(dir,'review.html'),evidence:join(dir,'review.json'),
      revisions:r.revisions,intent:r.intent,decision,additional:unexpected.length,first:unexpected.slice(0,4),
      scope:'仅对照两版已读接线和指定动作。未同步，不代表可投产。',format:r.format,
      open:r.facts.open,schematicNotices:r.facts.notices},null,2));
    process.exitCode=({matched:0,conflict:2,review:3,ask:3})[decision.status];
  }
}catch(e){console.error(e.message);process.exitCode=1}
