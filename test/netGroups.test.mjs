import test from 'node:test';
import assert from 'node:assert/strict';
import {analyze} from '../src/checkup/analyze.mjs';

function board(rows){
  const q={sch:[],pcb:[],parts:[],tracks:[],schErrors:[],drc:{state:'passed',count:0,failed:0,unrouted:0,rules:[]}};
  for(const [i,[ref,s,p=s,pad=p]] of rows.entries()){
    const code='C'+(4000000+i),pins=x=>x.map((v,i)=>[String(i+1),v]);
    q.sch.push({ref,code,pins:pins(s)});
    q.pcb.push({ref,code,pins:pins(p)});
    q.parts.push({ref,code,pads:pins(pad).map((v,j)=>[...v,i,j])});
  }
  return q;
}
const check=rows=>analyze(board(rows));
test('空白不是网络名，更不等于引脚消失。三处都空时只提示一次待确认',()=>{
  const r=check([['J1',['','VIN','']],['U1',['VIN','']]]);
  assert.equal(r.match.matched,2);assert.equal(r.match.total,5);
  assert.equal(r.match.open.length,3);assert.equal(r.match.differences.length,0);
  assert.equal(r.match.errors.length,0);assert.equal(r.match.changes.length,0);
  assert.equal(r.state,'review');assert.equal(r.fix,null);
});
test('三份引脚集合相同的改名仅作为名称变化，保留两边的原始名称',()=>{
  const r=check([['LED1',['GND','$1N301'],['GND','$1N411']],['R1',['$1N301','3V3'],['$1N411','3V3']]]);
  assert.equal(r.match.renamed.length,1);assert.equal(r.match.changes.length,0);
  assert.equal(r.match.renamed[0].sch,'$1N301');assert.equal(r.match.renamed[0].pcb,'$1N411');
  assert.deepEqual(r.match.renamed[0].pins,[['LED1','2'],['R1','1']]);
  assert.equal(r.match.differences.length,2);assert.equal(r.state,'review');assert.equal(r.fix,null);
});
test('分叉网络只变一个末端时，给出可复查的一对引脚，并定位在哪两份数据之间',()=>{
  const r=check([['A',['TX']],['B',['TX']],['C',['TX'],['RX']],['D',['RX']]]);
  assert.equal(r.match.renamed.length,0);
  const [split,merge]=r.match.changes;
  assert.deepEqual(r.match.changes.map(x=>[x.from,x.to,x.kind]),[['sch','pcb','split'],['sch','pcb','merge']]);
  assert.deepEqual(split.pair,[['A','1'],['C','1']]);assert.deepEqual(split.before,['TX','TX']);assert.deepEqual(split.after,['TX','RX']);
  assert.deepEqual(merge.pair,[['C','1'],['D','1']]);
});
test('两根匿名线互换端点、以及只改焊盘都不能当作单纯改名',()=>{
  const q=board([['J1',['$A','$B']],['P1',['$A','$B'],['$A','$B'],['$B','$A']]]);
  const r=analyze(q);
  assert.equal(r.match.renamed.length,0);assert.equal(r.match.changes.length,4);
  assert.ok(r.match.changes.every(x=>x.from==='pcb'&&x.to==='pad'));
  assert.ok(r.match.changes.every(x=>x.pair.some(p=>p[0]==='J1')));
});
test('同名电源、单脚网和缺失脚不隐去，断线不能被归为三处都空',()=>{
  const r=check([['J1',['3V3','X','P',''],['5V','Y','','']],['U1',['3V3','P'],['5V','P'],['5V']]]);
  assert.deepEqual(r.match.renamed.map(v=>v.sch),['3V3']);
  assert.equal(r.match.open.length,1);assert.equal(r.match.unresolved.length,3);
  assert.equal(r.match.renamed[0].automatic,false);assert.equal(r.state,'review');
});
test('不拼接位号和脚号当键，不将重复脚合并为合法网络',()=>{
  const q=board([['__proto__',['0','1']],['Q.1',['0','1']]]);
  q.sch[0].pins.push(['1','1']);
  const a=analyze(q);
  assert.ok(a.match.errors.length);assert.equal(a.fix,null);assert.equal(a.match.renamed.length,0);
});


