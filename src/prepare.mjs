// Editor 4.1.128 can omit display settings even on a freshly saved board.
// Only repair these known omissions in a generated staging project. No copper edits.
import fs from 'node:fs';
import { join, dirname } from 'node:path';
import { schFile, pcbFile, waitForSave } from './eda.mjs';

function insertCanvas(text) {
  const lines = text.split('\n');
  const section = lines.findIndex(l => l.startsWith('{"type":"DOCHEAD"') && l.includes('"docType":"SCH_PAGE"'));
  if (section < 0) throw Error('缺少 SCH_PAGE');
  if (lines.slice(section).some(l=>l.startsWith('{"type":"CANVAS"'))) return text;
  const ticket = JSON.parse(lines[section].split('||')[0]).ticket;
  lines.splice(section + 2,0,JSON.stringify({type:'CANVAS',ticket,id:'CANVAS'}) +
    '||{"originX":0,"originY":0,"yAxisDirection":"up"}|');
  return lines.join('\n');
}

function defaults(text, result) {
  const lines = text.split('\n');
  const errors = result.problems.filter(p=>p.severity==='error');
  if (errors.length !== result.summary.error) throw Error('格式错误过多，保留原文件');
  for (const p of errors) {
    const i = p.fileLine - 1;
    const line = lines[i].trimEnd(), k = line.indexOf('||');
    const head = JSON.parse(line.slice(0,k)), data = JSON.parse(line.slice(k+2,-1));
    if (p.code !== 'SCHEMA_REQUIRED' || p.docType !== 'PCB' || p.id !== head.id ||
        head.type !== p.type || p.field in data) throw Error('非预期格式问题 '+p.message);
    if (head.type==='PREFERENCE' && p.field==='preferenceConfig') data.preferenceConfig='';
    else if (head.type==='PRIMITIVE' && p.field==='display' &&
      ['DRC','PROHIBITEDREGION','PARTITION'].includes(JSON.parse(head.id)[1])) data.display=true;
    else throw Error('未知显示选项 '+p.field);
    lines[i] = line.slice(0,k+2)+JSON.stringify(data)+'|';
  }
  return lines.join('\n');
}

export async function prepare(bridge, staging) {
  await waitForSave(staging);
  const base = dirname(staging);
  const index = JSON.parse(fs.readFileSync(staging,'utf8'));
  for (const panel of Object.values(index.profile.panels??{})) {
    const blank = join(base,'panel/Panel1.epan2');
    if (panel.title!=='Panel1' || fs.readFileSync(blank,'utf8').trim().split('\n').length!==2)
      throw Error('出现非空面板，请人工核实');
    delete index.profile.panels[panel.uuid];
  }
  fs.writeFileSync(staging, JSON.stringify(index,null,2));
  const summary = {};
  for (const file of [schFile,pcbFile]) {
    const path = join(base,file);
    const text = fs.readFileSync(path,'utf8');
    const formatted = file===schFile ? insertCanvas(text) : defaults(text,await bridge.validate(path));
    const uuid = Object.keys(file===schFile ? index.profile.schematics : index.profile.boards)[0];
    if (!uuid || !formatted.includes('"'+(file===schFile?'schematic':'board')+'":"'+uuid+'"'))
      throw Error('文档和工程索引关联异常 '+file);
    if (formatted!==text) fs.writeFileSync(path,formatted);
    const result = await bridge.validate(path);
    if (!result.ok || result.summary.warning) throw Error('文件校验异常 '+file+' '+JSON.stringify(result.summary));
    summary[file] = result.summary;
  }
  return summary;
}
