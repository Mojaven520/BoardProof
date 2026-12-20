import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {rectangle} from '../src/checkup/project.mjs';
import {analyze,verifyChange} from '../src/checkup/analyze.mjs';
import {benchModel,predictLight,meterReading} from '../src/checkup/benchModel.mjs';

const read=name=>JSON.parse(fs.readFileSync(new URL('./data/'+name+'.json',import.meta.url)));
const [bad,fixed]=read('twins');
const model=q=>benchModel(q,analyze(q));
const meter=(q,name,v=5,flipped=false)=>meterReading(model(q),analyze(q).pcb,q.parts,name,v,2,flipped);
test('双灯板真实回读，规则检查都通过，只有原版第二路无正向电流',()=>{
  assert.deepEqual(verifyChange(bad,fixed,'D2'),{ref:'D2',pcb:true,tracks:17,pins:10});
  for(const [q,currents] of [[bad,[3,0]],[fixed,[3,3]]]){
    assert.equal(analyze(q).drcOK,true);
    const m=model(q);
    assert.deepEqual(m.leds.map(l=>predictLight(l,5)),currents);
    assert.deepEqual(m.leds.map(l=>predictLight(l,0)),[0,0]);
    for(const l of m.leds)for(const r of l.route)assert.ok(r.length>=2);
  }
});
test('电压表测指定焊盘，换笔变号，反接与正接的电压和均满足回路平衡',()=>{
  assert.equal(meter(bad,'D2').dv,-5);
  assert.equal(meter(bad,'R2').dv,0);
  assert.equal(meter(fixed,'D2').dv,2);
  assert.equal(meter(fixed,'R2').dv,3);
  assert.deepEqual(meter(bad,'D2').points.map(p=>[p.id,p.net,p.volts]),[['1','GND',0],['2','LED_B',5]]);
  for(const q of [bad,fixed])for(const v of [0,1,2,3.3,5]){
    for(const ref of ['D1','D2','R1','R2','J1']){
      const x=meter(q,ref,v),y=meter(q,ref,v,true);
      assert.equal(x.dv+y.dv,0);
      assert.deepEqual(x.points,y.points.reverse());
    }
    assert.ok(Math.abs(meter(q,'R2',v).dv+Math.abs(meter(q,'D2',v).dv)-v)<1e-9);
  }
  assert.equal(meter(bad,'nonexistent'),null);
});
test('每一段走线都参与验证，删掉其中任意一段即停止模拟',()=>{
  for(let i=0;i<bad.tracks.length;i++){
    const q=structuredClone(bad);q.tracks.splice(i,1);
    assert.equal(model(q),null,'缺少第 '+i+' 段');
  }
  for(const change of [q=>q.tracks[0][2]+=.0001,q=>q.tracks[0][1]=2,q=>q.tracks[0][6]=0,
    q=>q.drc.unrouted=1,q=>q.schErrors.push(['warn','unknown']),q=>q.parts[0].pads[0][1]='VCC']){
    const q=structuredClone(fixed);change(q);assert.equal(model(q),null);
  }
});
test('原理图反接与当前铜线方向分开判断，按键板只进行直流组合试算',()=>{
  const {keys,unsynced,dim}=read('checkup');
  assert.equal(model(unsynced[0]).leds[0].state,'forward');
  assert.equal(model(keys[0]).keys.combos.length,16);
  assert.equal(model(dim[0]).leds[1].ohms,5100);
  assert.equal(predictLight(model(dim[0]).leds[1],5).toFixed(2),'0.59');
});
test('识别实际矩形板框，拒绝未闭合、斜边、多板框和改框后的修复',()=>{
  const poly=points=>'{"type":"POLY","id":"1"}||'+JSON.stringify({layerId:11,path:points})+'|';
  const ok=[-10,0,'L',-10,600,900,600,900,0,-10,0];
  assert.deepEqual(rectangle(poly(ok)),[-10,0,900,600]);
  assert.equal(rectangle(poly(ok.slice(0,-2))),null);
  assert.equal(rectangle(poly(ok)+'\n'+poly(ok)),null);
  ok[3]=15;assert.equal(rectangle(poly(ok)),null);
  assert.throws(()=>verifyChange(bad,{...fixed,outline:[0,0,1000,600]},'D2'),/outline/);
});
