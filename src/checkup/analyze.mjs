import fs from 'node:fs';
import {isDeepStrictEqual as same} from 'node:util';
import {netGroups} from './netGroups.mjs';
import {keyModel} from './keys.mjs';
import {repairScope} from './geometry.mjs';
import {benchModel} from './benchModel.mjs';

const values=JSON.parse(fs.readFileSync(new URL('ohms.json',import.meta.url),'utf8'));
const known=code=>Object.hasOwn(values,code)?values[code]:null;
function resistance(value){
  const m=/^(\d+(?:\.\d+)?)\s*([kKM]?)\s*(?:Ω|Ω|[oO]hms?)$/.exec(String(value).trim());
  if(!m)return null;
  const n=Number(m[1])*(m[2]==='M'?1e6:m[2]?1e3:1);
  return Number.isFinite(n)&&n>0&&n<=1e9?n:null;
}
function properties(q,match){
  const byRef=new Map();
  for(const s of q.sch){
    const p=q.pcb.find(x=>x.ref===s.ref);
    const opts=[s.value,p?.value].filter(real).map(s=>s.trim());
    const numbers=opts.map(resistance);
    const mapped=known(s.code);
    const resistor=!!mapped||/^R\d+$/i.test(s.ref);
    const zero=resistor&&!mapped&&opts.length>0&&opts.every(v=>/^0+(?:\.0+)?\s*(?:Ω|Ω|[oO]hms?)$/.test(v));
    const mismatch=resistor?numbers.some(n=>!n||n!==(mapped||numbers[0])):new Set(opts).size>1;
    if(zero)match.errors.push(s.ref+' 为零欧元件，未计入分压或限流试算');
    else if(mismatch)match.errors.push(s.ref+' 元件值冲突或单位不明确，未使用该数值');
    byRef.set(s.ref,{value:mismatch?'':opts[0]||'',ohms:resistor&&!mismatch?(mapped||numbers[0]||null):null});
  }
  return {ohms:p=>byRef.get(p.ref)?.ohms??null,pcb:q.pcb.map(p=>({...p,value:byRef.get(p.ref)?.value||''}))};
}
const pin=(part,id)=>part?.pins.find(([n])=>n===id)?.[1];
const two=p=>p.pins.length===2&&pin(p,'1')&&pin(p,'2');
const real=x=>typeof x==='string'&&x.trim().length>0;
export const limits=[
  '只对照当前版本的器件、引脚、焊盘和 EDA 检查结果。走线图显示直线和焊盘中心。立体示意图仅展示顶层直线，元件外观、丝印和外接线为示意。',
  '功能判断限于已识别的指示灯支路或三针按键网络，阻值取料号表或带明确单位的元件值。请核对器件资料、供电和实际装配。',
  '没有打样或通电实测，按键试算中的 ±1% 仅为假设，未验证实际容差、采样噪声、温升、瞬态和生产工艺。'
];
function index(list,field,title,issues){
  const m=new Map();
  for(const p of list){
    if(!real(p.ref)||m.has(p.ref)){if(m.has(p.ref))m.get(p.ref).ambiguous=true;issues.push(title+'有空位号或重复位号 '+(p.ref??''));continue}
    if(!real(p.code))issues.push(title+' '+p.ref+' 缺少料号');
    if(!p[field].length)issues.push(title+' '+p.ref+(field==='pads'?' 未读到焊盘，请核对封装或非电气对象':' 未读到引脚'));
    const pins=new Map(),duplicates=new Map();
    let ambiguous=false;
    for(const [n,net,...xy] of p[field]){
      if(field==='pads'&&(xy.length!==2||!xy.every(Number.isFinite)))issues.push(p.ref+' 焊盘位置缺失');
      if(field==='pads'&&pins.has(n)){
        duplicates.set(n,(duplicates.get(n)||1)+1);
        if(pins.get(n)!==net){pins.set(n,null);ambiguous=true}
        continue;
      }
      if(!real(n)||pins.has(n)||(net!==''&&!real(net))){
        ambiguous=true;
        issues.push(title+' '+p.ref+' 引脚重复、缺失或网络名称无效 '+n);
      }
      pins.set(n,net);
    }
    for(const [n,count] of duplicates){
      const reason=pins.get(n)===null?'出现不同网络，停止自动判定':'按一个逻辑脚计数，请核对封装';
      issues.push(p.ref+'.'+n+' 有 '+count+' 个同号焊盘，'+reason);
    }
    m.set(p.ref,{code:p.code,pins,ambiguous});
  }
  return m;
}
function compare(q){
  const errors=[],rows=[];
  const lists=[index(q.sch,'pins','原理图',errors),index(q.pcb,'pins','PCB',errors),index(q.parts,'pads','焊盘',errors)];
  const refs=new Set(lists.flatMap(m=>[...m.keys()]));
  let total=0,matched=0;
  for(const ref of refs){
    const parts=lists.map(m=>m.get(ref));
    if(parts.some(p=>!p)) errors.push(ref+' 在原理图、PCB 网表或焊盘中缺失');
    else if(new Set(parts.map(p=>p.code)).size!==1)errors.push(ref+' 料号不一致');
    const ids=new Set(parts.flatMap(p=>p?[...p.pins.keys()]:[]));
    for(const id of ids){
      total++;
      const [sch,pcb,pad]=parts.map(p=>p?.pins.get(id)??null);
      if(real(sch)&&sch===pcb&&pcb===pad)matched++;
      const row={ref,id,sch,pcb,pad};
      if(parts.some(p=>p?.ambiguous))row.ambiguous=true;
      rows.push(row);
    }
  }
  if(!total)errors.push('缺少可核对的引脚');
  if(q.tracks.some(t=>t.length!==7||!t.slice(1).every(Number.isFinite))) errors.push('走线数据不完整');
  return {errors:[...new Set(errors)],...netGroups(rows),total,matched};
}
// A known two-pin supply header is a precondition. Never infer polarity from
// "D2", a hand-picked net, left/right, or a matching DRC result.
function lightModel(list,ohms){
  const headers=list.filter(p=>p.code==='C3202445');
  if(headers.length!==1||!two(headers[0]))return null;
  const jack=headers[0],hi=pin(jack,'1'),lo=pin(jack,'2');
  if(!['VIN','5V','+5V','3V3','VCC_3V3'].includes(hi)||lo!=='GND')return null;
  const bulbs=list.filter(p=>p.code==='C2286');
  if(!bulbs.length)return null;
  const leds=bulbs.map(p=>{
    const anode=pin(p,'1'),cathode=pin(p,'2'),r={ref:p.ref,anode,cathode};
    if(!two(p)||anode===cathode)return {...r,state:'unknown'};
    if([anode,cathode].includes(lo)&&[anode,cathode].includes(hi))return {...r,state:'direct'};
    const high=[anode,cathode].includes(hi);
    const rail=high?hi:lo;
    const mid=anode===rail?cathode:cathode===rail?anode:null;
    if(!mid||list.flatMap(z=>z.pins).filter(([,net])=>net===mid).length!==2)return {...r,state:'unknown'};
    const resistor=list.find(z=>ohms(z)&&two(z)&&
      [high?lo:hi,mid].every(net=>z.pins.some(x=>x[1]===net)));
    if(!resistor)return {...r,state:'unknown'};
    return {...r,mid,high,fromValue:!known(resistor.code),resistor:resistor.ref,ohms:ohms(resistor),
      state:anode===(high?hi:mid)?'forward':'reversed'};
  });
  const covered=new Set([jack.ref,...leds.flatMap(l=>[l.ref,l.resistor]).filter(Boolean)]);
  const complete=list.every(p=>covered.has(p.ref))&&leds.every(l=>l.resistor);
  return {jack:jack.ref,hi,lo,leds,complete};
}
const clean=d=>d.state==='passed'&&d.count===0&&d.failed===0&&d.unrouted===0&&!(d.rules?.length);
function importOnly(d){
  return d.state==='failed'&&d.count===1&&d.unrouted===0&&d.failed===0&&same(d.rules,[['Import Changes','Netlist Error']]);
}
export function analyze(q){
  const match=compare(q);
  const ambiguous=q.sch.filter(p=>p.code==='C2286'&&
    !same(q.polarities?.find(y=>y.ref===p.ref)?.pins,[['1','A'],['2','K']]));
  for(const p of ambiguous)match.errors.push(p.ref+' 引脚定义未确认为 1=A、2=K，跳过极性判断');
  const props=properties(q,match),ohms=props.ohms;
  const sch=ambiguous.length?null:lightModel(q.sch,ohms),pcb=ambiguous.length?null:lightModel(q.pcb,ohms);
  const outsideRepair=q.readOnly||q.sch.length>150;
  const readOnly=outsideRepair||[...(sch?.leds||[]),...(pcb?.leds||[])].some(l=>l.high||l.fromValue);
  const clear=!match.errors.length&&!match.differences.length&&!match.open.length;
  const keys=clear?keyModel(props.pcb,ohms):null;
  const drcOK=clean(q.drc)&&q.schErrors.length===0;
  const risks=[];
  for(const [where,m] of [['sch',sch],['pcb',pcb]]){
    for(const l of m?.leds??[])if(l.state!=='forward')risks.push({where,ref:l.ref,state:l.state});
  }
  let fix=null;
  if(!readOnly&&!match.open.length&&sch?.complete&&pcb?.complete&&match.errors.length===0&&q.schErrors.length===0&&
    sch.leds.length<=6&&sch.hi==='VIN'&&pcb.hi==='VIN'&&q.tracks.length&&q.tracks.every(t=>t[1]===1)){
    const rev=sch.leds.filter(l=>l.state==='reversed');
    const ref=rev[0]?.ref,other=pcb.leds.find(l=>l.ref===ref);
    if(rev.length===1&&other&&risks.every(r=>r.ref===ref)&&/^[A-Za-z][A-Za-z0-9_-]{0,23}$/.test(ref)){
      if(other.state==='reversed'&&clear&&drcOK)fix={ref,pcb:true};
      if(other.state==='forward'&&other.mid===rev[0].mid&&(clean(q.drc)||importOnly(q.drc))&&
        match.differences.length===2&&match.differences.every(d=>d.ref===ref&&d.pcb===d.pad))
        fix={ref,pcb:false};
    }
  }
  let blocked=outsideRepair?'该工程规模或拼板画布仅支持只读核对':readOnly?'该接法或属性识别仅供只读分析':null;
  if(fix){
    blocked=repairScope(q,fix.ref);
    if(!blocked&&!benchModel(q,{match,sch,pcb,fix,drcOK}))blocked='无法逐段验证供电支路';
    if(blocked)fix=null;
  }
  const scope=sch?.complete&&pcb?.complete?'led':keys?'keys':'partial';
  const near=keys?.combos?.[keys.closest];
  const overlap=near?.gap===0?{first:near.down,second:keys.combos[near.other].down,mv:near.mv}:null;
  const needsReview=keys?.problem||overlap||keys?.uncertainty?.overlap||keys?.uncertainty?.assessed===false;
  const state=!clear||!drcOK||risks.some(x=>x.state!=='unknown')||needsReview?'review':
    scope==='partial'||keys||readOnly?'limited':'checked';
  const resistors=q.sch.filter(p=>ohms(p)).map(p=>({ref:p.ref,ohms:ohms(p),basis:known(p.code)?'catalog':'value'}));
  return {state,scope,blocked,match,sch,pcb,keys,overlap,resistors,risks,drcOK,fix};
}
export function verifyChange(before,after,ref) {
  const plan=analyze(before).fix;
  if(!plan||plan.ref!==ref)throw Error('不符合单灯修复条件');
  const expected=structuredClone(before);
  function swap(rows,k) {
    const item=rows.find(p=>p.ref===ref);
    const [a,b]=item[k];
    item[k]=[[a[0],...b.slice(1)],[b[0],...a.slice(1)]];
  }
  swap(expected.sch,'pins');
  if(plan.pcb){
    swap(expected.pcb,'pins');swap(expected.parts,'pads');
    const led=expected.geometry.placement.find(p=>p.ref===ref);
    led.angle=(led.angle+180)%360;
    // Only a PCB rotation permits movement of the target's own text.
    led.labelsHash=after.geometry?.placement?.find(p=>p.ref===ref)?.labelsHash;
  }
  for(const k of ['sch','pcb','parts','outline','geometry'])if(!same(expected[k],after[k]))throw Error(k+' 出现预期外的改动');
  const sorted=q=>q.tracks.map(t=>JSON.stringify(t)).sort();
  if(!same(sorted(before),sorted(after)))throw Error('走线位置、线宽、层或网络发生变化');
  if(repairScope(after,ref))throw Error('修复后几何记录不完整');
  const check=analyze(after);
  if(check.state!=='checked'||check.scope!=='led')throw Error('复验未达到通过条件');
  return {ref,pcb:plan.pcb,tracks:after.tracks.length,pins:check.match.total};
}
