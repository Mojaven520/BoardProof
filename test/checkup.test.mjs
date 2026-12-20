import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {join,dirname} from 'node:path';
import {tmpdir} from 'node:os';
import {analyze,verifyChange} from '../src/checkup/analyze.mjs';
import {source,start,rectangle} from '../src/checkup/project.mjs';
import {geometryOf} from '../src/checkup/geometry.mjs';
import {inspect} from '../src/checkup/inspect.mjs';
import {render,readBundle} from '../src/checkup/report.mjs';

const part=(ref,code,...nets)=>({ref,code,pins:nets.map((net,i)=>[String(i+1),net])});
function sample(list){
  const sch=structuredClone(list),pcb=structuredClone(list);
  const parts=list.map(({ref,code,pins},i)=>({ref,code,pads:pins.map((p,j)=>[...p,i*100+j*50,120])}));
  return {sch,pcb,parts,tracks:[['VIN',1,100,0,200,0,12]],schErrors:[],
    polarities:sch.filter(p=>p.code==='C2286').map(p=>({ref:p.ref,pins:[['1','A'],['2','K']]})),
    drc:{state:'passed',count:0,failed:0,unrouted:0,rules:[]}};
}
const cables=[['VIN',1,100,120,250,120,12],['GND',1,50,120,150,120,12],['custom',1,200,120,0,120,12]];
const valid=async()=>({ok:true,summary:{error:0,warning:0,info:0}});
function pcbFile(rotated){
  const lines=['{"type":"DOCHEAD"}||{"docType":"PCB","uuid":"L"}|'];
  function add(type,d){lines.push(JSON.stringify({type,id:'e'+lines.length})+'||'+JSON.stringify(d)+'|')}
  add('POLY',{layerId:11,path:[0,0,'L',0,250,400,250,400,0,0,0]});
  for(const [i,ref] of ['X8','P9','Z11'].entries()){
    const parentId='e'+lines.length;
    add('COMPONENT',{layerId:1,x:i*100+25,y:120,angle:i===0&&rotated?180:0,locked:false});
    add('ATTR',{parentId,layerId:3,key:'Designator',value:ref});
  }
  for(const [netName,layerId,startX,startY,endX,endY,width] of cables)add('LINE',{netName,layerId,startX,startY,endX,endY,width});
  return lines.join('\n');
}
function turnFixture(fp){fs.writeFileSync(join(dirname(fp),'pcb/布局.epcb2'),pcbFile(true))}
function good(){
  const q=sample([part('X8','C2286','custom','GND'),part('P9','C3202445','VIN','GND'),part('Z11','C23186','custom','VIN')]);
  return {...q,tracks:structuredClone(cables),geometry:geometryOf(pcbFile(true)),outline:rectangle(pcbFile(true))};
}
function bad(both=true){
  const q=good();
  if(both)q.geometry=geometryOf(pcbFile(false));
  for(const [row,key] of [[q.sch[0],'pins'],...(both?[[q.pcb[0],'pins'],[q.parts[0],'pads']]:[])]){
    const [a,b]=row[key];
    row[key]=[['1',...b.slice(1)],['2',...a.slice(1)]];
  }
  return q;
}
test('反向支路不依赖位号、网名或电阻方向，三方配对且 DRC 为零也能报错',()=>{
  const a=analyze(bad());
  assert.equal(a.match.matched,6);
  assert.equal(a.state,'review');
  assert.equal(a.sch.leds[0].ohms,5100);
  assert.deepEqual(a.fix,{ref:'X8',pcb:true});
  assert.equal(analyze(good()).state,'checked');
  assert.equal(verifyChange(bad(),good(),'X8').pins,6);
});
test('仅原理图反接时辨认 EDA 网表差异，不转动 PCB',()=>{
  const q=bad(false);
  q.drc={...q.drc,state:'failed',count:1,rules:[['Import Changes','Netlist Error']]};
  assert.deepEqual(analyze(q).fix,{ref:'X8',pcb:false});
  assert.equal(analyze(q).match.differences.length,2);
  assert.equal(verifyChange(q,good(),'X8').pcb,false);
  q.drc.rules=[['Clearance Error','Spacing']];
  assert.equal(analyze(q).fix,null);
});
test('缺料号、不同焊盘、错误符号、缺脚、重复位号、浮空或检查不完整均不可自动修正',()=>{
  for(const mutate of [q=>q.sch[1].code='',q=>q.parts[0].pads[0][1]='wrong',
    q=>q.polarities[0].pins[0][1]='K',q=>q.pcb[2].pins.pop(),q=>q.sch.push(q.sch[0]),
    q=>q.pcb[1].pins[0][1]='',q=>q.drc.unrouted=1,q=>delete q.drc.failed,q=>q.schErrors.push(['warn','floating'])]){
    const q=bad();mutate(q);
    assert.equal(analyze(q).fix,null);
    assert.notEqual(analyze(q).state,'checked');
  }
});
test('遗漏电阻、共享结点、未知器件和锁定范围外的板不进入修复',()=>{
  const lamp=part('D9','C2286','GND','STATUS'),j=part('J8','C3202445','VIN','GND'),r=part('R1','C21190','VIN','STATUS');
  const a=analyze(sample([part('L','C2286','VIN','GND'),j]));
  assert.equal(a.risks[0].state,'direct');
  for(const parts of [[j,lamp],[j,lamp,r,part('R5','C21190','VIN','STATUS')],[j,part('U2','C909933','VIN','GND')]]){
    const result=analyze(sample(parts));
    assert.equal(result.fix,null);assert.equal(result.scope,'partial');
  }
});
test('复验拒绝假修复、额外改线、焊盘位移、额外更换料号和错误位号',()=>{
  for(const mutate of [p=>p.tracks[0][6]++,p=>p.parts[1].pads[0][2]++,p=>p.sch[1].code='C21190',p=>p.drc.count=1]){
    const p=good();mutate(p);assert.throws(()=>verifyChange(bad(),p,'X8'));
  }
  assert.throws(()=>verifyChange(bad(),bad(),'X8'));
  assert.throws(()=>verifyChange(bad(),good(),'D2'));
});
test('按真实阻值分压，识别不同组合得到相同电压和短路',()=>{
  const list=[part('P1','C49257','VCC_3V3','KEY_ADC','GND'),part('R9','C21190','VCC_3V3','KEY_ADC'),
    part('R4','C21190','KEY_ADC','GND'),part('S2','C71845','KEY_ADC','GND'),part('S3','C71845','KEY_ADC','GND')];
  const a=analyze(sample(list));
  assert.equal(a.keys.combos[0].mv,1650);
  assert.equal(a.keys.combos[1].gap,0);
  assert.equal(a.keys.combos[3].mv,0);
  list[3]=part('S2','C71845','VCC_3V3','GND');
  assert.match(analyze(sample(list)).keys.problem,/短接/);
});
function files(){
  const dir=fs.mkdtempSync(join(tmpdir(),'bp-review-'));
  const input=join(dir,'input'),f=join(input,'测试.eprj3');
  const item=(uuid,x={})=>({[uuid]:{uuid,...x}});
  const profile={boards:item('B'),schematics:item('S',{name:'原理',board:'B'}),
    sheets:item('P',{title:'页',schematic_uuid:'S'}),pcbs:item('L',{title:'布局',board:'B'})};
  fs.mkdirSync(join(input,'sch','原理'),{recursive:true});
  fs.mkdirSync(join(input,'pcb'));
  fs.writeFileSync(f,JSON.stringify({format:'folder',profile}));
  for(const [file,docType,uuid] of [['sch/原理/页.esch2','SCH_PAGE','P'],['sch/原理/原理.ecfg','SCH','S'],['pcb/布局.epcb2','PCB','L']])
    fs.writeFileSync(join(input,file),'{"type":"DOCHEAD"}||'+JSON.stringify({docType,uuid})+'|');
  fs.writeFileSync(join(input,'pcb/布局.epcb2'),pcbFile(false));
  return {f,dir,input};
}
test('从 PCB 分区检查图元，过孔、覆铜、弧线与未知对象必须阻断修复',()=>{
  for(const type of ['POUR','VIA','ARC','UNSUPPORTED']){
    const {f,input}=files();
    fs.appendFileSync(join(input,'pcb/布局.epcb2'),'\n'+JSON.stringify({type,id:'new'})+'||{"layerId":1}|');
    assert.ok(source(f).geometry?.issues?.includes(type));
  }
});
test('只复制索引内文档，禁止在源内写入，检查后能察觉源文件变化',()=>{
  const {f,dir,input}=files();
  fs.writeFileSync(join(input,'private.txt'),'x');
  assert.throws(()=>start(f,join(input,'scratch')));
  assert.throws(()=>start(f,input));
  const j=start(f,join(dir,'new'));
  assert.equal(fs.existsSync(join(j.dir,'copy','private.txt')),false);
  j.orig.unchanged();fs.appendFileSync(f,' ');
  assert.throws(j.orig.unchanged,/变化/);
});
test('多页与不安全的索引名直接停止',()=>{
  const {f}=files();
  const m=JSON.parse(fs.readFileSync(f));
  m.profile.schematics.S.name='..';fs.writeFileSync(f,JSON.stringify(m));
  assert.throws(()=>source(f));
  m.profile.sheets.extra={};fs.writeFileSync(f,JSON.stringify(m));assert.throws(()=>source(f));
});
test('默认只读，指定位号才试改。未通过复验时无 fixed 输出',async()=>{
  for(const [fix,changed,success] of [[undefined,false,false],['D2',false,false],['X8',false,false],['X8',true,true]]){
    const {f,dir}=files(),out=join(dir,'result');
    let saved=false;
    const fake=async()=>({version:'test',validate:valid,turn:async function(fp){turnFixture(fp);assert.notEqual(fp,f);saved=true;return {}},
      observe:async function(fp,dest){assert.notEqual(fp,f);fs.writeFileSync(join(dest,'schematic.png'),'image');return saved&&changed?good():bad()}});
    const {report}=await inspect({from:f,out,fix},fake);
    assert.equal(saved,fix==='X8');
    assert.equal(Boolean(report.repair),success);
    assert.equal(fs.existsSync(join(out,'fixed')),success);
    assert.equal(readBundle(out).report.stages.length,success?2:1);
    fs.appendFileSync(join(out,'before','schematic.png'),'altered');
    assert.throws(()=>readBundle(out),/不匹配/);
  }
});
test('工程名不能跳出报告数据区域',()=>{
  const raw='</script><script>alert(1)</script>$&';
  const html=render([{label:raw}]);
  assert.ok(!html.includes(raw));assert.ok(html.includes('\\u003c/script>'));
});

