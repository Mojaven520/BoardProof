import fs from 'node:fs';
import {join} from 'node:path';
import {digest} from './project.mjs';
import {benchModel,predictLight,meterReading} from './benchModel.mjs';

export function readBundle(dir,label){
  const report=JSON.parse(fs.readFileSync(join(dir,'report.json'),'utf8'));
  if(report.schema!=='boardproof.checkup/1')throw Error('报告版本不符');
  const images=report.stages.map(s=>{
    if(!['before','after'].includes(s.stage))throw Error('不支持的检查阶段');
    const data=fs.readFileSync(join(dir,s.stage,'schematic.png'));
    if(digest(data)!==s.schematicSHA256)throw Error('图像与检查记录不匹配');
    return data.toString('base64');
  });
  return {label:label||report.name,report,images};
}
export function render(bundles){
  const html=fs.readFileSync(new URL('report.html',import.meta.url),'utf8');
  const read=name=>fs.readFileSync(new URL(name,import.meta.url),'utf8');
  const viewer=[benchModel.toString(),predictLight.toString(),meterReading.toString(),read('board3d.js'),read('bench.js'),read('viewer.js')].join('\n');
  const libs=bundles.some(b=>b.report?.stages.some(s=>s.read?.outline))?read('three.bundle.js'):'';
  return html.replace('/*BENCH_CSS*/',()=>read('bench.css')).replace('/*VIEWER*/',()=>viewer)
    .replace('/*THREE*/',()=>libs).replace('/*PAYLOAD*/',()=>JSON.stringify(bundles).replaceAll('<','\\u003c'));
}
export function writeReport(dir){
  fs.writeFileSync(join(dir,'report.html'),render([readBundle(dir)]),{flag:'wx'});
}
