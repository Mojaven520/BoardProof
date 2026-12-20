import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { basename, dirname, join, resolve } from 'node:path';
import fs from 'node:fs';
import { editor } from './editor.mjs';

const run = promisify(execFile);
const portable = p => resolve(p).replaceAll('\\','/');
const same = (a,b) => fs.realpathSync.native(a) === fs.realpathSync.native(b);
const sleep = ms => new Promise(done => setTimeout(done,ms));
export const schFile = 'sch/Schematic1/P1.esch2';
export const pcbFile = 'pcb/PCB1.epcb2';
const sidecar = 'sch/Schematic1/Schematic1.ecfg';

export function newBoard(root,name,source) {
  const target = join(root,name);
  fs.mkdirSync(target);
  const index = join(target,name+'.eprj3');
  if (!source) {
    fs.writeFileSync(index,JSON.stringify({
      name,content:'',archive:false,cbb_project:0,thumb:'',ticket:1,g_ticket:1,
      boards:[],block_symbol_attrs_groups:{},default_sheet:'',branch_uuid:'',pcb_count:0,
      format:'folder',profile:{boards:{},schematics:{},sheets:{},pcbs:{},panels:{}}
    }));
    return index;
  }
  if (!source.endsWith('.eprj3') || !fs.lstatSync(source).isFile()) throw Error('需要 .eprj3 工程入口');
  const original = JSON.parse(fs.readFileSync(source,'utf8').replace(/^\uFEFF/,''));
  const p = original.profile;
  if (original.format!=='folder' || Object.keys(p?.sheets??{}).length!==1 ||
      Object.keys(p?.pcbs??{}).length!==1 || Object.keys(p?.boards??{}).length!==1)
    throw Error('只接受单板单页指示灯工程');
  const base = fs.realpathSync.native(dirname(source));
  for (const file of [schFile,pcbFile,sidecar]) {
    const from = join(base,file), dest = join(target,file);
    if (!fs.lstatSync(from).isFile() || fs.realpathSync.native(from)!==from)
      throw Error('无法复制样板工程文件 '+file);
    fs.mkdirSync(dirname(dest),{recursive:true});
    fs.copyFileSync(from,dest,fs.constants.COPYFILE_EXCL);
  }
  // The editor can create a blank panel for each new project. No panels are used here.
  if (Object.keys(p.panels??{}).length) throw Error('请使用本工具生成的不含面板的版本');
  fs.writeFileSync(index, JSON.stringify({...original,name},null,2));
  return index;
}

export function bridge(executable) {
  async function cli(...args) {
    let stdout;
    try {
      ({ stdout } = await run(executable,args,{windowsHide:true,timeout:120000,maxBuffer:8e6}));
    } catch (e) {
      if (!e.stdout?.trim()) throw Error('无法执行 EDA '+args[0]+'，请核对路径和客户端状态 ('+e.code+')');
      stdout = e.stdout;
    }
    const reply = JSON.parse(stdout);
    if (reply.ok!==true) throw Error(args[0]+' / '+(reply.error?.message||'EDA 执行失败'));
    return reply.value;
  }
  async function session(project,action,rows,screenshots,driver=editor) {
    const opened=await cli('open','--headless','true','--path',portable(project));
    if (!opened.headless || !opened.sessionId || !same(opened.path,project)) throw Error('意外的工程会话');
    const id=opened.sessionId;
    try {
      const body = 'return await (' + driver.toString() + ')(eda, __CLI__.args)';
      const options={action,rows,screenshots:screenshots ? portable(screenshots) : null};
      return await cli('invoke','--session',id,'--code',body,'--args',JSON.stringify(options),'--timeout','90000');
    } finally {
      const result=await cli('session','close','--session',id);
      if (result.status!=='closed') throw Error('测试会话未正常关闭');
    }
  }
  async function validate(file) {
    return cli('format','validate','--file',portable(file),'--max-problems','10');
  }
  return { session, validate, mode:()=>cli('mode','query'), doctor:()=>cli('doctor') };
}

export async function waitForSave(project) {
  const dir=dirname(project);
  for(let i=0;i<30;i++) {
    if([schFile,pcbFile,sidecar].every(f=>fs.existsSync(join(dir,f)) && fs.statSync(join(dir,f)).size>0)) return;
    await sleep(200);
  }
  throw Error('工程未完整保存 '+basename(project));
}