test('回放专业版实读的两组反接和修正版，额外核对独立的双灯与四键板',()=>{
  const {reverse,unsynced,keys,dim}=JSON.parse(fs.readFileSync(new URL('./data/checkup.json',import.meta.url)));
  assert.equal(analyze(reverse[0]).drcOK,true);
  assert.equal(verifyChange(...reverse,'D17').tracks,11);
  assert.equal(analyze(unsynced[0]).drcOK,false);
  assert.equal(verifyChange(...unsynced,'D17').pcb,false);
  assert.deepEqual(analyze(dim[0]).pcb.leds.map(x=>x.ohms),[1000,5100]);
  const a=analyze(keys[0]);
  assert.equal(a.keys.combos.length,16);
  assert.deepEqual(a.overlap,{first:['SW2','SW3'],second:['SW1','SW2','SW3'],mv:0});
  assert.equal(a.state,'review');
  // SW2 shorts MID to ADC. With every other switch open this is a 100k/16k divider.
  assert.ok(Math.abs(a.keys.combos[2].mv-3300*16/116)<0.001);
});
test('对话框拒绝修复只输出原始报告，同意才改副本，等待期间源工程变化则中止',async()=>{
  for(const decision of ['yes','no','stale']){
    const {f,dir}=files(),out=join(dir,'result');
    let turned=false;
    const offer=async plan=>{
      assert.deepEqual(plan,{ref:'X8',pcb:true});
      if(decision==='stale')fs.appendFileSync(f,' ');
      return decision!=='no';
    };
    const open=async()=>({validate:valid,turn:async(fp)=>{turnFixture(fp);turned=true},observe:async(_,path)=>{
      fs.writeFileSync(join(path,'schematic.png'),'png');
      return turned?good():bad();
    }});
    const p=inspect({from:f,out,offer},open);
    if(decision==='stale')await assert.rejects(p,/变化/);
    else assert.equal((await p).report.stages.length,decision==='yes'?2:1);
    assert.equal(turned,decision==='yes');
  }
});

