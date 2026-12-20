import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {measure,decide,validateIntent} from '../src/checkup/intent.mjs';

const load=name=>JSON.parse(fs.readFileSync(new URL('./data/'+name+'.json',import.meta.url)));
const goals=load('intent-goals'),serial=load('serial-replay').versions;
const evidence={sameBoard:true,pcbUnchanged:true,contextUnchanged:true};
function sample(v){
  const read={sch:[],pcb:[],parts:[],tracks:[],schErrors:[],drc:v.drc};
  for(const [k,f,n] of [['sch','pins','sch'],['pcb','pins','pcb'],['parts','pads','pad']]){
    for(const {ref,id,[n]:net} of v.terminals){
      const p=read[k].find(p=>p.ref===ref)??{ref,code:'T',value:'',[f]:[]};
      if(!read[k].includes(p))read[k].push(p);
      p[f].push(f==='pads'?[id,net,1,2]:[id,net]);
    }
  }
  return read;
}
const pair=(n=2)=>[sample(serial[0]),sample(serial[n])];
const assess=(q,g,checks=evidence)=>decide(measure(...q,checks),g);
const at=(q,ref,id)=>q.sch.find(p=>p.ref===ref).pins.find(p=>p[0]===id);
const report=(n,g)=>assess(pair(n),g);
test('同一份换脚读数，三种委托得到三种判断，均不自动同步',()=>{
  const results=[goals.keep,goals.swap,goals.unsure].map(g=>report(2,g));
  assert.deepEqual(results.map(r=>r.status),['conflict','matched','ask']);
  assert.ok(results.every(r=>r.maySync===false));
  assert.match(results[0].reason,/H1\.4/);
  assert.match(results[1].next,/线束|接口/);
  assert.ok(results[2].question.includes('？'));
});
test('改名范围精确到旧名和新名，指定动作没发生或名字不符时明确指出',()=>{
  assert.equal(report(1,goals.name).status,'matched');
  assert.equal(report(0,goals.name).status,'conflict');
  assert.equal(report(1,{...goals.name,names:[['TXD','ALT']]}).status,'conflict');
  assert.equal(report(1,{...goals.name,names:[['MISSING','ALT']]}).status,'review');
  assert.equal(report(1,goals.swap).status,'conflict');
  assert.equal(report(2,{...goals.swap,pins:[['U1','2'],['U1','3']]}).status,'conflict');
});
test('完成了指定动作，额外改动仍须单列',()=>{
  const p=pair(1);
  for(const [i,q] of p.entries())for(const k of ['sch','pcb','parts']){
    const pins=k==='parts'?'pads':'pins',tail=k==='parts'?[10,10]:[];
    for(const r of q[k]){
      const flipped=i===1&&k==='sch'&&r.ref==='H1';
      r[pins].push(['6',flipped?'RTS':'DTR',...tail],['7',flipped?'DTR':'RTS',...tail]);
    }
  }
  const r=assess(p,goals.name);
  assert.equal(r.status,'conflict');
  assert.deepEqual(r.completed,[['TXD','BP_TX']]);
  assert.deepEqual(r.unexpected.map(item=>item.pin),[['H1','6'],['H1','7']]);
  assert.match(r.reason,/H1\.6/);
});
test('同端点互换电源标签、跨用原网络名、疑似电源别名均不可单按普通改名通过',()=>{
  for(const [first,second] of [['5V','3V3'],['TXD','RXD'],['VCC_3V3','VDD_5V'],['+3.3V','VIN'],['GND','VSS']]){
    const p=pair(0);
    for(const [i,q] of p.entries())for(const field of ['sch','pcb','parts'])for(const x of q[field])for(const v of x.pins??x.pads){
      const flip=i===1&&field==='sch';
      v[1]=((v[1]==='TXD')!==flip)?first:second;
    }
    const a=assess(p,goals.keep);
    assert.equal(a.status,'review');assert.equal(a.maySync,false);
    assert.match(a.reason,first==='TXD'?/原有网名|复用/:/电源|地线/);
  }
  const p=pair(1);
  for(const part of p[1].sch)for(const x of part.pins)if(x[1]==='BP_TX')x[1]='SYS_1V8_A';
  assert.equal(assess(p,goals.keep).status,'review');
});
test('无基准证明、板身份不符、文档或 PCB 有额外变化时不得按许可通过',()=>{
  for(const ev of [{},{...evidence,sameBoard:false},{...evidence,pcbUnchanged:false},{...evidence,contextUnchanged:false}]){
    const d=assess(pair(1),goals.name,ev);assert.notEqual(d.status,'matched');
  }
  const p=pair(1);
  p[1].parts[0].pads[0][1]='X';
  assert.notEqual(assess(p,goals.name).status,'matched');
});
test('旧版已有的差异不冒充本次互换，未变空脚单列，缺失和重复信息禁止通过',()=>{
  const old=pair(2)[1];
  const r=measure(old,structuredClone(old),evidence);
  assert.equal(r.changed.length,0);
  assert.ok(r.priorIssues.length);
  assert.equal(decide(r,goals.keep).status,'review');
  const p=pair(1);
  for(const q of p){q.sch[0].pins.push(['NC','']);q.pcb[0].pins.push(['NC','']);q.parts[0].pads.push(['NC','',0,0])}
  assert.equal(assess(p,goals.name).status,'matched');
  assert.equal(measure(...p,evidence).open,1);
  p[1].parts[0].pads.push(['NC','',0,0]);
  assert.equal(assess(p,goals.name).status,'review');
  const bad=pair(2);bad[1].sch[0].pins.pop();
  assert.notEqual(assess(bad,goals.swap).status,'matched');
});
test('指定换脚必须是原来有不同网络的两个真实引脚',()=>{
  for(const pins of [[['H1','4'],['U1','2']],[['H1','4'],['U1','404']]]){
    assert.equal(assess(pair(2),{...goals.swap,pins}).status,'review');
  }
  const p=pair(2);at(p[1],'U1','2')[1]='';
  assert.notEqual(assess(p,goals.swap).status,'matched');
});
test('原理图值和料号变更、原始未连接告警、焊盘分歧都不能绕过范围核验',()=>{
  for(const change of [q=>q.sch[0].value='470Ω',q=>q.sch[0].code='CHANGED',q=>q.drc={state:'failed',failed:1,count:0,rules:[],unrouted:0},q=>q.schErrors.push(['error','OTHER'])]){
    const p=pair(1);change(p[1]);
    assert.notEqual(assess(p,goals.name).status,'matched');
  }
});
test('严校模型生成的约束，拒绝无原话、未知动作、夹带执行指令、重复目标与空名称',()=>{
  for(const g of [null,{},'sync',{...goals.name,mode:'all'},{...goals.name,request:''},{...goals.name,sync:true},
    {...goals.swap,pins:[['H1','4'],['H1','4']]},{...goals.name,names:[['X','']]},
    {...goals.name,names:[['A','B'],['A','C']]},{...goals.name,names:[['A','B'],['C','B']]},
    {...goals.name,names:[]},{...goals.swap,pins:[['H1','1']]},{...goals.unsure,pins:goals.swap.pins}])
    assert.throws(()=>validateIntent(g));
  for(const g of Object.values(goals))assert.deepEqual(validateIntent(g),g);
});

