import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {analyze,verifyChange} from '../src/checkup/analyze.mjs';
import {benchModel} from '../src/checkup/benchModel.mjs';

const fixture=f=>JSON.parse(fs.readFileSync(new URL('./data/'+f+'.json',import.meta.url)));
const [before,after]=fixture('twins');
const sample=(rows)=>{
  const sch=rows.map(([ref,code,...nets])=>({ref,code,pins:nets.map((s,i)=>[String(i+1),s])}));
  return {sch,pcb:structuredClone(sch),parts:sch.map((p,i)=>({ref:p.ref,code:p.code,pads:p.pins.map((pin,j)=>[...pin,i*90,j*60])})),
    polarities:sch.filter(p=>p.code==='C2286').map(p=>({ref:p.ref,pins:[['1','A'],['2','K']]})),
    tracks:[['VIN',1,0,1,2,3,12]],schErrors:[],drc:{state:'passed',failed:0,count:0,unrouted:0,rules:[]}};
};
const keyboard=()=>sample([['P','C49257','VCC_3V3','KEY_ADC','GND'],['Ra','C25803','VCC_3V3','KEY_ADC'],
  ['Rb','C21190','KEY_ADC','GND'],['Rc','C25803','N','GND'],['SW','C71845','N','KEY_ADC']]);
test('100k 对 1k 分压，另并 100k 后相差 0.32 mV，不能判定按法可靠',()=>{
  const a=analyze(keyboard());
  assert.ok(a.keys.combos[0].gap>0&&a.keys.combos[0].gap<.33);
  assert.equal(a.state,'review');
  assert.ok(a.keys.uncertainty?.overlap);
  assert.equal(a.overlap,null);
});
test('按键网表仅留一段导线时不能宣称已验证铜线或启用有根据的板级模拟',()=>{
  const q=fixture('checkup').keys[0];q.tracks=q.tracks.slice(0,1);
  const a=analyze(q);
  assert.equal(benchModel(q,a),null);
  assert.equal(a.keys?.basis,'netlist-only');
  assert.notEqual(a.state,'checked');
});
test('即使分压理想值相差很大，未知 ADC 和接触电阻仍只给有限结论',()=>{
  const q=keyboard();
  for(const list of [q.sch,q.pcb,q.parts])list[3].code='C21190';
  const a=analyze(q);
  assert.ok(a.keys.combos[0].gap>10);assert.equal(a.state,'limited');
});
test('没有可辨认的板框不能旋转，也不能把两个未知板框算作相同',()=>{
  const q={...before,outline:null};assert.equal(analyze(q).fix,null);
  assert.throws(()=>verifyChange(q,{...after,outline:null},'D2'));
});
test('不支持的图元、丢失的几何记录、未接通的 LED 支路均不能自动修复',()=>{
  for(const t of ['VIA','POUR','ARC']){
    const q={...before,geometry:{...before.geometry,issues:[t]}};
    assert.equal(analyze(q).fix,null);
  }
  assert.equal(analyze({...before,geometry:null}).fix,null);
  assert.equal(analyze({...before,tracks:before.tracks.slice(1)}).fix,null);
});
test('高侧红灯反接应当报告两处极性风险，但不放宽自动修复',()=>{
  const q=sample([['J','C3202445','VIN','GND'],['D7','C2286','N','VIN'],['R7','C21190','GND','N']]);
  const a=analyze(q);assert.equal(a.state,'review');
  assert.deepEqual(a.risks.map(r=>[r.where,r.state]),[['sch','reversed'],['pcb','reversed']]);
  assert.equal(a.fix,null);assert.equal(benchModel(q,a),null);
  for(const list of [q.sch,q.pcb,q.parts]){const pins=list[1].pins||list[1].pads;pins[0][1]='VIN';pins[1][1]='N'}
  const clean=analyze(q);assert.equal(clean.sch.leds[0].state,'forward');assert.equal(clean.risks.length,0);
});
test('未知阻值料号有明确器件属性可只读识别，单位不明或冲突时拒绝',()=>{
  const q=sample([['J','C3202445','VIN','GND'],['D7','C2286','GND','N'],['R7','C23179','VIN','N']]);
  q.sch[2].value='470Ω';
  const a=analyze(q);
  assert.equal(a.sch.leds[0].ohms,470);assert.equal(a.risks[0].state,'reversed');assert.equal(a.fix,null);
  q.sch[2].value='470';assert.equal(analyze(q).scope,'partial');
  q.sch[2].value='470Ω';q.pcb[2].value='220Ω';assert.equal(analyze(q).fix,null);
  for(const list of [q.sch,q.pcb,q.parts])list[2].code='C21190';
  assert.notEqual(analyze(q).scope,'led');
});
test('ADC 对地的滤波电容允许稳态网表试算，串联电容必须降级',()=>{
  const q=keyboard();
  const cap=sample([['C9','Cxxxx','KEY_ADC','GND']]);
  cap.sch[0].value='100nF';
  for(const key of ['sch','pcb','parts'])q[key].push(...cap[key]);
  const a=analyze(q);assert.equal(a.keys?.combos?.length,2);assert.deepEqual(a.keys.dcOpen,['C9']);
  assert.notEqual(a.state,'checked');
  for(const list of [q.sch,q.pcb,q.parts]){const t=list.at(-1);(t.pins||t.pads)[1][1]='N'}
  assert.equal(analyze(q).keys,null);
});

