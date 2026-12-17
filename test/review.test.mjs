import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { review } from '../src/review.mjs';

const dir=fileURLToPath(new URL('../docs/',import.meta.url));
const load=name=>JSON.parse(readFileSync(join(dir,'runs',name+'.json')));
test('对比页内嵌本次的四张原图，能区分正常版和反接副本',()=>{
  const html=review(dir,load('demo'));
  const pictures=Array.from(html.matchAll(/src="data:image\/png;base64,([^"]+)"/g),m=>m[1]);
  assert.equal(pictures.length,4);
  for(const name of ['LED-A','LED-B']) for (const type of ['pcb','schematic']) {
    const png=readFileSync(join(dir,'views',name,type+'.png'));
    assert.ok(pictures.includes(png.toString('base64')));
  }
  assert.match(html,/11 \/ 11/);
  assert.match(html,/反接副本<\/td><td>GND<\/td><td>LED_B/);
  assert.match(html,/交付版<\/td><td>LED_B<\/td><td>GND/);
  assert.doesNotMatch(html,/{{|<script/);
});
test('对比页采用实测的 R2 选型和反接 DRC 数量，检查失败时不出成功页',()=>{
  const report=load('demo');
  report.boards['LED-B']=load('low').boards['LED-B'];
  report.fault.observed.errors.push(['simulated','warning']);
  const html=review(dir,report);
  assert.match(html,/R2 为 5\.1 kΩ/);
  assert.match(html,/LED_B<\/td><td>1 项/);
  report.success=false;
  assert.throws(()=>review(dir,report),/通过检查/);
  assert.throws(()=>review(dir,load('wrong')),/通过检查/);
});
