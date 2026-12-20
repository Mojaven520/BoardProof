// This function also runs in the standalone report. Never infer conduction
// from a net name if the observed copper cannot be followed end to end.
export function benchModel(read,analysis){
  const pcb=analysis.pcb,parts=read.parts,tracks=read.tracks;
  const keys=analysis.keys?.combos?analysis.keys:null;
  if(!parts.length||!tracks.length||analysis.match.errors.length||analysis.match.open?.length||
    !read.drc||read.drc.unrouted!==0||read.drc.failed!==0||read.schErrors.length||
    tracks.some(t=>!(t[6]>0)||(t[1]!==1&&!(keys&&t[1]===2))||!t.slice(2).every(Number.isFinite))||
    parts.some(p=>!p.pads.length||p.pads.some(pad=>!pad.slice(2).every(Number.isFinite))))return null;
  // A missing segment must not animate a disconnected board. Layer
  // transitions here are limited to known through-hole terminal centres.
  // This screens the drawing; the DC result always remains netlist-only.
  if(keys&&analysis.drcOK){
    if(keys.dcOpen?.length)return null; // the renderer has no capacitor body
    const nets=new Map();
    for(const part of parts)for(const [,name,x,y] of part.pads){
      if(!nets.has(name))nets.set(name,[]);
      nets.get(name).push({x,y,through:['C49257','C71845'].includes(part.code)});
    }
    for(const [net,points] of nets){
      const edges=new Map();
      const connect=(a,b)=>{
        if(!edges.has(a))edges.set(a,[]);
        if(!edges.has(b))edges.set(b,[]);
        edges.get(a).push(b);edges.get(b).push(a);
      };
      for(const [n,l,x,y,u,v] of tracks)if(net===n)connect([l,x,y].join(),[l,u,v].join());
      for(const {x,y,through} of points)if(through)connect([1,x,y].join(),[2,x,y].join());
      const ends=points.map(p=>[1,p.x,p.y].join());
      const seen=new Set([ends[0]]);
      for(const v of seen)for(const other of edges.get(v)||[])seen.add(other);
      if(ends.length<2||ends.some(v=>!seen.has(v)))return null;
    }
    return {keys};
  }
  if(!pcb?.complete||!analysis.sch?.complete||pcb.leds.length>6||pcb.leds.some(l=>l.high||l.fromValue))return null;
  const onlyImport=analysis.fix?.pcb===false&&read.drc.count===1&&read.drc.rules?.length===1&&read.drc.rules[0][0]==='Import Changes';
  if(!analysis.drcOK&&!onlyImport)return null;
  if(analysis.match.differences.length&&analysis.fix?.pcb!==false)return null;
  const part=ref=>parts.find(p=>p.ref===ref);
  const pad=(ref,n)=>part(ref)?.pads.find(p=>p[1]===n)?.slice(2);
  const id=xy=>xy.join(',');
  function path(net,start,end){
    if(!start||!end||id(start)===id(end))return null;
    const adjacency=new Map();
    function link(a,b){
      const k=id(a);
      if(!adjacency.has(k))adjacency.set(k,[]);
      adjacency.get(k).push(b);
    }
    for(const t of tracks)if(t[0]===net){
      const a=t.slice(2,4),b=t.slice(4,6);
      link(a,b);link(b,a);
    }
    const visited=new Map([[id(start),null]]),todo=[start];
    for(let j=0;j<todo.length;j++){
      const p=todo[j];
      if(id(p)===id(end)){
        const route=[];
        for(let x=p;x;x=visited.get(id(x)))route.unshift(x);
        return route;
      }
      for(const next of adjacency.get(id(p))||[]){
        if(visited.has(id(next)))continue;
        visited.set(id(next),p);
        todo.push(next);
      }
    }
    return null;
  }
  const leds=pcb.leds.map(l=>{
    const supply=path(pcb.hi,pad(pcb.jack,pcb.hi),pad(l.resistor,pcb.hi));
    const mid=path(l.mid,pad(l.resistor,l.mid),pad(l.ref,l.mid));
    const ground=path(pcb.lo,pad(l.ref,pcb.lo),pad(pcb.jack,pcb.lo));
    if(!supply||!mid||!ground||!(l.ohms>0))return null;
    return {...l,route:[supply,mid,ground]};
  });
  if(!leds.length||leds.some(l=>!l))return null;
  return {leds,voltage:pcb.hi.includes('3V3')?3.3:5};
}
export function predictLight(lamp,volts,vf=2,ohms=lamp.ohms){
  const forward=lamp.state==='forward';
  return forward&&ohms>0&&volts>vf?(volts-vf)*1000/ohms:0;
}

// Fixed-Vf, steady state, no leakage or reverse breakdown. Each isolated
// branch is solved independently. The meter reads red minus black.
export function meterReading(model,pcb,parts,ref,volts,vf,flipped=false,res={}){
  if(!model?.leds||!Number.isFinite(volts)||!Number.isFinite(vf)||volts<0||vf<=0)return null;
  const led=model.leds.find(l=>l.ref===ref||l.resistor===ref);
  const component=parts.find(p=>p.ref===ref);
  if(!component||component.pads.length!==2)return null;
  const potentials=new Map([[pcb.hi,volts],[pcb.lo,0]]);
  let mode;
  if(led){
    const resistance=Object.hasOwn(res,led.resistor)?res[led.resistor]:led.ohms;
    if(!Number.isFinite(resistance)||resistance<=0)return null;
    const amps=predictLight(led,volts,vf,resistance)/1000;
    potentials.set(led.mid,volts-amps*resistance);
    mode=ref===led.ref?'lamp':'resistor';
  }else if(ref===pcb.jack)mode='input';
  else return null;
  // Orient the resistor from the supply side to the lamp and the LED from A to K.
  const pads=component.pads.slice();
  if(mode==='resistor'?pads[0][1]!==pcb.hi:pads[0][0]!=='1')pads.reverse();
  if(flipped)pads.reverse();
  const points=pads.map(([id,net,x,y])=>({id,net,x,y,volts:potentials.get(net)}));
  if(!points.every(p=>Number.isFinite(p.volts)))return null;
  const dv=points[0].volts-points[1].volts;
  return {points,mode,dv:Math.abs(dv)<1e-9?0:dv};
}
