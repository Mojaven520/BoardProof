import assert from 'node:assert/strict';
import {analyze} from '../src/checkup/analyze.mjs';

const key=JSON.stringify;
const fields={sch:'sch',pcb:'pcb',pad:'parts'};
const netAt=(q,field,p)=>q[fields[field]].find(x=>x.ref===p[0])[field==='pad'?'pads':'pins'].find(v=>v[0]===p[1]);
const fresh='$1N999909';

// Each test uses only terminals with unambiguous single entries on all sides.
function lists(q){
  const indexes={};
  for(const [field,k] of Object.entries(fields)){
    const map=indexes[field]=new Map();
    for(const part of q[k])for(const [id,n] of part.pins??part.pads){
      const token=key([part.ref,id]);
      if(!map.has(token))map.set(token,[]);
      map.get(token).push(n);
    }
  }
  return indexes;
}
export function selectedNets(q){
  const index=lists(q);
  const groups=new Map();
  for(const [token,[n]] of index.sch){
    if(!n)continue;
    if(!groups.has(n))groups.set(n,[]);
    groups.get(n).push(token);
  }
  const picked=[];
  for(const [name,ts] of groups){
    if(ts.length!==2)continue;
    const pins=ts.map(t=>JSON.parse(t)).sort((a,b)=>a[0]<b[0]?-1:a[0]>b[0]?1:0);
    if(pins[0][0]===pins[1][0])continue;
    if(!Object.values(index).every(m=>ts.every(t=>m.get(t)?.length===1&&m.get(t)[0]===name)
      &&[...m.values()].flat().filter(n=>n===name).length===2))continue;
    picked.push([name,pins]);
    if(picked.length===2)break;
  }
  assert.equal(picked.length,2);
  assert.ok(Object.values(index).every(m=>![...m.values()].flat().includes(fresh)));
  return picked;
}

// Independent oracle: compare every eligible pair directly. The application
// instead partitions rows by net and emits one witness per changed group.
function confirmPairs(q,changes){
  const index=lists(q);
  const group=(from,to,kind,before,after)=>key([from,to,kind,kind==='split'?before[0]:after[0]]);
  let different=0;
  const expected=new Set();
  for(const [from,to] of [['sch','pcb'],['pcb','pad']]){
    const pairs=[];
    for(const [token,aa] of index[from]){
      const bb=index[to].get(token);
      if(aa.length!==1||bb?.length!==1||!aa[0]?.trim()||!bb[0]?.trim())continue;
      pairs.push([aa[0],bb[0]]);
    }
    for(let i=0;i<pairs.length;i++)for(let j=i+1;j<pairs.length;j++){
      const [a,b]=pairs[i],[c,d]=pairs[j];
      if((a===c)===(b===d))continue;
      different++;
      expected.add(group(from,to,a===c?'split':'merge',[a,c],[b,d]));
    }
  }
  for(const {from,to,kind,pair,before,after} of changes){
    assert.equal(pair.length,2);
    assert.deepEqual(pair.map(p=>index[from].get(key(p))),before.map(n=>[n]));
    assert.deepEqual(pair.map(p=>index[to].get(key(p))),after.map(n=>[n]));
    assert.ok([...before,...after].every(n=>n?.trim()));
    assert.equal(before[0]===before[1],kind==='split');
    assert.equal(after[0]===after[1],kind==='merge');
    assert.ok(expected.delete(group(from,to,kind,before,after)),'unexpected or duplicate witness');
  }
  assert.equal(expected.size,0,'missing witness');
  return different;
}

export function replay(input,baseline){
  const nets=selectedNets(input),[[a,[left,right]],[b,[,other]]]=nets;
  const controls=[
    ['A',[]],['B',[[left,fresh],[right,fresh]]],['C',[[right,fresh]]],
    ['D',nets[1][1].map(p=>[p,a])],['E',[[right,b],[other,a]]],['F',[[right,b]]]
  ];
  const original=analyze(input).match;
  assert.equal(original.changes.length,0);
  return controls.map(([channel,edits])=>{
    const q=structuredClone(input);
    for(const [p,n] of edits){
      if(channel!=='F')netAt(q,'pcb',p)[1]=n;
      netAt(q,'pad',p)[1]=n;
    }
    // Never attribute the pre-edit editor result to an offline perturbation.
    if(edits.length)q.drc={state:'unavailable',rules:[]};
    const {match,fix,state}=analyze(q);
    assert.equal(fix,null);
    assert.notEqual(state,'checked');
    const changedPairs=confirmPairs(q,match.changes);
    const extraRenames=match.renamed.length-original.renamed.length;
    assert.equal(extraRenames,Number(channel==='B'));
    if(channel==='B'){
      const r=match.renamed.find(g=>g.sch===a);
      assert.equal(r.pcb,fresh);assert.equal(r.pad,fresh);
      assert.deepEqual(new Set(r.pins.map(p=>key(p))),new Set([left,right].map(p=>key(p))));
    }
    assert.equal(changedPairs>0,!['A','B'].includes(channel));
    const terminals=nets.flatMap(([,ps])=>ps.map(pin=>({pin,...Object.fromEntries(
      Object.keys(fields).map(f=>[f,netAt(q,f,pin)[1]]))})));
    const legacy=baseline?.(q);
    return {channel,extraRenames,changedPairs,changes:match.changes,terminals,
      ...(legacy?{legacyDifferences:legacy.match.differences.length}:{})};
  });
}