test('报告存成 JSON 再打开，不能把已经允许的引脚当成额外改动',()=>{
  const facts=measure(...pair(),evidence);
  for(const g of Object.values(goals)){
    assert.deepEqual(decide(JSON.parse(JSON.stringify(facts)),g),decide(facts,g));
  }
});

test('四次现场改动按四句不同委托复算，使用上一版实读指纹锁定来源',()=>{
  const {cases}=load('intent-replay');
  assert.equal(cases.length,4);
  const expected={
    extra:['conflict','conflict','conflict','ask'],
    swap:['conflict','conflict','matched','ask'],
    rename:['matched','matched','conflict','ask'],
    power:['conflict','review','conflict','ask']
  };
  assert.equal(new Set(cases.map(c=>c.id)).size,4);
  for(const c of cases){
    assert.equal(c.revisions[0],serial[0].sourceSHA256);
    assert.ok(c.facts.samePCB&&c.facts.sameBoard);
    assert.deepEqual(Object.values(goals).map(g=>decide(c.facts,g).status),expected[c.id]);
    assert.deepEqual(c.format[0],c.format[1]);
    assert.equal(c.format[1][1].error,4);
    assert.equal(c.facts.open,9);
  }
  assert.equal(cases.find(c=>c.id==='power').facts.changed.length,12);
});
test('常见复合供电标签和地线别名也需人工核对',()=>{
  for(const name of ['VCC3V3','VDD5V','VDDA','VBUS5V','VCC_3V3','GND_A','IO_1V8','+3.3V','DGND','GNDA','3V3A']){
    const p=pair(1);
    for(const part of p[1].sch)for(const x of part.pins)if(x[1]==='BP_TX')x[1]=name;
    assert.equal(assess(p,goals.keep).status,'review',name);
  }
});
