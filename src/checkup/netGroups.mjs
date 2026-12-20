// Compare the partition of actual terminals, in addition to literal net names.
// Each terminal is one row shared by all three indexes. Never concatenate
// arbitrary designators with pad IDs, and never treat a blank as a common net.
const pin=r=>[r.ref,r.id];
const present=n=>typeof n==='string'&&n.trim()!=='';
const auto=n=>/^\$\d+N\d+$/.test(n);

export function netGroups(rows){
  const groups={sch:new Map(),pcb:new Map(),pad:new Map()};
  const open=[],differences=[],renamed=[],changes=[],renamedPins=new Set(),witnessed=new Set();
  const fields=Object.keys(groups);
  for(const r of rows){
    for(const key of fields){
      const n=r[key];
      if(!present(n))continue;
      const m=groups[key];
      if(!m.has(n))m.set(n,[]);
      m.get(n).push(r);
    }
    if(fields.every(k=>r[k]===''))open.push(r);
    else if(!present(r.sch)||r.sch!==r.pcb||r.pcb!==r.pad)differences.push(r);
  }
  for(const members of groups.sch.values()){
    const first=members[0];
    if(members.length<2||first.ambiguous||!present(first.pcb)||!present(first.pad))continue;
    if(first.sch===first.pcb&&first.pcb===first.pad)continue;
    // All rows were appended in the same order. Exact identity here
    // excludes extra pins, partial matches, swaps, splits and merges.
    const same=key=>{
      const other=groups[key].get(first[key]);
      return other?.length===members.length&&members.every((v,i)=>!v.ambiguous&&v===other[i]);
    };
    if(!same('pcb')||!same('pad'))continue;
    renamed.push({sch:first.sch,pcb:first.pcb,pad:first.pad,automatic:fields.every(k=>auto(first[k])),pins:members.map(pin)});
    for(const r of members)renamedPins.add(r);
  }
  // One witness pair per broken group, no quadratic expansion of power nets.
  function find(from,to,kind){
    const side=kind==='split'?from:to,other=side===from?to:from;
    for(const group of groups[side].values()){
      const byName=new Map();
      for(const r of group){
        if(r.ambiguous||!present(r[other]))continue;
        if(!byName.has(r[other]))byName.set(r[other],r);
      }
      if(byName.size<2)continue;
      const [l,r]=byName.values();
      const change={from,to,kind,pair:[pin(l),pin(r)],before:[l[from],r[from]],after:[l[to],r[to]],partitions:byName.size};
      // A stable endpoint on a two-terminal net can explain a split in
      // concrete terms. On a bus, a single peer would be misleading.
      if(kind==='split'&&group.length===2){
        const anchor=group.find(v=>v[from]===v[to]);
        const next=anchor&&groups[to].get(anchor[to]);
        if(next?.length===2&&next.every(v=>!v.ambiguous&&present(v[from]))){
          change.peer={pin:pin(anchor),net:anchor[from],
            before:pin(group.find(v=>v!==anchor)),after:pin(next.find(v=>v!==anchor))};
        }
      }
      changes.push(change);
      for(const v of group)if(!v.ambiguous&&present(v[other]))witnessed.add(v);
    }
  }
  for(const [from,to] of [['sch','pcb'],['pcb','pad']]){
    find(from,to,'split');find(from,to,'merge');
  }
  const unresolved=differences.filter(r=>!renamedPins.has(r)&&(!witnessed.has(r)||fields.some(k=>!present(r[k]))));
  return {open,differences,renamed,changes,unresolved};
}