test('嘉立创三块新工程回放，规则零违规也需提示风险，只读交付',()=>{
  const {high,alt,filter}=fixture('review-cases');
  for(const board of [high,alt,filter]){
    const a=analyze(board);
    assert.equal(a.drcOK,true);assert.equal(a.state,'review');assert.equal(a.fix,null);
    assert.equal(benchModel(board,a),null);
  }
  const lamp=analyze(high),r=analyze(alt).resistors[0],k=analyze(filter).keys;
  for(const board of [high,alt])assert.deepEqual(analyze(board).risks.map(x=>[x.ref,x.state]),[['D17','reversed'],['D17','reversed']]);
  assert.equal(lamp.sch.leds[0].cathode,'VIN');assert.equal(lamp.sch.leds[0].high,true);
  assert.deepEqual(r,{ref:'R23',ohms:470,basis:'value'});
  assert.deepEqual(k.dcOpen,['C8']);assert.equal(k.combos[0].gap,.32);
  assert.equal(k.uncertainty.corners,8);assert.equal(k.uncertainty.overlap,true);
  assert.ok(Math.abs(k.uncertainty.ranges[0].min-3300*990/(101000+990))<1e-7);
});
test('三针接口按网络确定采样脚位，错误网络名不猜测',()=>{
  const q=fixture('review-cases').filter;
  for(const l of [q.sch,q.pcb,q.parts]){
    const jack=l.find(p=>p.ref==='J1'),t=jack.pins||jack.pads;
    [t[0][1],t[1][1]]=[t[1][1],t[0][1]];
  }
  assert.equal(analyze(q).keys.adcPin,'1');
  for(const l of [q.sch,q.pcb,q.parts]){
    const jack=l.find(p=>p.ref==='J1');(jack.pins||jack.pads)[0][1]='SENSE';
  }
  assert.equal(analyze(q).scope,'partial');
});
test('目标已锁定、其他器件位置或锁定变化均拒绝改板',()=>{
  const q=structuredClone(before);q.geometry.placement.find(p=>p.ref==='D2').locked=true;
  assert.equal(analyze(q).fix,null);
  const next=structuredClone(after),other=next.geometry.placement.find(p=>p.ref!=='D2');
  other.locked=!other.locked;
  assert.throws(()=>verifyChange(before,next,'D2'));
  other.locked=!other.locked;other.x+=.0001;
  assert.throws(()=>verifyChange(before,next,'D2'));
});

test('九电阻按键板间隔仅 0.010 mV，超出误差枚举范围必须要求复核',()=>{
  const q=fixture('review-cases').filter;
  for(const list of [q.sch,q.pcb,q.parts]){
    const r=list.find(p=>p.ref==='R3');
    r.code='UNLISTED';
    if(r.pins)r.value='3.3MΩ';
    for(let i=4;i<=9;i++){
      const parallel=structuredClone(list.find(p=>p.ref==='R1'));
      parallel.ref='R'+i;
      (parallel.pins||parallel.pads)[1][1]='GND';
      if(parallel.pads)for(const pad of parallel.pads)pad[2]+=i*71;
      list.push(parallel);
    }
  }
  const a=analyze(q);
  assert.equal(a.keys.combos[0].gap,.01);
  assert.equal(a.keys.uncertainty.assessed,false);
  assert.equal(a.keys.uncertainty.overlap,undefined);
  assert.equal(a.state,'review');
  assert.equal(a.fix,null);
});
test('电源对地去耦电容不应遮住按键风险，接错网络时仍停止试算',()=>{
  const q=fixture('review-cases').filter;
  function connect(net){
    for(const list of [q.sch,q.pcb,q.parts]){
      const p=list.find(t=>t.ref==='C8');
      (p.pins||p.pads)[0][1]=net;
    }
  }
  connect('VCC_3V3');
  const a=analyze(q);
  assert.equal(a.scope,'keys');assert.equal(a.state,'review');
  assert.deepEqual(a.keys.dcOpen,['C8']);assert.equal(a.keys.combos[0].gap,.32);
  assert.equal(benchModel(q,a),null);
  connect('N1');assert.equal(analyze(q).scope,'partial');
  connect('VCC_3V3');
  for(const list of [q.sch,q.pcb,q.parts]){
    const p=list.find(t=>t.ref==='SW1'),pins=p.pins||p.pads;
    pins[0][1]='GND';pins[1][1]='VCC_3V3';
  }
  assert.match(analyze(q).keys.problem,/短接/);
});