test('多焊盘同号同网只报告一次，同号异网不得拿最后一条充当一致',()=>{
  const q=board([['J2',['GND']],['J3',['GND']]]);
  q.parts[0].pads.push(['1','GND',9,11],['1','GND',18,22]);
  const a=analyze(q);
  assert.equal(a.match.errors.length,1);assert.equal(a.match.matched,2);
  assert.match(a.match.errors[0],/3 个同号焊盘/);
  q.parts[0].pads[1][1]='VCC';
  const b=analyze(q);
  assert.equal(b.match.matched,1);
  assert.match(b.match.errors[0],/不同网络/);
  assert.equal(b.fix,null);
});
test('明确的零欧元件不作为一般电阻或属性冲突处理',()=>{
  const q=board([['R12',['A','B']]]);
  q.sch[0].value=q.pcb[0].value='0Ω';
  const a=analyze(q);
  assert.equal(a.resistors.length,0);assert.doesNotMatch(a.match.errors.join(),/冲突/);
  assert.match(a.match.errors.join(),/零欧/);
});
test('大工程上有无焊盘读数的 PCB 对象时保留其他证据，禁止修复',async()=>{
  const {probe}=await import('../src/checkup/probe.mjs');
  const list=Array.from({length:151},(_,i)=>({props:{Designator:'J'+i,Value:'','Supplier Part':'TEST'},pinInfoMap:{'1':{net:'GND'}}}));
  const t=async()=>true,ok=async()=>({ok:true}),netlist={getNetlist:async()=>JSON.stringify({components:list})};
  const eda={dmt_EditorControl:{openDocument:t,waitForDocumentReady:t,activateDocument:t},
    dmt_Project:{waitForReady:t},dmt_Board:{getAllBoardsInfo:async()=>[{schematic:{page:[{uuid:'S'}]},pcb:{uuid:'B'}}]},
    sch_Document:{waitForAllDocsConsistent:ok},sch_Netlist:netlist,sch_PrimitiveComponent:{getAll:async()=>[]},sch_Drc:{check:async()=>[]},
    pcb_Net:netlist,pcb_Drc:{checkDetailed:async()=>({state:'passed',totalCount:0,failedItems:0})},
    pcb_Document:{getRatlines:async()=>({total:0})},
    pcb_PrimitiveComponent:{getAll:async()=>list.map(({props},i)=>({getState_Designator:()=>props.Designator,getState_PrimitiveId:()=>i,getState_SupplierId:()=>'TEST'})),
      getAllPinsByPrimitiveId:async i=>i===6?undefined:[{getState_PadNumber:()=>1,getState_Net:()=>'GND',getState_X:()=>i,getState_Y:()=>12}]},
    pcb_PrimitiveLine:{getAll:async()=>[]}};
  const q=await probe(eda,{action:'observe'}),a=analyze(q);
  assert.equal(q.parts.length,151);assert.equal(a.match.matched,150);
  assert.match(a.match.errors.join(),/J6.*焊盘/);
  assert.equal(a.fix,null);assert.equal(a.state,'review');
});

test('两端网络互换时能直接说出同一引脚在两边分别连到哪',()=>{
  const {match:m}=check([['H1',['RX','TX'],['TX','RX']],['U1',['TX','RX']]]);
  assert.deepEqual(m.changes.filter(x=>x.peer).map(x=>x.peer),[
    {pin:['U1','2'],net:'RX',before:['H1','1'],after:['H1','2']},
    {pin:['U1','1'],net:'TX',before:['H1','2'],after:['H1','1']}
  ]);
  assert.equal(m.changes.length,4);
});

test('有第三个端点或缺资料时不猜测唯一另一端',()=>{
  for(const rows of [
    [['A',['X']],['B',['X'],['Y']],['C',['Z'],['X']],['D',['Z'],['X']]],
    [['A',['X']],['B',['X'],['Y']],['C',[''],['X']]],
    [['A',['X']],['B',['X'],['Y']],['C',['X'],['Y']],['D',['Z'],['X']]]
  ])assert.ok(check(rows).match.changes.every(x=>!x.peer));
});