test('试改保存中断不会留下 candidate、fixed 或可打开的试改副本',async()=>{
  const {dir,f}=files(),out=join(dir,'result');
  const {report}=await inspect({from:f,out,fix:'X8'},async()=>({
    observe:async(_,d)=>{fs.writeFileSync(join(d,'schematic.png'),'test');return bad()},
    turn:async()=>{throw Error('保存中断')}
  }));
  assert.match(report.refused,/保存中断/);assert.ok(!report.repair);
  assert.deepEqual(fs.readdirSync(out).sort(),['before','copy','report.json']);
});
test('格式错误、格式返回缺失或导出中断时不得交付未验文件',async()=>{
  for(const failure of ['format','missing','copy']){
    const {f,dir}=files(),out=join(dir,'result');
    let changed=false,hit=false;
    const real=fs.writeFileSync;
    if(failure==='copy')fs.writeFileSync=function(file,...args){
      if(changed&&String(file).startsWith(out)&&String(file).endsWith('布局.epcb2')&&!String(file).includes('candidate')){
        hit=true;throw Error('部分写入');
      }
      return real(file,...args);
    };
    try{
      const app=async()=>({
        validate:async()=>failure==='missing'?{}:failure==='format'?{ok:false,summary:{error:1,warning:0}}:{ok:true,summary:{error:0,warning:0}},
        turn:async(fp)=>{turnFixture(fp);changed=true;return {}},
        observe:async(_,d)=>{fs.writeFileSync(join(d,'schematic.png'),'test');return changed?good():bad()}
      });
      const {report}=await inspect({from:f,out,fix:'X8'},app);
      if(failure==='copy')assert.ok(hit);
      assert.ok(report.refused);assert.equal(report.repair,undefined);
      assert.equal(report.stages.length,1);
      assert.deepEqual(fs.readdirSync(out).sort(),['before','copy','report.json']);
    }finally{fs.writeFileSync=real}
  }
});

