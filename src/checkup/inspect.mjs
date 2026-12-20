import fs from 'node:fs';
import {join,resolve,dirname,relative,sep,isAbsolute} from 'node:path';
import {start,source,connect,digest} from './project.mjs';
import {analyze,verifyChange,limits} from './analyze.mjs';

export async function inspect({from,out,eda,fix,offer},open=connect){
  const dir=resolve(out||'out/checkup-'+Date.now());
  if(!out&&!fs.existsSync(dirname(dir))){
    const root=source(from).dir;
    const rel=relative(root,fs.realpathSync.native(process.cwd()));
    if(!isAbsolute(rel)&&rel!=='..'&&!rel.startsWith('..'+sep))throw Error('默认输出会写入源工程，请用 --out 指定其他目录');
    fs.mkdirSync(dirname(dir));
  }
  const {orig,fp}=start(from,dir);
  const app=await open(eda);
  const report={schema:'boardproof.checkup/1',name:orig.name,sourceSHA256:orig.revision,
    editor:app.version,checkedAt:new Date().toISOString(),limits,stages:[]};
  async function observe(project,stage){
    const folder=join(dir,stage);
    fs.mkdirSync(folder);
    const snapshot=source(project);
    const read=await app.observe(project,folder);
    snapshot.unchanged();
    if(snapshot.readOnly)read.readOnly=true;
    read.outline=snapshot.outline;
    read.geometry=snapshot.geometry;
    const result={stage,read,analysis:analyze(read),schematicSHA256:digest(fs.readFileSync(join(folder,'schematic.png')))};
    orig.unchanged();
    return result;
  }
  const first=await observe(fp,'before');
  report.stages.push(first);
  const plan=first.analysis.fix;
  if(fix===undefined&&plan&&offer&&await offer({...plan})){
    orig.unchanged();
    fix=plan.ref;
  }
  let published=null;
  const root=fs.realpathSync.native(dir);
  function discard(path){
    if(!path||!fs.existsSync(path))return;
    if(dirname(path)!==root||fs.realpathSync.native(path)!==path||!fs.lstatSync(path).isDirectory())
      throw Error('试改目录身份变化，已停止清理');
    fs.rmSync(path,{recursive:true,force:false,maxRetries:6,retryDelay:180});
  }
  try{
    if(fix!==undefined){
      if(!plan||plan.ref!==fix)report.refused=(first.analysis.blocked||'未满足单颗红灯的修复条件')+'，已保留检查报告。';
      else{
        let staging=null,exported=null,images=null;
        try{
          staging=fs.mkdtempSync(join(root,'.work-'));
          const work=orig.copy(join(staging,'candidate'));
          const change=await app.turn(work,fix,plan.pcb);
          const draft=source(work);
          const checks=[];
          for(const file of draft.validateFiles){
            const validation=await app.validate(file);
            if(validation?.ok!==true||validation.summary?.error!==0||validation.summary?.warning!==0)
              throw Error('嘉立创文件格式检查未通过');
            checks.push(validation.summary);
          }
          draft.unchanged();
          images=join(root,'after');
          if(fs.existsSync(images)){images=null;throw Error('复验目录已存在')}
          const next=await observe(work,'after');
          draft.unchanged();
          const proof=verifyChange(first.read,next.read,fix);
          orig.unchanged();
          // A private sibling is the only directory receiving partial writes.
          // The EDA-opened folder can be locked on Windows, so publish a fresh copy.
          exported=fs.mkdtempSync(join(root,'.export-'));
          const pending=join(exported,'ready');
          const verified=source(draft.copy(pending));
          if(verified.revision!==draft.revision)throw Error('副本内容变化');
          discard(staging);staging=null;
          verified.unchanged();
          orig.unchanged();
          const target=join(root,'fixed');
          if(fs.existsSync(target))throw Error('交付目录已存在');
          fs.renameSync(pending,target);
          published=target;
          discard(exported);exported=null;
          const result=source(join(target,orig.name));
          if(result.revision!==verified.revision)throw Error('交付文件发生变化');
          report.repair={...proof,change,format:checks,output:'fixed/'+orig.name,outputSHA256:result.revision};
          report.stages.push(next);
        }catch(e){
          report.refused='副本未通过验证，未交付修复版。'+e.message;
          const failures=[];
          for(const path of [published,staging,exported,images]){
            try{discard(path)}catch{failures.push(path)}
          }
          if(failures.length)throw Error('清理未完成，请勿使用这些目录中的文件 '+failures.join('、'));
          published=null;
        }
      }
    }
    orig.unchanged();
    fs.writeFileSync(join(root,'report.json'),JSON.stringify(report,null,2),{flag:'wx'});
    return {dir,report};
  }catch(e){
    if(published)discard(published);
    throw e;
  }
}
