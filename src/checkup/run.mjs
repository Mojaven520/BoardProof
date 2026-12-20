import {parseArgs} from 'node:util';
import {join} from 'node:path';
import {inspect} from './inspect.mjs';
import {writeReport} from './report.mjs';

const help='node src/checkup/run.mjs --from <文件夹工程.eprj3> [--out <新目录>] [--eda <专业版路径>] [--fix <灯位号>]';
try{
  const str={type:'string'};
  const {values}=parseArgs({options:{from:str,out:str,eda:str,fix:str,help:{type:'boolean'}}});
  if(values.help)console.log(help);
  else{
    if(!values.from||values.fix===''||values.out==='')throw Error(help);
    const {dir,report}=await inspect(values);
    writeReport(dir);
    const a=report.stages[0].analysis;
    const keys=a.keys?.combos?{basis:a.keys.basis,closest:a.keys.combos[a.keys.closest],dcOpen:a.keys.dcOpen,
      tolerance:a.keys.uncertainty.tolerance,assessed:a.keys.uncertainty.assessed,overlap:a.keys.uncertainty.overlap}:a.keys;
    const m=a.match;
    const connections={matched:m.matched,total:m.total,open:m.open.length,renamed:m.renamed.length,unresolved:m.unresolved.length,
      changes:m.changes.length,first:m.changes[0]||m.unresolved[0]||m.renamed[0]||m.open[0],otherIssues:m.errors.length};
    console.log(JSON.stringify({connections,report:join(dir,'report.html'),evidence:join(dir,'report.json'),
      state:a.state,scope:a.scope,risks:a.risks,overlap:a.overlap,keys,blocked:a.blocked,fix:a.fix,repair:report.repair,refused:report.refused},null,2));
    if(report.refused)process.exitCode=2;
  }
}catch(e){console.error(e.message);process.exitCode=1}
