import {isDeepStrictEqual as same} from 'node:util';
import {analyze} from './analyze.mjs';
import {netGroups} from './netGroups.mjs';

// The host agent translates a request. Only these declarative checks are
// accepted. In particular, engineering data and free text have no authority.
export function validateIntent(g){
  const valid=(s,max=128)=>typeof s==='string'&&s.trim()===s&&s.length>0&&s.length<=max&&!/[\u0000-\u001f\u007f]/.test(s);
  const fail=()=>{throw Error('请核对任务原话、动作和目标。仅支持改名、指定两脚互换或先询问。')};
  if(!g||Array.isArray(g)||!valid(g.request,800)||!['rename','swap','ask'].includes(g.mode))fail();
  const field=g.mode==='swap'?'pins':g.mode==='rename'?'names':null;
  if(Object.keys(g).some(k=>k!=='mode'&&k!=='request'&&k!==field))fail();
  const tuple=t=>Array.isArray(t)&&t.length===2&&t.every(s=>valid(s));
  if(g.mode==='swap'){
    if(!Array.isArray(g.pins)||g.pins.length!==2||!g.pins.every(tuple)||JSON.stringify(g.pins[0])===JSON.stringify(g.pins[1]))fail();
  }else if(g.mode==='rename'&&Object.hasOwn(g,'names')){
    if(!Array.isArray(g.names)||!g.names.length||g.names.length>50||!g.names.every(t=>tuple(t)&&t[0]!==t[1]))fail();
    for(const i of [0,1])if(new Set(g.names.map(x=>x[i])).size!==g.names.length)fail();
  }
  return g;
}

function index(parts){
  const pins=new Map(),components=[];
  for(const p of parts){
    components.push([p.ref,p.code,p.value??'']);
    for(const [id,n] of p.pins)pins.set(JSON.stringify([p.ref,id]),n);
  }
  return {pins,components:components.map(c=>JSON.stringify(c)).sort()};
}
function pcbIssues(d){
  const ok=d.state==='passed'&&d.count===0&&!d.rules?.length;
  const sync=d.state==='failed'&&d.count===1&&same(d.rules,[['Import Changes','Netlist Error']]);
  return d.failed!==0||d.unrouted!==0||!ok&&!sync;
}

