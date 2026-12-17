import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { auditBoard, auditPins, compare, covered, requirements } from '../src/audit.mjs';

const { A, B, reversed } = JSON.parse(readFileSync(new URL('./data/led.json', import.meta.url)));
const one = requirements(1), two = requirements(2);

test('A · 单灯板的原理图与 PCB 满足 6 个引脚要求', () => {
  assert.deepEqual(auditBoard(A, one), []);
  assert.equal(one.length, 3);
});
test('B · 新增独立支路，地线被拆段，11 条原路径仍完整', () => {
  assert.deepEqual(auditBoard(B, two), []);
  assert.deepEqual(compare(A.pcb,B.pcb), { kept: 11, total: 11, issues: [] });
});
test('D2 反接 · DRC 为零，两脚仍要分别报告预期网络和实际网络', () => {
  assert.deepEqual(reversed.errors, []);
  const issues = auditPins(reversed.pins,two);
  assert.deepEqual(issues.map(i=>[i.ref,i.pin,i.expected,i.actual]),
    [['D2',1,'LED_B','GND'], ['D2',2,'GND','LED_B']]);
});
for (const [description, change, code] of [
  ['移动排针',p=>p.parts.find(x=>x[0]==='J1')[2]++, 'PART_CHANGED'],
  ['解除锁定',p=>p.parts.find(x=>x[0]==='J1')[5]=false,'PART_CHANGED'],
  ['更改板框',p=>p.outline[0][1][0]++, 'OUTLINE_CHANGED'],
  ['移除原地线的一半',p=>p.top=p.top.filter(l=>!(l[1]===810 && l[2]===380)), 'TRACK_CHANGED'],
  ['线宽变化',p=>p.top[0][5]++, 'TRACK_CHANGED'],
  ['同一位置改用别的网',p=>p.top[0][0]='OTHER','TRACK_CHANGED']
]) test(description,()=>{
  const pcb=structuredClone(B.pcb);
  change(pcb);
  assert.ok(compare(A.pcb,pcb).issues.some(i=>i.code===code));
});
test('同层斜线可以反向和分段，但不能有缺口、错网或平移',()=>{
  const l=['VIN',0,0,10,10,12], r=['VIN',10,10,5,5,12];
  assert.ok(covered(l,[r,['VIN',0,0,5,5,12]]));
  for(const a of [['VIN',0,0,4,4,12],['VIN',0,1,5,6,12],['GND',0,0,5,5,12]])assert.ok(!covered(l,[r,a]));
});
test('漏件、多件、错料、重复位号和遗漏的检查均不能通过',()=>{
  for(const edit of [
    b=>b.sch.pins.pop(), b=>b.sch.pins.push(['J2','C3202445','VIN','GND']),
    b=>b.pcb.pins[0][1]='C25804', b=>b.pcb.parts[1][0]=b.pcb.parts[0][0],
    b=>b.pcb.drc='failed', b=>delete b.pcb.unrouted, b=>b.pcb.failedItems++,
    b=>b.sch.errors.push(['warn','test']), b=>b.pcb.outline=[], b=>b.pcb.top=[]
  ]) {
    const b=structuredClone(B);
    edit(b);
    assert.ok(auditBoard(b,two).length);
  }
});
test('调暗第二路时应按新选型检查，不接受照搬原电阻',()=>{
  assert.ok(auditBoard(B,requirements(2,5100)).some(i=>i.ref==='R2'&&i.code==='PART_NUMBER'));
  assert.throws(()=>requirements(3));
  assert.throws(()=>requirements(2,42));
});
