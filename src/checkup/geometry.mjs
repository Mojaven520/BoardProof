import {createHash} from 'node:crypto';

// Folder format 4.1.128. Read the PCB document only (not the embedded
// footprints). A deleted record has an empty payload. Fail closed on new types.
const permitted=new Set(('META PRIMITIVE CANVAS LAYER LAYER_PHYS ACTIVE_LAYER RULE_TEMPLATE RULE RULE_SELECTOR SILK_OPTS D3_ATTRIBUTE PREFERENCE PANELIZE NET PAD_NET COMPONENT ATTR POLY LINE STRING').split(' '));
function canonical(_,value){
  if(!value||Array.isArray(value)||typeof value!=='object')return value;
  return Object.fromEntries(Object.keys(value).sort().map(k=>[k,value[k]]));
}
export function geometryOf(data){
  const labels=new Map();
  const issues=new Set(),entries=new Map(),refs=new Map(),components=[],protectedRows=[],lines=[];
  let pcb=false,count=0;
  for(const row of data.toString().split(/\r?\n/)){
    if(!row.trim())continue;
    try{
      const cut=row.indexOf('||');
      if(cut<0)throw Error();
      const {type,id}=JSON.parse(row.slice(0,cut));
      const raw=row.slice(cut+2).replace(/\|$/,'');
      if(type==='DOCHEAD'){
        pcb=JSON.parse(raw).docType==='PCB';
        if(pcb)count++;
        continue;
      }
      if(!pcb)continue;
      if(typeof type!=='string'||!id)throw Error();
      const key=JSON.stringify([type,id]);
      if(!raw){entries.delete(key);continue}
      if(entries.has(key))issues.add('duplicate');
      entries.set(key,[type,id,JSON.parse(raw)]);
    }catch{issues.add('unparsed')}
  }
  if(count!==1)issues.add('document');
  let outlines=0;
  for(const [type,id,d] of entries.values()){
    if(!d||!permitted.has(type)){issues.add(type);continue}
    if(type==='POLY'){
      if(d.layerId!==11||++outlines!==1||d.netName)issues.add(type);
    }
    if(type==='LINE'){
      const line=[d.netName,d.layerId,d.startX,d.startY,d.endX,d.endY,d.width];
      if(d.layerId!==1||!d.netName||!line.slice(1).every(Number.isFinite)||!(d.width>0))issues.add(type);
      lines.push(JSON.stringify(line));
    }
    if(type==='STRING'&&d.layerId!==3)issues.add(type);
    if(type==='ATTR'&&d.key==='Designator'){
      if(!d.parentId||!d.value||refs.has(d.parentId))issues.add('designator');
      refs.set(d.parentId,d.value);
    }
    if(type==='COMPONENT'){
      if(d.layerId!==1||typeof d.locked!=='boolean'||![d.x,d.y,d.angle].every(Number.isFinite))issues.add('placement');
      components.push([id,d]);
    }
    // Net assignments are checked by the reread. Group label positions by
    // their owner so the rotating LED is the only allowed exception.
    const fixed={...d};
    if(type==='PAD_NET')delete fixed.padNet;
    if(type==='COMPONENT')delete fixed.angle;
    if(type==='ATTR'){
      if(d.layerId!==3)issues.add('attribute-layer');
      if(!labels.has(d.parentId))labels.set(d.parentId,[]);
      labels.get(d.parentId).push(JSON.stringify([id,d.x,d.y,d.angle]));
      delete fixed.x;delete fixed.y;delete fixed.angle;
    }
    protectedRows.push(JSON.stringify([type,id,fixed],canonical));
  }
  const hash=rows=>createHash('sha256').update(JSON.stringify(rows.sort())).digest('hex');
  for(const id of labels.keys())if(!components.some(([owner])=>id===owner))issues.add('attribute-owner');
  const placement=components.map(([id,d])=>({ref:refs.get(id)||'',angle:d.angle,locked:d.locked,layer:d.layerId,x:d.x,y:d.y,
    labelsHash:hash(labels.get(id)??[])}))
    .sort((a,b)=>String(a.ref).localeCompare(String(b.ref)));
  if(placement.some(c=>!c.ref)||new Set(placement.map(p=>p.ref)).size!==placement.length)issues.add('designator');
  if(outlines!==1)issues.add('outline');
  return {issues:[...issues].sort(),placement,protectedHash:hash(protectedRows),linesHash:hash(lines)};
}

export function repairScope(q,target){
  const g=q.geometry;
  if(!Array.isArray(q.outline)||q.outline.length!==4||!q.outline.every(Number.isFinite)||
    q.outline[2]<=q.outline[0]||q.outline[3]<=q.outline[1])return '无法确认单一矩形板框';
  if(!Array.isArray(g?.issues)||g.issues.length||!g.protectedHash)return 'PCB 含未覆盖的图元或缺少几何记录';
  if(g.placement?.length!==q.parts.length||q.parts.some(p=>!g.placement.some(c=>c.ref===p.ref&&c.layer===1&&c.labelsHash&&typeof c.locked==='boolean')))
    return '元件所在层或锁定状态未核对';
  const led=g.placement.find(c=>c.ref===target);
  if(!led||led.locked||![0,90,180,270].includes(led.angle))return '目标器件已锁定或角度不受支持';
  const lines=q.tracks.map(t=>JSON.stringify(t)).sort();
  if(g.linesHash!==createHash('sha256').update(JSON.stringify(lines)).digest('hex'))return '文件走线和 EDA 读数不一致';
  return null;
}
