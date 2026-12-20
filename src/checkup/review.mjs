import fs from 'node:fs';
import {dirname,join,relative,isAbsolute,resolve,sep} from 'node:path';
import {isDeepStrictEqual as same} from 'node:util';
import {source,connect} from './project.mjs';
import {inspect} from './inspect.mjs';
import {writeReport} from './report.mjs';
import {measure,decide,validateIntent} from './intent.mjs';

export const unknown={mode:'ask',request:'尚未指定改动范围。'};

// Accept only value edits on existing net attributes in the schematic page.
// File order changes, coordinate edits and unrecognized records need review.
export function labelEdits(before,after){
  const a=before.split(/\r?\n/),b=after.split(/\r?\n/);
  if(a.length!==b.length)return null;
  let page=false;
  const edits=[],aliases=new Set(),shown=[];
  const data=s=>JSON.parse(s.slice(s.indexOf('||')+2).replace(/\|$/,''));
  try{
    for(let i=0;i<a.length;i++){
      if(a[i].startsWith('{"type":"DOCHEAD"'))page=data(a[i]).docType==='SCH_PAGE';
      if(a[i]===b[i])continue;
      if(!page||!a[i].startsWith('{"type":"ATTR"')||!a[i].includes('||')||
        a[i].split('||')[0]!==b[i].split('||')[0])return null;
      const {value:x,...left}=data(a[i]),{value:y,...right}=data(b[i]);
      if(!same(left,right)||!['NET','Name','Global Net Name'].includes(left.key)||
         typeof x!=='string'||typeof y!=='string'||!x||!y||x===y)return null;
      const alias=JSON.stringify([left.parentId,x,y]);
      if(left.key==='Name')shown.push(alias);
      if(left.key==='Global Net Name'&&left.parentId)aliases.add(alias);
      edits.push([x,y]);
    }
    return shown.every(k=>aliases.has(k))?edits:null;
  }catch{return null}
}
function verifyEvidence(a,b,from,to){
  const edits=labelEdits(...[a,b].map(s=>fs.readFileSync(s.validateFiles[0],'utf8')));
  const proof={sameBoard:a.identity===b.identity,pcbUnchanged:a.pcbSHA256===b.pcbSHA256,
    contextUnchanged:a.context===b.context&&edits!==null};
  const facts=measure(from,to,proof);
  if(edits){
    const files=new Set(edits.map(e=>JSON.stringify(e)));
    const nets=new Set(facts.changed.map(x=>JSON.stringify([x.old,x.now])));
    if(!same(files,nets))facts.gaps.push('文件标签改动与实际网表变化未能逐类对应');
  }
  return facts;
}

export function renderReview(cases,{reports=false,demo=false}={}){
  const read=n=>fs.readFileSync(new URL(n,import.meta.url),'utf8');
  const data=JSON.stringify({cases,reports,demo}).replaceAll('<','\\u003c');
  const code=[validateIntent.toString(),decide.toString(),read('decision.js')].join('\n');
  return read('decision.html').replace('/*DATA*/',()=>data).replace('/*APP*/',()=>code);
}

const inside=(root,candidate)=>{
  const r=relative(root,candidate);
  return !isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep);
};
function outputDirectory(sources,out){
  const root=resolve(out||'out/compare-'+Date.now());
  const parent=dirname(root);
  const existing=fs.existsSync(parent)?parent:dirname(parent);
  const real=fs.realpathSync.native(existing);
  if(sources.some(s=>inside(s.dir,root)||inside(s.dir,real)))throw Error('将结果放在两个工程目录之外');
  if(!out&&!fs.existsSync(parent))fs.mkdirSync(parent);
  if(fs.realpathSync.native(parent)!==parent)throw Error('请选择本机普通目录');
  fs.mkdirSync(root);
  return root;
}

export async function compareProjects(options,open=connect){
  if(Object.keys(options).some(k=>!['before','after','intent','eda','out'].includes(k)))throw Error('比较仅支持只读操作');
  const {before,after,eda,out,intent=unknown}=options;
  validateIntent(intent);
  const a=source(before),b=source(after);
  if(a.dir===b.dir)throw Error('请提供改动前和改动后的两个独立工程目录');
  if(a.identity!==b.identity)throw Error('板、原理图页或 PCB 标识不同，不能确定属于同一工程的两个版本');
  const dir=outputDirectory([a,b],out),app=await open(eda),format=[];
  async function run(from,sub,expected){
    const folder=join(dir,sub);
    const {report:r}=await inspect({from,out:folder},async()=>app);
    if(r.sourceSHA256!==expected.revision)throw Error('工程版本变化，请重新比较');
    const copy=source(join(folder,'copy',r.name));
    if(copy.revision!==expected.revision)throw Error('读取副本与来源不一致');
    const checks=[];
    for(const f of copy.validateFiles){
      const check=await app.validate(f);
      const {error,warning}=check?.summary??{};
      if(![error,warning].every(n=>Number.isSafeInteger(n)&&n>=0)||check.ok!==(error===0))
        throw Error('文件格式检查结果不完整');
      checks.push({error,warning});
    }
    format.push(checks);
    copy.unchanged();a.unchanged();b.unchanged();writeReport(folder);
    return r.stages[0].read;
  }
  const first=await run(before,'before',a),second=await run(after,'after',b);
  const facts=verifyEvidence(a,b,first,second);
  if(!same(format[0],format[1]))facts.gaps.push('两个版本的格式检查计数发生变化');
  const result=decide(facts,intent);
  const review={schema:'boardproof.intent/1',name:b.name,editor:app.version,
    revisions:[a.revision,b.revision],intent,format,facts,result};
  const html=renderReview([review],{reports:true});
  a.unchanged();b.unchanged();
  fs.writeFileSync(join(dir,'review.json'),JSON.stringify(review,null,2)+'\n',{flag:'wx'});
  fs.writeFileSync(join(dir,'review.html'),html,{flag:'wx'});
  return {dir,review};
}
