import fs from 'node:fs';
import {join,resolve,dirname,relative,isAbsolute,sep,basename} from 'node:path';
import {createHash} from 'node:crypto';
import {bridge} from '../eda.mjs';
import {probe} from './probe.mjs';
import {geometryOf} from './geometry.mjs';

export const digest=data=>createHash('sha256').update(data).digest('hex');
function single(dict) {
  const items=Object.entries(dict??{});
  if(items.length!==1||!items[0][0]||items[0][0]!==items[0][1]?.uuid)
    throw Error('只支持一个板、一个原理图页和一个 PCB 的文件夹式工程');
  return items[0][1];
}
function label(x) {
  if(typeof x!=='string'||!x||x.length>100||/[\\/:*?"<>|\x00-\x1f]|[. ]$/.test(x)||/^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i.test(x))
    throw Error('文档名不适合安全读取');
  return x;
}
function within(root,file) {
  const r=relative(root,file);
  return !isAbsolute(r)&&r!=='..'&&!r.startsWith('..'+sep);
}
function read(root,name) {
  const file=join(root,name);
  const stat=fs.lstatSync(file);
  if(!stat.isFile() || stat.size>32*1024*1024 || fs.realpathSync.native(file)!==file)
    throw Error('请使用本地普通文件，每份文档最大 32 MB');
  return fs.readFileSync(file);
}
// Only use an unambiguous rectangular outline. Curves and cutouts remain out of scope.
export function rectangle(data) {
  const shapes=[];
  for(const line of data.toString().split(/\r?\n/)){
    if(!line.startsWith('{"type":"POLY"')||!line.includes('"layerId":11,'))continue;
    try{
      const obj=JSON.parse(line.slice(line.indexOf('||')+2).replace(/\|$/,''));
      if(obj.layerId===11)shapes.push(obj.path);
    }catch{return null}
  }
  if(shapes.length!==1||shapes[0]?.length!==11||shapes[0][2]!=='L')return null;
  const p=shapes[0].filter((_,i)=>i!==2);
  if(!p.every(Number.isFinite)||p[8]!==p[0]||p[9]!==p[1])return null;
  for(let i=0;i<8;i+=2)if((p[i]===p[i+2])===(p[i+1]===p[i+3]))return null;
  const x=[...new Set(p.filter((_,i)=>i%2===0))].sort((a,b)=>a-b);
  const y=[...new Set(p.filter((_,i)=>i%2===1))].sort((a,b)=>a-b);
  if(x.length!==2||y.length!==2||p[0]===p[4]||p[1]===p[5])return null;
  return [x[0],y[0],x[1],y[1]];
}
// A blank panel can carry a canvas preset. Never accept a panel by line count.
function panelMode(lines){
  const seen=new Set();
  for(const line of lines){
    try{
      const cut=line.indexOf('||');
      if(cut<0)throw Error();
      const {type,id}=JSON.parse(line.slice(0,cut));
      const data=JSON.parse(line.slice(cut+2).replace(/\|$/,''));
      if(!['DOCHEAD','META','CANVAS'].includes(type)||seen.has(type)||!data||typeof data!=='object'||Array.isArray(data)||
        (type!=='DOCHEAD'&&id!==type)||(!seen.size&&type!=='DOCHEAD'))throw Error();
      seen.add(type);
    }catch{throw Error('拼板包含未知内容或排版图元，已停止')}
  }
  return seen.has('CANVAS');
}
export function source(path) {
  if(!/\.eprj3$/i.test(path)||!fs.lstatSync(path).isFile()) throw Error('请选择本地 .eprj3 工程入口');
  const fp=fs.realpathSync.native(path),dir=dirname(fp),name=basename(fp);
  const head=read(dir,name),idx=JSON.parse(head.toString().replace(/^\uFEFF/,''));
  if(idx.format!=='folder')throw Error('请先在嘉立创另存为文件夹式工程');
  const p=idx.profile,b=single(p.boards),s=single(p.schematics),sheet=single(p.sheets),pcb=single(p.pcbs);
  if(s.board!==b.uuid||pcb.board!==b.uuid||sheet.schematic_uuid!==s.uuid||
    ['blockSymbols','simSchematics','simulations'].some(k=>Object.keys(p[k]??{}).length))
    throw Error('跨板、层次图或仿真文档超出当前范围');
  const sch='sch/'+label(s.name)+'/';
  const specs=[[sch+label(sheet.title)+'.esch2','SCH_PAGE',sheet.uuid],
    [sch+s.name+'.ecfg','SCH',s.uuid],['pcb/'+label(pcb.title)+'.epcb2','PCB',pcb.uuid]];
  if(Object.keys(p.panels??{}).length){
    const panel=single(p.panels);
    specs.push(['panel/'+label(panel.title)+'.epan2','PANEL',panel.uuid]);
  }
  const files=new Map([[name,head]]);
  let readOnly=false;
  for(const [key,type,id] of specs) {
    const data=read(dir,key),lines=data.toString().trim().split(/\r?\n/);
    const ids=lines.filter(l=>l.startsWith('{"type":"DOCHEAD"')).map(l=>JSON.parse(l.slice(l.indexOf('||')+2).replace(/\|$/,'')))
      .filter(h=>h.docType===type);
    if(ids.length!==1||ids[0].uuid!==id)
      throw Error('工程引用不符或含非空拼板，已停止：'+key);
    if(type==='PANEL')readOnly=panelMode(lines);
    files.set(key,data);
  }
  const hashes=()=>Object.fromEntries([...files.keys()].map(k=>[k,digest(read(dir,k))]));
  const snapshot=Object.fromEntries([...files].map(([k,v])=>[k,digest(v)]));
  const revision=digest(JSON.stringify(snapshot));
  function unchanged(){
    if(digest(JSON.stringify(hashes()))!==revision)throw Error('源工程在检查期间发生变化，本次报告失效，请重新读取');
  }
  const identity=digest(JSON.stringify([b.uuid,s.uuid,sheet.uuid,pcb.uuid]));
  const context=digest(JSON.stringify(Object.entries(snapshot).filter(([k])=>k!==specs[0][0]&&k!==specs[2][0])));
  return {name,dir,revision,readOnly,identity,context,pcbSHA256:snapshot[specs[2][0]],outline:rectangle(files.get(specs[2][0])),geometry:geometryOf(files.get(specs[2][0])),
    validateFiles:[specs[0][0],specs[2][0]].map(key=>join(dir,key)),unchanged,copy(target){
    if(within(dir,resolve(target))||fs.existsSync(target))throw Error('请选择工程以外的全新目录');
    const parent=fs.realpathSync.native(dirname(target));
    if(within(dir,parent))throw Error('工作目录不能指向源工程内部');
    fs.mkdirSync(target);
    for(const [key,data] of files){
      const to=join(target,key);
      fs.mkdirSync(dirname(to),{recursive:true});
      fs.writeFileSync(to,data,{flag:'wx'});
    }
    unchanged();
    return join(target,name);
  }};
}
export async function connect(exe) {
  const api=bridge(exe||process.env.LCEDA_EXE||'lceda-pro');
  const status=await api.doctor();
  if(!status.connected||!status.versionMatch||(await api.mode()).mode!=='HALF_OFFLINE')
    throw Error('请打开对应版本的嘉立创专业版，当前仅验证过半离线模式');
  return {
    version:status.bridgeVersion,validate:api.validate,
    observe:(fp,dir)=>api.session(fp,'observe',null,dir,probe),
    turn:(fp,ref,pcb=false)=>api.session(fp,'turn',{ref,pcb},null,probe)
  };
}
export function start(input,where) {
  const orig=source(input);
  const dir=resolve(where);
  if(within(orig.dir,dir)||within(orig.dir,fs.realpathSync.native(dirname(dir)))) throw Error('请将输出放在原工程之外');
  fs.mkdirSync(dir);
  return {orig,dir,fp:orig.copy(join(dir,'copy'))};
}