// Compare the same layer across time. A schematic↔PCB difference alone is
// insufficient to say that the edit this user asked about introduced it.
export function measure(before,after,proof={}){
  const old=analyze(before),now=analyze(after);
  const pre=index(before.sch),post=index(after.sch);
  const rows=[],missing=[],priorIssues=[],gaps=[];
  const oldNames=new Set(pre.pins.values());
  const pcbNames=index(after.pcb).pins;
  const pads=new Map();
  for(const p of after.parts)for(const [id,n] of p.pads){
    const t=JSON.stringify([p.ref,id]);
    pads.set(t,pads.has(t)&&pads.get(t)!==n?null:n);
  }
  for(const k of new Set([...pre.pins.keys(),...post.pins.keys()])){
    const pin=JSON.parse(k),a=pre.pins.get(k)??null,b=post.pins.get(k)??null;
    if(a===null||b===null)missing.push(pin);
    rows.push({pin,old:a,now:b,pcb:pcbNames.get(k)??null,pad:pads.get(k)??null});
  }
  // Adapt the two temporal columns to the same partition comparison as the
  // three-way checker. Here "pad" duplicates the second column, never raw pads.
  const delta=netGroups(rows.map(({pin:[ref,id],old,now})=>({ref,id,sch:old,pcb:now,pad:now})));
  const changed=rows.filter(x=>x.old!==x.now);
  const renames=delta.renamed.map(g=>[g.sch,g.pcb]);
  const peers=delta.changes.flatMap(c=>c.peer?[c.peer]:[]);
  if(old.match.differences.length)priorIssues.push('改动前已有 '+old.match.differences.length+' 个引脚的图板资料不一致');
  for(const [tag,q,a] of [['旧版',before,old],['新版',after,now]]){
    if(a.match.errors.length)gaps.push(tag+'有器件或焊盘提示，包括 '+a.match.errors[0]);
    if(a.match.unresolved.length)gaps.push(tag+'有 '+a.match.unresolved.length+' 个引脚资料待确认');
    if(!a.match.total||!q.parts.length)gaps.push(tag+'没有完整的引脚与 PCB 资料');
    if(pcbIssues(q.drc))gaps.push(tag+'有其他 PCB 规则问题或未完成检查');
    if(a.risks.length||a.keys?.problem)gaps.push(tag+'有独立的电路功能风险');
  }
  if(missing.length)gaps.push('两个版本的引脚清单不同');
  if(!same(pre.components,post.components))gaps.push('原理图的位号、料号或元件值有变动');
  if(!same(before.schErrors,after.schErrors)||[...before.schErrors,...after.schErrors].some(x=>x[0]!=='warn'))
    gaps.push('原理图检查结果有变动或错误');
  if(proof.contextUnchanged!==true)gaps.push('工程索引、附属文档或标签以外的原理图记录尚未确认一致');
  if(proof.sameBoard!==true)gaps.push('无法确认两个版本属于同一板和同一页');
  const samePCB=proof.pcbUnchanged===true&&['pcb','parts','tracks','geometry','outline'].every(k=>same(before[k],after[k]));
  if(!samePCB)gaps.push('无法确认 PCB 文档、网表、焊盘与走线均未变化');
  // Common rail spellings are a reason to stop, never a voltage measurement.
  const power=n=>typeof n==='string'&&/(?:^|[^A-Z0-9])(?:[+-]?\d+(?:\.\d+)?V\d*[AD]?|[ADPS]?GND[AD]?\d*|[AD]?V(?:CC|DD|SS|EE|IN|OUT|BAT|BUS|REF|SYS|BATTERY)[AD]?(?:\d+(?:\.\d+)?(?:V\d*)?)?|电源|地线)(?:$|[^A-Z0-9])/i.test(n);
  const powerNames=[...new Set(changed.flatMap(x=>[x.old,x.now]).filter(power))];
  const reused=renames.filter(([,to])=>oldNames.has(to));
  return {sameBoard:proof.sameBoard===true,samePCB,rows,changed,renames,peers,powerNames,reused,
    splitOrMerge:delta.changes.length>0,uncertain:delta.unresolved.length>0,
    priorIssues,gaps,open:now.match.open.length,oldOpen:old.match.open.length,
    notices:after.schErrors.length,syncNotice:after.drc.rules?.some(([n])=>n==='Import Changes')||false};
}

