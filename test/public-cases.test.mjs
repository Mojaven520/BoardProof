import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { netGroups } from '../src/checkup/netGroups.mjs';
import { replay, selectedNets } from './connectionReplay.mjs';

const data=JSON.parse(fs.readFileSync(new URL('./data/public-cases.json',import.meta.url)));
test('五份现场摘要只记录可确认的判断和可追溯的来源',()=>{
  assert.deepEqual(data.samples.map(s=>s.id),['mini','stm','link','weather','badge']);
  for(const s of data.samples){
    assert.match(s.commit,/^[a-f0-9]{40}$/);
    assert.match(s.sourceSHA256,/^[a-f0-9]{64}$/);
    assert.match(s.repository,/^[\w.-]+\/[\w.-]+$/);
    assert.ok(s.sourcePath.endsWith('.eprj3'));
    assert.equal(s.state,'review');
    assert.equal(s.scope,'partial');
    assert.equal(s.fix,null);
    assert.equal(s.connectionChanges,0);
    assert.equal(s.totalPins,s.matchedPins+s.openPins+s.renamedPins+s.unresolvedPins);
  }
  assert.equal(data.samples.filter(s=>s.drc==='passed').length,2);
  assert.equal(data.samples.find(s=>s.id==='stm').renamedGroups,9);
  assert.equal(data.samples.find(s=>s.id==='badge').parts,294);
});

// Recreate only the two selected nets. These four-terminal fixtures test the
// analyzer; they cannot reproduce the field counts or run an editor DRC.
for(const s of data.samples)test(s.id+' · 原样、改名、拆开、合并、互换、仅改焊盘',()=>{
  const parts=new Map();
  for(const [net,ps] of s.nets)for(const [ref,id] of ps){
    if(!parts.has(ref))parts.set(ref,{ref,code:'TEST',pins:[]});
    parts.get(ref).pins.push([id,net]);
  }
  const sch=[...parts.values()];
  const q={sch,pcb:structuredClone(sch),tracks:[],schErrors:[],
    drc:{state:'unavailable',rules:[]},
    parts:sch.map(({ref,code,pins},i)=>({ref,code,pads:pins.map(([id,n],j)=>[id,n,i,j])}))};
  assert.deepEqual(selectedNets(q),s.nets);
  const original=structuredClone(q),results=replay(q);
  assert.deepEqual(results.map(r=>r.changes.length),[0,0,1,1,4,2]);
  assert.deepEqual(results.map(r=>r.extraRenames),[0,1,0,0,0,0]);
  assert.deepEqual(results[4].changes.map(c=>c.kind).sort(),['merge','merge','split','split']);
  assert.ok(results[5].changes.every(c=>c.from==='pcb'&&c.to==='pad'));
  assert.deepEqual(original,q);
});

test('三次 EDA 独立读数，两个同样的同步提示对应不同的端点关系',()=>{
  const {versions}=JSON.parse(fs.readFileSync(new URL('./data/serial-replay.json',import.meta.url)));
  const [base,rename,swap]=versions;
  assert.equal(base.sourceSHA256,data.samples[0].sourceSHA256);
  assert.equal(new Set(versions.map(v=>v.sourceSHA256)).size,3);
  assert.deepEqual(rename.drc,swap.drc);
  assert.deepEqual(rename.drc.rules,[['Import Changes','Netlist Error']]);
  assert.deepEqual(versions.map(v=>v.renamed),[0,1,0]);
  assert.deepEqual(versions.map(v=>v.changes),[0,0,4]);
  for(const v of versions){
    assert.ok(v.terminals.every((p,i)=>p.pcb===base.terminals[i].pcb&&p.pcb===p.pad));
    const m=netGroups(v.terminals);
    assert.equal(m.renamed.length,v.renamed);
    assert.equal(m.changes.length,v.changes);
    const peers=m.changes.flatMap(c=>c.peer?[c.peer]:[]);
    const ordered=xs=>xs.slice().sort((x,y)=>x.net.localeCompare(y.net));
    assert.deepEqual(ordered(peers),ordered(v.peers));
  }
  assert.deepEqual(swap.peers.find(p=>p.net==='TXD'),{
    pin:['U1','2'],net:'TXD',before:['H1','5'],after:['H1','4']
  });
});