test('焊盘网络名交由三方引脚对照，其他焊盘记录不能静默改变',()=>{
  const raw=(padNet,padLen)=>pcbFile(false)+'\n{"type":"PAD_NET","id":"pad1"}||'+JSON.stringify({padNet,padLen})+'|';
  const hash=(...a)=>geometryOf(raw(...a)).protectedHash;
  assert.equal(hash('VIN',null),hash('GND',null));
  assert.notEqual(hash('VIN',null),hash('VIN',37));
});

test('旋转 PCB 灯只能移动它自己的标签，若仅改原理图则不能移动任何 PCB 标签',()=>{
  function moved(ref){
    const q=good();
    q.geometry=geometryOf(pcbFile(true).replace('"value":"'+ref+'"','"value":"'+ref+'","x":810,"y":93,"angle":180'));
    return q;
  }
  assert.throws(()=>verifyChange(bad(),moved('P9'),'X8'),/geometry/);
  assert.throws(()=>verifyChange(bad(false),moved('X8'),'X8'),/geometry/);
  assert.equal(verifyChange(bad(),moved('X8'),'X8').pcb,true);
});

test('空拼板的画布设置允许只读，任何排版图元均应拒绝，不能只数字符行',()=>{
  const {f,input}=files(),idx=JSON.parse(fs.readFileSync(f));
  idx.profile.panels={panel:{uuid:'panel',title:'blank'}};fs.writeFileSync(f,JSON.stringify(idx));
  fs.mkdirSync(join(input,'panel'));
  const path=join(input,'panel/blank.epan2');
  const head='{"type":"DOCHEAD"}||{"docType":"PANEL","uuid":"panel"}|';
  const meta='{"type":"META","id":"META"}||{"title":"blank"}|';
  const canvas='{"type":"CANVAS","id":"CANVAS"}||{"width":"393mm","height":"579mm"}|';
  fs.writeFileSync(path,[head,meta,canvas].join('\n'));
  assert.equal(source(f).readOnly,true);
  for(const body of [head+'\n{"type":"COMPONENT"}||{}|',[head,meta,canvas,canvas].join('\n'),[head,meta,'?'].join('\n')]){
    fs.writeFileSync(path,body);assert.throws(()=>source(f),/拼板/);
  }
});

