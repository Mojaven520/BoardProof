// Rebuild the DC equations from observed terminals. Treat a closed contact as
// an ideal wire and reject floating nodes or a short between supply rails.
function solve(resistors,contacts,hi,lo,adc) {
  const parent=new Map();
  function root(s){while(parent.has(s))s=parent.get(s);return s}
  for(const [a,b] of contacts) if(root(a)!==root(b)) parent.set(root(a),root(b));
  const fixed=new Map([[root(hi),3300],[root(lo),0]]);
  if(fixed.size<2)throw Error('按键组合会短接电源和地');
  const nodes=[...new Set([adc,...resistors.flatMap(([a,b])=>[a,b])].map(root))].filter(x=>!fixed.has(x));
  const n=nodes.length,M=nodes.map(()=>Array(n+1).fill(0));
  function add(a,b,g){
    if(a===b||fixed.has(a))return;
    const row=M[nodes.indexOf(a)];
    row[nodes.indexOf(a)]+=g;
    if(fixed.has(b))row[n]+=g*fixed.get(b);
    else row[nodes.indexOf(b)]-=g;
  }
  for(const [a,b,r] of resistors){
    add(root(a),root(b),1/r);
    add(root(b),root(a),1/r);
  }
  for(let j=0;j<n;j++){
    const v=M[j][j];
    if(!(v>1e-12))throw Error('存在悬空节点');
    for(let c=j;c<=n;c++)M[j][c]/=v;
    for(let i=0;i<n;i++){
      if(i===j)continue;
      const f=M[i][j];
      for(let c=j;c<=n;c++)M[i][c]-=f*M[j][c];
    }
  }
  return fixed.get(root(adc))??M[nodes.indexOf(root(adc))][n];
}
// This is a cross-board scenario for fixed decoding thresholds, not an ADC
// specification. For a single board, different keys share the same resistors.
function uncertainty(resistors,keys,combos,hi,lo,adc){
  const tolerance=.01;
  if(resistors.length>8)return {tolerance,assessed:false,reason:'超过 8 颗电阻，未枚举误差组合'};
  const ranges=combos.map(c=>({mask:c.mask,min:Infinity,max:-Infinity}));
  for(let i=0;i<2**resistors.length;i++){
    const corner=resistors.map(([a,b,r],j)=>[a,b,r*(1+((i>>j)&1?1:-1)*tolerance)]);
    for(const entry of ranges){
      const mv=solve(corner,keys.filter((_,j)=>entry.mask&(1<<j)),hi,lo,adc);
      entry.min=Math.min(entry.min,mv);
      entry.max=Math.max(entry.max,mv);
    }
  }
  let worst=null;
  for(const u of ranges)for(const v of ranges){
    if(v.mask<=u.mask)continue;
    const separation=Math.max(u.min,v.min)-Math.min(u.max,v.max);
    if(!worst||separation<worst.separation)worst={first:u.mask,second:v.mask,separation};
  }
  return {tolerance,assessed:true,corners:2**resistors.length,ranges,overlap:worst.separation<=0,worst};
}
export function keyModel(parts,ohms) {
  const jack=parts.filter(p=>p.code==='C49257'),keys=parts.filter(p=>p.code==='C71845');
  const rs=parts.filter(p=>ohms(p)),caps=parts.filter(p=>/^C\d+$/i.test(p.ref)&&
    /^(?:\d+(?:\.\d+)?|\.\d+)\s*(?:p|n|u|µ|μ)?F$/.test(p.value||'')&&parseFloat(p.value)>0);
  if(jack.length!==1||!keys.length||keys.length>6||!rs.length||parts.length!==1+keys.length+rs.length+caps.length)return null;
  const pair=p=>[p.pins[0][1],p.pins[1][1]];
  if(parts.some(p=>p.pins.map(x=>x[0]).join(',')!==(p===jack[0]?'1,2,3':'1,2')))return null;
  const hi='VCC_3V3',lo='GND',adc='KEY_ADC';
  const nets=jack[0].pins.map(p=>p[1]);
  if(![hi,adc,lo].every(n=>nets.includes(n))||caps.some(c=>{
    const nets=pair(c);
    return !nets.includes(lo)||!(nets.includes(adc)||nets.includes(hi));
  }))return null;
  const resistors=rs.map(p=>[...pair(p),ohms(p)]);
  const combos=[];
  for(let mask=0;mask<2**keys.length;mask++){
    const down=keys.filter((p,i)=>mask&(1<<i));
    try{
      const mv=solve(resistors,down.map(pair),hi,lo,adc);
      combos.push({mask,down:down.map(x=>x.ref),mv:Math.round(mv*1000)/1000});
    }catch(e){return {problem:e.message,down:down.map(x=>x.ref),basis:'netlist-only'}}
  }
  const nearest=combos.map(c=>{
    const d=combos.filter(x=>x!==c).sort((a,b)=>Math.abs(a.mv-c.mv)-Math.abs(b.mv-c.mv))[0];
    return {...c,other:d.mask,gap:+Math.abs(d.mv-c.mv).toFixed(3)};
  });
  return {jack:jack[0].ref,adcPin:jack[0].pins.find(p=>p[1]===adc)[0],basis:'netlist-only',
    dcOpen:caps.map(p=>p.ref),keys:keys.map(x=>x.ref),combos:nearest,
    uncertainty:uncertainty(resistors,keys.map(pair),combos,hi,lo,adc),
    closest:nearest.reduce((a,b)=>a.gap<=b.gap?a:b).mask};
}
