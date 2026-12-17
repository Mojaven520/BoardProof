import { parseArgs } from 'node:util';
import { dirname, join, resolve, basename } from 'node:path';
import fs from 'node:fs';
import { bridge, newBoard } from './eda.mjs';
import { auditBoard, auditPins, compare, requirements } from './audit.mjs';
import { prepare } from './prepare.mjs';
import { review } from './review.mjs';

const help = `BoardProof · 5 V 指示灯板
node src/cli.mjs demo   [--r2 1000|5100]
node src/cli.mjs draw
node src/cli.mjs extend --from <A.eprj3> [--r2 1000|5100]
node src/cli.mjs audit  --from <工程.eprj3> --branches 1|2 [--r2 1000|5100]

通用选项  --eda <专业版可执行文件>  --out <新目录>
使用嘉立创 EDA 专业版的本地工程，输出目录不可已存在。`;

function parse() {
  const {positionals,values:v}=parseArgs({allowPositionals:true,options:{
    from:{type:'string'}, out:{type:'string'}, eda:{type:'string'}, r2:{type:'string'},
    branches:{type:'string'},help:{type:'boolean'}
  }});
  const [mode]=positionals;
  if (v.help || !mode) { console.log(help); return; }
  if (positionals.length!==1 || !['demo','draw','extend','audit'].includes(mode))
    throw Error(help);
  if (['extend','audit'].includes(mode) !== Boolean(v.from))
    throw Error('仅 extend 和 audit 需要 --from');
  if (mode==='audit' ? !['1','2'].includes(v.branches) : v.branches!==undefined)
    throw Error('仅 audit 需要 --branches 1 或 2');
  if (v.r2!==undefined && (mode==='draw' || v.branches==='1' || !['1000','5100'].includes(v.r2)))
    throw Error('仅双灯版支持 --r2 1000 或 5100');
  const exe = v.eda || process.env.LCEDA_EXE || 'lceda-pro';
  const out = resolve(v.out || 'out/'+mode+'-'+Date.now());
  if (fs.existsSync(out)) throw Error('输出目录已存在，请指定新目录');
  if (v.from && !fs.statSync(v.from).isFile()) throw Error('请指定 .eprj3 文件');
  return { mode, from:v.from, r2:Number(v.r2||1000), branches:Number(v.branches), out, exe };
}

function gate(label,issues) {
  if (issues.length) throw Error(label+' 未通过\n'+JSON.stringify(issues,null,2));
  console.log('通过 · '+label);
}

async function main() {
  const opts=parse();
  if (!opts) return;
  const {mode,out,r2,from,branches,exe}=opts;
  const api=bridge(exe);
  const status=await api.doctor();
  if (!status.connected || !status.versionMatch)
    throw Error('请打开与 CLI 版本一致的嘉立创 EDA 专业版客户端');
  if ((await api.mode()).mode!=='HALF_OFFLINE')
    throw Error('本样板实测使用半离线模式。未更改你的客户端设置。');
  fs.mkdirSync(dirname(out),{recursive:true});
  fs.mkdirSync(out);
  const scratch=fs.mkdtempSync(join(out,'.stage-'));
  const report={mode,version:status.bridgeVersion,started:new Date().toISOString(),boards:{}};
  function save(success) {
    fs.writeFileSync(join(out,'report.json'),JSON.stringify({...report,success},null,2)+'\n');
  }
  function stage(name,source) {
    return newBoard(fs.mkdtempSync(join(scratch,'case-')),name,source);
  }
  async function inspect(label,project,n) {
    const view=join(out,'views',label);
    fs.mkdirSync(view,{recursive:true});
    const observed=await api.session(stage(label,project),'read',requirements(n,r2),view);
    const issues=auditBoard(observed,requirements(n,r2));
    report.boards[label]={observed,issues,required:requirements(n,r2)};
    gate(label+' · 重新打开并检查 '+observed.pcb.parts.length+' 个器件、原理图和 PCB',issues);
    return observed;
  }
  async function generate(label,source,n) {
    const p=stage(label,source);
    const rows=requirements(n,r2);
    console.log('正在生成 '+label+' …');
    const live=await api.session(p,n===1?'draw':'extend',rows);
    gate(label+' · 编辑器内检查',auditBoard(live,rows));
    const format=await prepare(api,p);
    const project=newBoard(out,label,p);
    const data=await inspect(label,project,n);
    report.boards[label].format=format;
    return {project,data};
  }
  try {
    let a,b;
    if (mode==='audit') {
      await inspect('input',from,branches);
    } else {
      if (from) {
        // Snapshot before reading: an editor save to the original during this
        // command cannot change what we extend after the check.
        const copy=stage('source',from);
        a={project:copy,data:await inspect('source',copy,1)};
      } else a=await generate('LED-A',null,1);
      if (mode!=='draw') {
        b=await generate('LED-B',a.project,2);
        const diff=compare(a.data.pcb,b.data.pcb);
        report.preserved=diff;
        gate('原板框、元件、顶层走线 '+diff.kept+'/'+diff.total,diff.issues);
      }
      if (mode==='demo') {
        const target=requirements(2,r2);
        const fault=await api.session(stage('negative',b.project),'reverse',target);
        const issues=auditPins(fault.pins,target);
        report.fault={observed:fault,issues};
        const reversed=target.map(p=>p[0]==='D2'?[p[0],p[1],p[3],p[2]]:p);
        gate('反接对照组只改变 D2 极性',auditPins(fault.pins,reversed));
        if (issues.length!==2 || issues.some(i=>i.ref!=='D2'||i.code!=='PIN_NET'))
          throw Error('未能精确识别反接');
        console.log('反接副本 · 原理图 DRC '+fault.errors.length+' 项');
        for(const i of issues) console.log('D2.'+i.pin+' 预期 '+i.expected+'，实际 '+i.actual);
      }
    }
    if (mode==='demo') {
      const html=review(out,{...report,success:true});
      fs.writeFileSync(join(out,'compare.html'),html,{flag:'wx'});
      console.log('本地对比页 '+join(out,'compare.html'));
    }
    save(true);
    console.log('实测报告 '+join(out,'report.json'));
  } catch(e) {
    report.failure=e.message;
    save(false);
    throw e;
  } finally {
    if (dirname(scratch)===out && basename(scratch).startsWith('.stage-') &&
        fs.realpathSync.native(dirname(scratch))===fs.realpathSync.native(out) &&
        !fs.lstatSync(scratch).isSymbolicLink())
      fs.rmSync(scratch,{recursive:true,force:true,maxRetries:3,retryDelay:300});
  }
}
main().catch(e=>{console.error(e.message);process.exitCode=1});
