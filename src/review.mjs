import fs from 'node:fs';
import {join} from 'node:path';

// Only render from a successful demo run, after the negative control has passed.
export function review(dir, report) {
  const {boards, fault, preserved, version, started}=report;
  if (report.mode!=='demo' || report.success!==true || !fault || preserved.issues.length ||
      Object.values(boards).some(b=>b.issues.length))
    throw Error('对比页需要通过检查的完整演示');
  const a=boards['LED-A'].observed, b=boards['LED-B'].observed;
  const photo=(label,name)=>{
    const data=fs.readFileSync(join(dir,'views','LED-'+label,name+'.png'));
    if (data.toString('hex',0,8)!=='89504e470d0a1a0a') throw Error('视图格式异常');
    return 'data:image/png;base64,'+data.toString('base64');
  };
  const part=(sch,ref)=>sch.pins.find(row=>row[0]===ref);
  const bad=part(fault.observed,'D2'), good=part(b.sch,'D2');
  const params={
    pcbA:photo('A','pcb'), pcbB:photo('B','pcb'),
    schA:photo('A','schematic'), schB:photo('B','schematic'),
    r2:({C21190:'1',C23186:'5.1'})[part(b.sch,'R2')[1]],
    parts:a.pcb.parts.length, kept:preserved.kept, total:preserved.total,
    before:a.pcb.top.length, after:b.pcb.top.length,
    badA:bad[2], badK:bad[3], badDrc:fault.observed.errors.length,
    goodA:good[2], goodK:good[3], goodDrc:b.sch.errors.length,
    version, date:new Date(started).toLocaleString('zh-CN',{hour12:false})
  };
  const template=fs.readFileSync(new URL('./compare.html',import.meta.url),'utf8');
  return template.replace(/{{(\w+)}}/g,(_,key)=>{
    const value=params[key];
    if (value==null || /[<>&"']/.test(String(value))) throw Error('对比数据异常 '+key);
    return String(value);
  });
}