// Self-contained so the exact same classifier can run in the offline report.
// It has no write path. "matched" applies only to the requested net change.
export function decide(facts,intent){
  const g=validateIntent(intent),label=p=>p.join('.'),eq=(p,t)=>p[0]===t[0]&&p[1]===t[1];
  const {changed,rows,renames,peers,priorIssues,gaps}=facts;
  const completed=[],unexpected=[];
  const warnings=[...priorIssues,...gaps];
  const result=(status,title,reason,next,question='')=>({
    status,title,reason,next,question,completed,unexpected,warnings,maySync:false
  });
  const review=(title,reason,next='先对照两个版本的工程资料，保留原 PCB。')=>result('review',title,reason,next);
  const fmt=x=>label(x.pin)+' 从 '+(x.old??'缺失')+' 变成 '+(x.now??'缺失');
  const first=changed[0];
  const power=facts.powerNames.length?'涉及电源或地线标签 '+facts.powerNames.slice(0,5).join('、')+'。仅凭标签无法确定实际电压。':'';
  const reused=facts.reused.length?'原有网名被复用到另一组引脚，需核对信号含义。':'';
  if(power||reused)warnings.unshift(power||reused);
  if(!facts.sameBoard)return review('请先选同一块板的两个版本','工程身份不匹配，不能据此归因。');
  if(g.mode==='ask'){
    const p=peers[0];
    const question=p?'你希望 '+label(p.pin)+' 保留原来连接的 '+label(p.before)+'，还是改接 '+label(p.after)+'？':
      first?'这次允许改变接线，还是只允许整理网名？':'你希望这次改动具体改变哪一条网络？';
    return result('ask','还缺一条接线要求',power||reused||(p?label(p.pin)+' 的另一端从 '+label(p.before)+' 变成 '+label(p.after)+'。':first?fmt(first)+'，现有要求没有说明能否这样改。':'没有读到引脚网名变化。'),
      '先确认改动范围，暂不按新版同步。',question);
  }
  if(!facts.samePCB)return review('先核对 PCB 版本','PCB 也有变化或缺少原始文件证据，不能只按原理图改动判断。');
  if(priorIssues.length||gaps.length)return review('先厘清已有差异和读数缺口',warnings.join('。'));
  if(g.mode==='rename'){
    const names=g.names;
    if(names?.some(([from])=>!rows.some(x=>x.old===from)))
      return review('未找到指定的原网名','先核对任务里的旧网名是否与改动前一致。');
    if(names){
      for(const rule of names)if(renames.some(pair=>eq(pair,rule)))completed.push(rule);
      for(const x of changed)if(!names.some(([from,to])=>x.old===from&&x.now===to))unexpected.push(x);
    }
    if(facts.splitOrMerge||changed.some(x=>!x.old||!x.now)){
      if(!names)unexpected.push(...changed.filter(x=>!renames.some(([a,b])=>x.old===a&&x.now===b)));
      const p=peers[0],x=unexpected[0]||first;
      const evidence=p?label(p.pin)+' 原来连 '+label(p.before)+'，新版改连 '+label(p.after)+'。':fmt(x)+'。';
      const done=completed.length?'已按要求把 '+completed[0].join(' 改成 ')+'，但还有额外改动。':'';
      return result('conflict','只允许改名，接线却变了',done+evidence+power,
        '暂不按新版同步。保留原 PCB，在原理图副本里撤回越界的接线改动，再比较一次。');
    }
    if(facts.uncertain)return review('部分改动缺少可对照的端点','无法证明只有名称改变。');
    if(unexpected.length||names&&completed.length!==names.length||!changed.length)
      return result('conflict','改名结果和要求不符',(unexpected.length?fmt(unexpected[0])+'。':'未完整读到指定的改名。')+power,
        '核对目标网名和未获授权的改动，暂不按新版同步。');
    if(power||reused)return review('网名的含义需要确认',power||reused,'先核对接口定义、供电标注和网络规则。不要仅凭接线没变就同步。');
    return result('matched','改名符合要求，所连引脚没变',renames.map(a=>a.join(' → ')).slice(0,3).join('、')+'。在两版原理图里，这些网络的端点集合相同。',
      '核对旧网名关联的规则、标签和接口定义。确认后仅在副本预览同步差异。');
  }
  const targets=g.pins.map(p=>rows.find(x=>eq(x.pin,p)));
  if(targets.some(t=>!t?.old)||targets[0].old===targets[1].old)
    return review('换脚要求无法核对','指定的两个引脚必须都能找到，且原先属于两个不同的网络。');
  for(const x of changed)if(!g.pins.some(p=>eq(p,x.pin)))unexpected.push(x);
  if(unexpected.length||!targets.every((x,i)=>x.now===targets[1-i].old))
    return result('conflict','没有按指定的两脚互换',(unexpected.length?'另有 '+fmt(unexpected[0])+'。':'指定引脚未完整互换。')+power,
      '暂不按新版同步。先把原理图副本的改动限定在约定的两个引脚。');
  if(power||reused||facts.uncertain||!facts.splitOrMerge)
    return review('先确认互换的电气含义',power||reused||'无法确认两脚互换后的其他端点。','核对接口定义和供电标注，保留现有 PCB。');
  return result('matched','只换了你指定的两脚',targets.map(fmt).join('，')+'。其他已读引脚的网名未变。',
    '按新版同步会改变接口接法。先核对外接线束、对端收发定义与丝印，再在副本预览同步差异。');
}