test('双版本只读核对不调用修复，生成与两个来源对应的判断、HTML 与复核证据',async()=>{
  const {compareProjects}=await import('../src/checkup/review.mjs');
  const {f,dir}=files(),to=source(f).copy(join(dir,'new'));
  const line=(n,id)=>'\n{"type":"ATTR","id":"'+id+'"}||'+JSON.stringify({key:'NET',value:n,parentId:id})+'|';
  for(const [fp,n] of [[f,'A'],[to,'B']]){
    fs.appendFileSync(source(fp).validateFiles[0],line(n,1)+line(n,2));
  }
  const sources=[source(f),source(to)],out=join(dir,'review');
  const startRead=sample([part('J2','P','A'),part('U4','U','A')]);
  const after=structuredClone(startRead);
  for(const p of after.sch)p.pins[0][1]='B';
  let calls=0;
  const open=async()=>({version:'test',validate:valid,turn:assert.fail,observe:async(fp,dest)=>{
    assert.ok(![f,to].includes(fp));
    fs.writeFileSync(join(dest,'schematic.png'),'image');
    return [startRead,after][calls++];
  }});
  const intent={mode:'rename',request:'</script><script>1</script>',names:[['A','B']]};
  const {review}=await compareProjects({before:f,after:to,out,intent},open);
  assert.equal(calls,2);assert.equal(review.result.status,'matched');
  assert.equal(review.result.maySync,false);
  assert.deepEqual(review.revisions,sources.map(x=>x.revision));
  assert.deepEqual(JSON.parse(fs.readFileSync(join(out,'review.json'))),review);
  for(const sub of ['before','after'])assert.ok(fs.existsSync(join(out,sub,'report.html')));
  assert.ok(!fs.readFileSync(join(out,'review.html'),'utf8').includes(intent.request));
  for(const s of sources)s.unchanged();
});
test('比较前拒绝把结果放入任一源目录、传入写操作或将同一路径充当两个版本',async()=>{
  const {compareProjects}=await import('../src/checkup/review.mjs');
  const {f,dir}=files(),other=source(f).copy(join(dir,'new'));
  for(const [after,out,more] of [[other,join(dirname(other),'inside'),{}],[other,join(dirname(f),'inside'),{}],
    [f,join(dir,'same'),{}],[other,join(dir,'bad'),{fix:'X8'}],[other,join(dir,'badintent'),{intent:{mode:'approve'}}]]){
    await assert.rejects(compareProjects({before:f,after,out,...more},assert.fail));
    assert.ok(!fs.existsSync(out));
  }
});
test('试读第二份期间旧版被更改时不生成最终核对结论',async()=>{
  const {compareProjects}=await import('../src/checkup/review.mjs');
  const {f,dir}=files(),other=source(f).copy(join(dir,'new')),out=join(dir,'out');
  let i=0;
  await assert.rejects(compareProjects({before:f,after:other,out},async()=>({
    validate:valid,observe:async(fp,dest)=>{
      if(++i===2)fs.appendFileSync(f,' ');
      fs.writeFileSync(join(dest,'schematic.png'),'png');return bad();
    }
  })),/变化/);
  assert.equal(fs.existsSync(join(out,'review.json')),false);
  assert.equal(fs.existsSync(join(out,'review.html')),false);
});
test('即使新旧网表看似吻合，改了标签以外的对象也要暂停',async()=>{
  const {labelEdits}=await import('../src/checkup/review.mjs');
  const h='{"type":"DOCHEAD"}||{"docType":"SCH_PAGE"}|\n';
  const attr=(name,k='NET',x=1)=>'{"type":"ATTR","id":"X"}||'+JSON.stringify({key:k,value:name,x})+'|';
  assert.deepEqual(labelEdits(h+attr('A'),h+attr('B')),[['A','B']]);
  assert.equal(labelEdits(h+attr('A'),h+attr('B','NET',2)),null);
  assert.equal(labelEdits(h+attr('A','Value'),h+attr('B','Value')),null);
  assert.equal(labelEdits(h+attr('A'),h+attr('B')+'\n'+attr('C')),null);
  assert.equal(labelEdits(attr('A'),attr('B')),null);
});
