'use strict';
const $=id=>document.getElementById(id);
const bundles=JSON.parse($('payload').textContent);
const esc=s=>String(s??'—').replace(/[&<>"']/g,x=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[x]));
const rlabel=v=>v>=1000?+(v/1000).toFixed(3)+' kΩ':v+' Ω';
const btn=(label,i,on)=>'<button data-i="'+i+'" aria-pressed="'+on+'">'+esc(label)+'</button>';
const get=(list,ref)=>list?.find(p=>p.ref===ref);
const net=(p,id)=>p?.find(x=>x[0]===id)?.[1];
const row=(cols,cls='')=>'<tr class="'+cls+'">'+cols.map(x=>'<td>'+esc(x)+'</td>').join('')+'</tr>';
function padConcern(parts){
  const missing=parts.find(p=>p.ref&&!p.pads.length);
  if(missing)return {ref:missing.ref,text:missing.ref+' 未读到焊盘',why:'先确认这个对象是否需要电气连接，再核对封装。未读到焊盘时无法在走线图定位。'};
  for(const p of parts){
    const byId=new Map();
    for(const [id,n] of p.pads){
      if(!byId.has(id))byId.set(id,[]);
      byId.get(id).push(n);
    }
    for(const [id,names] of byId)if(names.length>1)return {ref:p.ref,id,text:p.ref+'.'+id+' 有 '+names.length+' 个同号焊盘',
      why:new Set(names).size===1?'这些焊盘的网名相同，先核对封装是否有意共用脚号。':'这些焊盘的网络不同，先核对封装和脚号。'};
  }
}
let concern;
let i=0,k=0,ref,view='layout',b,r,q,a,refs;
function selectCase(n,stage=0){
  i=n;k=stage;b=bundles[i];r=b.report;
  ({read:q,analysis:a}=r.stages[k]);
  refs=[...new Set([...q.sch,...q.pcb,...q.parts].map(x=>x.ref).filter(Boolean))];
  concern=a.scope==='partial'?padConcern(q.parts):null;
  ref=a.risks[0]?.ref??a.match.changes?.[0]?.pair[0][0]??concern?.ref??a.match.unresolved?.[0]?.ref??a.match.differences[0]?.ref??a.match.open?.[0]?.ref??a.sch?.leds[0]?.ref??a.keys?.jack??refs[0];
  view=q.parts.some(p=>p.pads.length)?'layout':'sch';
  $('meta').textContent=r.name+'　·　'+q.sch.length+' 个器件　·　EDA '+(r.editor||'专业版').split('.').slice(0,3).join('.');
  const scroll=$('cases').scrollLeft;
  $('cases').innerHTML=bundles.length===1?'':bundles.map((item,j)=>btn(item.label,j,i===j)).join('');
  $('cases').scrollLeft=scroll;
  headline();
  setupBench();
  function stat(name,val,alert){return '<div class="stat"><span>'+name+'</span><strong class="'+(alert?'warn':'')+'">'+esc(val)+'</strong></div>'}
  const d=q.drc,m=a.match;
  $('metrics').innerHTML=stat('原理图提示',q.schErrors.length,q.schErrors.length)+
    stat('PCB 违规',d.count,d.state!=='passed'||d.count!==0||d.failed!==0)+stat('未连接',d.unrouted,d.unrouted!==0)+
    stat('同网引脚',m.matched+' / '+m.total,m.matched!==m.total||m.errors.length);
  $('parts').innerHTML=refs.map((v,j)=>{
    const p=get(q.sch,v)??get(q.pcb,v)??get(q.parts,v);
    const val=get(a.resistors,v)?.ohms;
    const label=val?rlabel(val):({'C2286':'红色 LED','C3202445':'电源接口','C49257':'三针接口','C71845':'按键'})[p.code]||p.code;
    return '<option value="'+j+'">'+esc(v)+'　'+esc(label)+'</option>';
  }).join('');
  connections();
  focusPart(ref,ref===concern?.ref?concern?.id:undefined);
  experiment();

  const issues=[...a.match.errors,...(a.match.unresolved||a.match.differences).map(d=>d.ref+'.'+d.id+' 引脚或网络待核对'),
    ...q.schErrors.map(x=>x.join(' · ')),...(d.rules??[]).map(x=>x.join(' · '))];
  const list=xs=>'<ul>'+xs.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>';
  $('limits').innerHTML='<p>三方同网指原理图引脚、PCB 网表和实读焊盘的网络名称相同。当前 PCB 检查状态为 '+esc(d.state)+'，未执行成功的检查项为 '+esc(d.failed)+'。'+(a.scope==='partial'?'此板未完成全部功能判断。':'')+'</p>'+
    (issues.length?'<p><b>读到 '+issues.length+' 条提示或差异</b></p>'+list(issues):'')+
    (r.refused?'<p class="warn">'+esc(r.refused)+'</p>':'')+list(r.limits)+
    '<p>工程文档 SHA-256　<code>'+esc(r.sourceSHA256)+'</code></p>'+
    (r.repair?'<p>复验副本 SHA-256　<code>'+esc(r.repair.outputSHA256)+'</code></p>':'')+
    '<p>检查时间　'+esc(new Date(r.checkedAt).toLocaleString('zh-CN'))+'　·　只代表读取时刻的版本</p>';
}
const level={sch:'原理图',pcb:'PCB 网表',pad:'焊盘'};
const term=p=>p[0]+'.'+p[1];
const peerText=x=>term(x.peer.pin)+' 在'+level[x.from]+'里连到 '+term(x.peer.before)+'，在'+level[x.to]+'里连到 '+term(x.peer.after)+'。';
const describeChange=x=>level[x.from]+(x.kind==='split'?'同网，':'分属不同网络，')+level[x.to]+(x.kind==='split'?'分属不同网络。':'同网。');
function connections(){
  const m=a.match,box=$('connections'),items=[];
  box.replaceChildren();
  if(!q.parts.length||!m.open)return;
  const section=(name,why,body)=>'<div><b>'+esc(name)+'</b><p class="status">'+esc(why)+'</p>'+body+'</div>';
  const pins=ns=>'<span class="pins">'+ns.map(p=>'<button data-pin="'+(items.push(p)-1)+'">'+esc(term(p))+'</button>').join('')+'</span>';
  const line=(ps,info)=>'<div class="group">'+pins(ps)+'<span>'+esc(info)+'</span></div>';
  const cell=n=>n==null?'未读到':n||'无网名';
  const records=ds=>ds.map(d=>[d.ref,d.id]);
  const html=[];
  const peers=m.changes.filter(x=>x.peer);
  if(peers.length)html.push(section('同一只脚，另一端接到哪里？','点击脚号查看此处的原理图、PCB 网表和焊盘读数。',
    peers.map(x=>line([x.peer.pin,x.peer.before,x.peer.after],peerText(x))).join('')));
  if(m.changes.length)html.push(section(m.changes.length+' 组连接差异证据','一处接线调整可能同时拆开和合并多个网络。以下每组列一对可核查的引脚，组数不等于故障数。',
    m.changes.map(x=>line(x.pair,describeChange(x)+'　'+x.before.join(' / ')+' → '+x.after.join(' / '))).join('')));
  if(m.unresolved.length)html.push(section(m.unresolved.length+' 个引脚资料不全或归属待核对','按原理图、PCB 网表、焊盘的顺序列出。先确认器件和脚号是否对应。',
    m.unresolved.map(x=>line([[x.ref,x.id]],[x.sch,x.pcb,x.pad].map(cell).join(' → '))).join('')));
  if(m.renamed.length)html.push(section(m.renamed.length+' 组网名不同，所连引脚相同','三份名单中的引脚集合完全一致。仍需核对电源标签、网络规则和同步提示。',
    m.renamed.map(x=>line(x.pins,x.sch+' → '+x.pcb+(x.pad!==x.pcb?' → '+x.pad:''))).join('')));
  if(m.open.length)html.push(section(m.open.length+' 个引脚三处均未分配网络','逐一核对哪些脚允许悬空。三个空值不能证明接对了，也不能认定图板接线有差异。',pins(records(m.open))));
  box.innerHTML=html.join('');
  box.onclick=e=>{
    const p=items[e.target.dataset.pin];if(!p)return;
    view='layout';focusPart(p[0],p[1]);
    const tr=$('evidence').querySelector('.picked');
    (tr||$('figure')).scrollIntoView({block:'center',behavior:'smooth'});
  };
}
function headline(){
  let tone='#ac3932',tag='需要复核',title,desc;
  const issue=a.risks.find(x=>x.state==='reversed');
  if(k===1&&r.repair){
    const f=r.repair;
    tone='#00695d';tag='修正副本 · 已关闭并重新打开';
    title=f.ref+' 的方向已修正';
    desc=(f.pcb?'原理图和 PCB 上的灯均旋转了 180°。':'只旋转了原理图上的灯，PCB 焊盘保持原样。')+
      '重新读到 '+f.pins+' 个同网引脚，'+f.tracks+' 段走线的位置、线宽、层和网络都没变。亮度还需要实测。';
  }else if(issue){
    const both=a.risks.filter(x=>x.ref===issue.ref&&x.state==='reversed').length===2;
    title=issue.ref+(both?' 在原理图和 PCB 上都接反了':issue.where==='sch'?' 在原理图上接反了':' 在 PCB 上接反了');
    const onBoard=get(a.pcb?.leds,issue.ref);
    const model=issue.where==='pcb'?a.pcb:a.sch;
    const high=get(model.leds,issue.ref).high;
    desc='按 '+model.jack+' 的 1 脚接正电源、2 脚接地来判断，'+
      (high?'灯的负极却接了 '+model.hi+'。':'灯的正极却接了地。')+
      (both?'两张图一致，单看引脚对照会漏掉这个问题。':onBoard?.state==='forward'?'当前 PCB 方向正确。先修原理图，别把错误同步到 PCB。':'先核对供电与引脚方向，再处理图板差异。');
  }else if(a.risks.some(x=>x.state==='direct')){
    title=a.risks.find(x=>x.state==='direct').ref+' 直接跨接了电源和地';
    desc='未在这条灯支路上读到串联限流电阻。请先核对限流方案。';
  }else if(a.scope==='partial'&&q.parts.length&&a.match.changes?.length){
    const x=a.match.changes.find(v=>v.peer)||a.match.changes[0];
    title=x.peer?x.peer.net+' 的两份接法不同':'先核对 '+x.pair.map(term).join(' 和 ');
    desc=(x.peer?peerText(x):describeChange(x))+'请先核对设计意图。原工程未修改。';
  }else if(concern){
    title=concern.text;
    tone='#9a5400';tag='封装待核对 · 只读';
    desc=concern.why+(a.match.open?.length?'另有 '+a.match.open.length+' 个引脚三处都没有网名。':'');
  }else if(a.scope==='partial'&&q.parts.length&&(a.match.open?.length||a.match.renamed?.length||a.match.unresolved?.length)){
    const m=a.match;
    tone='#9a5400';tag='只读核对 · 仍需人工确认';
    title=m.unresolved.length?'先核对 '+m.unresolved[0].ref+'.'+m.unresolved[0].id+' 的引脚资料':
      m.renamed.length?m.renamed.length+' 组网络名称改变，连接的引脚相同':m.open.length+' 个引脚没有分配网络';
    desc=(m.unresolved.length?'有 '+m.unresolved.length+' 个引脚未能完整对上。':m.open.length?'三处读数都为空，先对照引脚用途确认是否有意留空。':'请核对重命名是否符合设计意图。')+
      (m.errors.length?'另有 '+m.errors.length+' 项器件或封装提示。':'')+'只检查了可读的网络关系，不能据此确认电路能工作。';
  }else if(a.state==='review'&&!(a.keys?.combos&&a.drcOK)){
    title=!q.parts.length?'没读到 PCB 器件，暂时无法验板':a.keys?.problem||'有几处接线或检查结果需要确认';
    desc=a.keys?.problem?'触发组合为 '+(a.keys.down.join(' + ')||'全部松开')+'。请先复核按键与电源的连接。':
      !q.parts.length?'原理图有 '+q.sch.length+' 个器件。请先检查原理图提示，确认元件已同步到 PCB 再复查。':
      a.match.errors[0]||((a.match.differences.length?'有 '+a.match.differences.length+' 个引脚的三方网络不一致。':'')+'展开底部的检查依据，核对 EDA 提示。');
  }else if(a.scope==='keys'){
    const m=a.keys,u=m.uncertainty,near=m.combos[m.closest];
    tone='#9a5400';tag='按键板 · 仅按网表估算稳态电压';
    title=a.overlap?'有两种按法的估算电压相同':!u.assessed?'电阻误差未计算，请复核最接近的两种按法':u.overlap?'不同板子用同一个按键阈值，可能误判':'按键读数仍需实测确认';
    desc=m.combos.length+' 种按法中，最接近的两种相差 '+near.gap+' mV。'+
      (u.assessed?'假设各电阻有 ±1% 误差，跨板读数范围'+(u.overlap?'有重叠。':'未见重叠。'):u.reason+'。')+
      (m.dcOpen.length?m.dcOpen.join('、')+' 按直流开路处理，未计算充放电。':'')+
      '请实测按下、松开的读数和波动，再定阈值。';
  }else if(a.scope==='led'){
    tone=a.blocked?'#9a5400':'#00695d';tag=a.blocked?'有限判断':'指定项目已核对';
    const varied=new Set(a.pcb.leds.map(l=>l.ohms)).size>1;
    title=varied?'灯的方向一致，估算电流有差异':'识别到的灯支路方向正确';
    desc='按 '+a.pcb.jack+' 的 1 脚为正、2 脚接地判断，'+a.pcb.leds.length+' 条支路均有独立电阻。'+
      (varied&&!a.blocked?'如果你想让两颗灯一样亮，先看下面的电流估算。':'是否符合预期亮度还需核对电流和实物。');
  }else{
    tone='#906000';tag='仅部分覆盖';title='目前只能核对接线和规则检查';
    desc='没有匹配到完整的指示灯或按键模型。不能据此判断整块板能否工作。';
  }
  if(a.scope==='led'&&a.pcb?.hi==='VIN')desc+=' VIN 没有标明电压，请按实际供电核对灯的电流和电阻功率。';
  if(!k&&issue&&a.match.errors.length)desc+=' 另有引脚或料号待核对，详见下方检查依据。';
  if(!k&&a.fix&&!r.repair&&!r.refused)desc+=' 可指定 '+a.fix.ref+' 在副本上试改并复查。';
  if(!k&&a.blocked)desc+=' '+a.blocked+'，未启用自动修复。';
  if(!k&&r.refused)desc+=' 本次没有交付修复版。';
  if(q.drc.rules?.some(([rule])=>rule==='Import Changes'))desc+=' 嘉立创提示图板同步有差异，先对照两边的接法，再决定是否同步。';
  else if(q.drc.state!=='passed'||q.drc.count||q.drc.failed)desc+=' PCB 规则检查未通过或未完成，请核对下方检查依据。';
  $('case').style.setProperty('--tone',tone);
  $('case').innerHTML='<div><div class="tag">'+esc(tag)+'</div><h1>'+esc(title)+'</h1><p>'+esc(desc)+'</p></div>'+
    (r.repair?'<button id="compare" class="primary">'+(k?'← 回看原工程':'看修正后的副本 →')+'</button>':'');
  if($('compare'))$('compare').onclick=()=>selectCase(i,k?0:1);
}
function focusPart(value,picked){
  ref=value;$('parts').value=refs.indexOf(ref);
  const s=get(q.sch,ref),p=get(q.pcb,ref),v=get(q.parts,ref);
  const l=get(a.sch?.leds,ref),pl=get(a.pcb?.leds,ref);
  const ids=[...new Set([...(s?.pins||[]),...(p?.pins||[]),...(v?.pads||[])].map(x=>x[0]))];
  const terminal=n=>l||pl?({'1':'1 正极 A','2':'2 负极 K'})[n]||n:n;
  const rows=ids.map(id=>{
    const nets=[net(s?.pins,id),net(p?.pins,id),net(v?.pads,id)];
    const pn=v?.pads.filter(x=>x[0]===id).map(x=>x[1])||[];
    if(new Set(pn).size>1)nets[2]=[...new Set(pn)].map(n=>n||'空').join(' / ');
    return row([terminal(id),...nets.map(n=>n===''?'空':n)],id===picked?'picked':new Set(nets).size===1&&nets[0]?'':'warn');
  }).join('');
  let route='',note='',advice='';
  if(l?.resistor){
    const back=l.state==='reversed';
    if(l.high){
      route=a.sch.hi+' → '+ref+(back?' 负极':' 正极')+' → '+l.mid+' → '+l.resistor+' → GND';
      note='电源直接接到灯的'+(back?'负极':'正极')+'，另一端经 '+rlabel(l.ohms)+' 电阻接地。';
      advice='如果是上电指示灯，预期 1 脚接 '+a.sch.hi+'，2 脚接 '+l.mid+'。请在副本上核对原理图和 PCB 的方向。';
    }else{
      route=a.sch.hi+' → '+l.resistor+' → '+l.mid+' → '+ref+(back?' 负极':' 正极');
      note='原理图里，电源经 '+rlabel(l.ohms)+' 电阻接到灯的'+(back?'负极，正极接了地。':'正极，负极接地。');
      advice='对这条指示灯支路，预期 1 脚接 '+l.mid+'，2 脚接 GND。'+(pl?.state==='reversed'?'PCB 也要核对灯的朝向。':'');
    }
  }else if(l?.state==='direct'){
    route='未发现串联电阻';note='正负极分别接在两条电源网上。';
  }else{
    const resistance=get(a.resistors,ref)?.ohms;
    route=(s?.pins||[]).slice(0,5).map(x=>x[0]+' 脚 '+(x[1]||'空')).join('　·　')||'未读到原理图引脚';
    note=resistance?(get(a.resistors,ref).basis==='value'?'按工程元件值读取阻值为 ':'按料号表推定阻值为 ')+rlabel(resistance)+'。':a.keys?.keys?.includes(ref)?'理想按键按下后，这两个网络导通。':'查看同一引脚在三个位置的网络名称。';
    advice='同名网络表示设计上应当连通。实际铜线是否连通，还要结合 PCB 检查与实物测量。';
  }
  if(v&&!v.pads.length){
    route=ref+' 未读到焊盘';
    note='当前无法根据焊盘确定连接关系。';
    advice='在 PCB 编辑器中检查对象类型、封装与原理图位号。';
  }
  $('evidence').innerHTML='<div class="note">'+esc(ref)+'　·　料号 '+esc((s??p??v)?.code)+'</div>'+
    '<div class="inset"><div class="route">'+esc(route)+'</div><div class="note">'+esc(note)+'</div></div>'+
    '<table><thead><tr><th>引脚</th><th>原理图</th><th>PCB 网表</th><th>焊盘</th></tr></thead><tbody>'+rows+'</tbody></table>'+
    '<p class="comment">'+esc(advice)+'</p>';
  draw();
}
function draw(){
  const sch=view==='sch';
  $('layout').setAttribute('aria-pressed',!sch);
  $('sch').setAttribute('aria-pressed',sch);
  $('maptitle').textContent=sch?'嘉立创原理图':'在板上找元件';
  const el=$('figure');
  if(sch){
    const src='data:image/png;base64,'+b.images[k];
    el.innerHTML='<button class="sheet" aria-label="放大原理图"><img alt="嘉立创导出的原理图"></button>';
    el.querySelector('img').src=src;
    el.querySelector('button').onclick=()=>{
      $('zoom').querySelector('img').src=src;
      $('zoom').showModal();
    };
    $('caption').textContent='点击查看大图。图片来自本次 EDA 导出，切换版本会同时换图。';
    return;
  }
  const pads=q.parts.flatMap(p=>p.pads);
  $('caption').textContent='点元件可核对引脚。图中只画直线走线与焊盘中心，外框仅帮助选中。';
  if(!pads.length){el.innerHTML='<span class="none">没有可显示的 PCB 焊盘</span>';return}
  const all=[...pads.map(p=>p.slice(2)),...q.tracks.flatMap(t=>[t.slice(2,4),t.slice(4,6)])];
  const box=all.reduce(([x,y,X,Y],[u,v])=>[Math.min(x,u),Math.min(y,v),Math.max(X,u),Math.max(Y,v)],[Infinity,Infinity,-Infinity,-Infinity]);
  const [x0,y0,x1,y1]=box;
  const scale=Math.min(550/(x1-x0||1),255/(y1-y0||1));
  const X=x=>330+scale*(x-(x0+x1)/2),Y=y=>193-scale*(y-(y0+y1)/2);
  const dense=q.parts.length>14;
  if(dense)$('caption').textContent='高亮选中器件及其网络。只显示直线和焊盘中心，底层与顶层在同一平面投影。';
  const chosen=get(q.parts,ref);
  if(!chosen?.pads.length)$('caption').textContent=ref+' 没有可定位的焊盘坐标，图中仅展示其他可读取的器件。';
  const nets=chosen?.pads.map(p=>p[1]).filter(Boolean)||[];
  const color=n=>n==='GND'?'#71c3df':/^(?:VIN|VCC|3V3|5V)/.test(n)?'#f4b866':'#69e2bc';
  const line=(n,x,y,u,v,w)=>'<path d="M'+X(x)+' '+Y(y)+' L'+X(u)+' '+Y(v)+'" stroke="'+color(n)+'" stroke-width="'+Math.max(dense?1:3,Math.min(15,w*scale))+'" opacity="'+(nets.includes(n)?1:dense?.16:.6)+'" stroke-linecap="round"><title>'+esc(n)+'</title></path>';
  let svg=q.tracks.filter(t=>t.slice(2).every(Number.isFinite)).map(([n,,x,y,u,v,w])=>line(n||'',x,y,u,v,w)).join('');
  const text=(x,y,s,c='#eefcfa',size=16)=>'<text text-anchor="middle" font-size="'+size+'" font-family="Consolas, Microsoft YaHei, sans-serif" font-weight="bold" fill="'+c+'" x="'+x+'" y="'+y+'">'+esc(s)+'</text>';
  for(const part of dense?q.parts.filter(p=>p!==chosen).concat(chosen||[]):q.parts){
    if(!part.pads.length)continue;
    const xs=part.pads.map(p=>X(p[2])),ys=part.pads.map(p=>Y(p[3]));
    const x=Math.min(...xs)-17,y=Math.min(...ys)-17,w=Math.max(...xs)-x+17,h=Math.max(...ys)-y+17;
    const active=part.ref===ref,l=get(a.pcb?.leds,part.ref);
    if(dense&&!active){
      svg+='<g class="piece" tabindex="0" role="button" aria-label="核对 '+esc(part.ref)+'" data-ref="'+refs.indexOf(part.ref)+'"><title>'+esc(part.ref)+'</title>';
      for(const [,n,u,v] of part.pads)svg+='<circle cx="'+X(u)+'" cy="'+Y(v)+'" r="2.3" fill="'+(n&&nets.includes(n)?color(n):'#80a4a2')+'"/>';
      svg+='</g>';continue;
    }
    const stroke=active?(l?.state==='reversed'?'#ff9779':'#fbda79'):'#678b8a';
    svg+='<g class="piece" tabindex="0" role="button" aria-label="核对 '+esc(part.ref)+'" data-ref="'+refs.indexOf(part.ref)+'">';
    svg+='<rect x="'+x+'" y="'+y+'" width="'+w+'" height="'+h+'" rx="9" stroke="'+stroke+'" stroke-width="'+(active?3:1.5)+'" fill="#092629"/>';
    svg+=text(x+w/2,y-8,part.ref,active?stroke:'#def4f1',18);
    for(const [id,n,u,v] of part.pads){
      const big=part.pads.length<=3&&scale>.45,radius=big?11:7;
      svg+='<circle cx="'+X(u)+'" cy="'+Y(v)+'" r="'+radius+'" fill="'+color(n)+'"><title>'+esc(part.ref+'.'+id+' · '+n)+'</title></circle>';
      if(big)svg+=text(X(u),Y(v)+4,l?(id==='1'?'A':'K'):id,'#092629',14);
    }
    if(l&&w>66)svg+=text(x+w/2,y+h+23,l.state==='reversed'?'反向':l.state==='forward'?'正向':'待核对',stroke,15);
    svg+='</g>';
  }
  if(q.parts.length<8){
    const names=[...new Set(q.tracks.map(t=>t[0]))].filter(Boolean).slice(0,4);
    const step=Math.min(142,600/names.length);
    names.forEach((net,j)=>{
      const x=330+(j-(names.length-1)/2)*step;
      svg+=text(x,373,'● '+net.slice(0,12),color(net),15);
    });
  }
  el.innerHTML='<svg viewBox="0 0 660 388" role="group" aria-label="可点击的 PCB 走线与焊盘">'+svg+'</svg>';
  el.querySelectorAll('.piece').forEach(p=>{
    const go=()=>focusPart(refs[+p.dataset.ref]);
    p.addEventListener('click',go);
    p.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go();el.querySelector('[data-ref="'+p.dataset.ref+'"]')?.focus()}});
  });
}
function experiment(){
  const el=$('try');
  el.className='card';el.innerHTML='';
  if(a.keys?.combos){if(!benchActive)buttons(el,a.keys);return}
  if(!a.pcb?.complete||!a.sch?.complete||a.match.errors.length)return;
  if(!benchActive){
    el.innerHTML=a.blocked?'<h2>下一步怎么查</h2><p class="comment">确认供电方向，核对灯的 1 脚（正极）是否朝向正电源、2 脚（负极）是否朝向地。检查串联电阻的元件值与实物料号是否相符。改完副本再检查一次。</p>':
      '<h2>未启用点灯模拟</h2><p class="comment">当前检查结果或走线数据不满足模型条件。请核查焊盘、分层走线及 EDA 提示。</p>';
    return;
  }
  const lights=a.pcb.leds;
  if(lights.some(l=>l.state==='reversed')){
    el.innerHTML='<h2>下一步怎么改</h2><p class="comment">先确认电源接口的正负极。如果这颗灯应当在正常供电时点亮，要让它的正极经电阻接正电源，负极接地。'+
      (r.repair?'点上方「看修正后的副本」，核对引脚变化和走线记录。':'只在副本上修改并重新检查两张图。')+'</p>';
    return;
  }
  const vin=/3V3/.test(a.pcb.hi)?3.3:5;
  el.innerHTML='<h2>如果换个电源，电流会变多少？</h2>'+
    '<p class="note">按 PCB 焊盘网络估算，每条支路的电流约等于（电源电压 − 灯的正向压降）÷ 电阻。拖动仅在本页试算。</p>'+
    '<div class="knobs"><label>电源 <b id="vs"></b><input id="v" type="range" min="2.5" max="5.5" step="0.1" value="'+vin+'"></label>'+
    '<label>假定正向压降 <b id="vfs"></b><input id="vf" type="range" min="1.6" max="2.5" step="0.1" value="2"></label></div>'+
    '<div class="meters" id="meters"></div><p class="note">数值为假设条件下的近似值，条长使用相同电流刻度。电流大小不能直接换算成肉眼亮度，也不代表允许的供电范围。</p>';
  function calc(){
    const v=+$('v').value,f=+$('vf').value;
    if(benchActive&&labModel?.leds){labState.volts=v;labState.vf=f;refreshLab()}
    $('vs').textContent=v.toFixed(1)+' V';
    $('vfs').textContent=f.toFixed(1)+' V';
    $('meters').innerHTML=lights.map(l=>{
      const current=predictLight(l,benchActive&&!labState.power?0:v,f,benchActive?labState.res[l.resistor]||l.ohms:l.ohms);
      return '<div class="meter"><div class="notes"><span>'+esc(l.ref+' · '+l.resistor+'　'+rlabel(benchActive?labState.res[l.resistor]||l.ohms:l.ohms))+'</span><b>'+current.toFixed(2)+' mA</b></div>'+
        '<div class="track"><div class="bar" style="width:'+Math.min(current/4*100,100)+'%"></div></div></div>';
    }).join('');
  }
  if(benchActive){$('v').value=labState.volts;$('vf').value=labState.vf}
  $('v').oninput=calc;$('vf').oninput=calc;calc();
}
function buttons(el,model){
  let mask=model.closest,multi=true;
  const combo=n=>model.combos[n];
  const title=c=>c.down.length?c.down.join(' + '):'全部松开';
  function repaint(){
    const pool=model.combos.filter(c=>multi||c.down.length<2);
    function other(c){
      return pool.filter(x=>x!==c).sort((x,y)=>Math.abs(x.mv-c.mv)-Math.abs(y.mv-c.mv))[0];
    }
    const c=combo(mask),d=other(c),gap=Math.abs(c.mv-d.mv);
    const card=(s,t)=>'<div class="meter"><div class="note">'+s+'</div><div class="notes"><b>'+esc(title(t))+'</b><b>'+t.mv.toFixed(2)+' mV</b></div>'+
      '<div class="track"><div class="bar" style="width:'+Math.max(0,Math.min(100,t.mv/33))+'%"></div></div></div>';
    el.innerHTML='<div class="title"><h2>试按一下，电路能分清吗？</h2><div class="switch" id="modes">'+btn('只看单按',0,!multi)+btn('允许组合',1,multi)+'</div></div>'+
      '<div id="keypad" class="inputs">'+model.keys.map((key,j)=>btn(key,j,!!(mask&1<<j))).join('')+
      '<button class="subtle" id="release">全部松开</button><button class="subtle" id="nearest">找最难分的两组</button></div>'+
      '<div class="meters">'+card('当前按法',c)+card('最接近的另一种按法',d)+'</div>'+
      '<p class="'+(gap<0.0001?'warn':'')+'">'+(gap<0.0001?'在理想模型里，两种状态的估算读数相同，单靠这一路电压无法区分。':'两个估算值相差 '+gap.toFixed(3)+' mV。还需考虑元件误差和采样噪声。')+'</p>'+
      '<div class="note">按 '+esc(model.jack)+'.'+esc(model.adcPin)+' 的 KEY_ADC 网络计算，假定供电 3.3 V、触点理想、采样端无负载。当前比较 '+pool.length+' 种状态，含全部松开。</div>';
    $('modes').onclick=e=>{if(e.target.dataset.i===undefined)return;multi=!!Number(e.target.dataset.i);mask=multi?model.closest:0;repaint()};
    $('keypad').onclick=e=>{
      if(e.target.dataset.i===undefined)return;
      const bit=1<<Number(e.target.dataset.i);mask=multi?mask^bit:mask===bit?0:bit;
      focusPart(model.keys[+e.target.dataset.i]);repaint();
    };
    $('release').onclick=()=>{mask=0;repaint()};
    $('nearest').onclick=()=>{
      const gap=c=>Math.abs(other(c).mv-c.mv);
      mask=pool.reduce((x,y)=>gap(x)<=gap(y)?x:y).mask;repaint();
    };
  }
  repaint();
}
$('cases').onclick=e=>{if(e.target.dataset.i!==undefined)selectCase(+e.target.dataset.i)};
$('parts').onchange=e=>focusPart(refs[+e.target.value]);
$('layout').onclick=()=>{view='layout';draw()};
$('sch').onclick=()=>{view='sch';draw()};
$('close').onclick=()=>$('zoom').close();
$('export').onclick=()=>{
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([JSON.stringify(r,null,2)],{type:'application/json'}));
  link.download='BoardProof-'+r.sourceSHA256.slice(0,10)+'.json';
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),2000);
};
selectCase(0);
