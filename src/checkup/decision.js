'use strict';
const by=id=>document.getElementById(id);
const {cases,reports,demo}=JSON.parse(by('payload').textContent);
const esc=v=>String(v??'未读到').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const term=p=>p.join('.'),eq=(x,y)=>JSON.stringify(x)===JSON.stringify(y);
const labels={conflict:'超出要求 · 先别同步',matched:'符合约定 · 仅限接线范围',ask:'需要你确认',review:'暂缓同步 · 需要复核'};
const net=n=>n===''?'无网名':n;
let index=0,entry,active,mode,dirty=false;

function draw(f){
  const box=by('sketch');
  box.hidden=true;box.replaceChildren();
  const bars=f.peers.slice(0,2).sort((a,b)=>term(a.before).localeCompare(term(b.before)));
  const crossed=bars.length===2&&eq(bars[0].before,bars[1].after)&&eq(bars[1].before,bars[0].after);
  if(crossed&&bars.every(b=>[term(b.pin),term(b.before),b.net].every(x=>x.length<10))){
    const names=bars.map(x=>term(x.before));
    const text=(x,y,s,color='#f4fffe',size=18)=>'<text x="'+x+'" y="'+y+'" font-size="'+size+'" fill="'+color+'" text-anchor="middle">'+esc(s)+'</text>';
    const side=after=>{
      const offset=after?292:0;
      const title=after?'新版原理图':'旧版原理图',acc=['#78edcf','#ffd088'];
      const routes=bars.map((b,i)=>{
        const y=60+i*66,Y=after?126-i*66:y,d='M75 '+y+' H111 L175 '+Y+' H209';
        return '<path d="'+d+'" stroke="#0b3035" stroke-width="12"/><path d="'+d+'" stroke="'+acc[i]+'" stroke-width="4"/>'+
         '<circle cx="75" cy="'+y+'" r="5" fill="'+acc[i]+'"/><circle cx="209" cy="'+Y+'" r="5" fill="'+acc[i]+'"/>'+
         text(38,y+6,term(b.pin))+text(247,Y+6,names[after?1-i:i])+text(100,y-12,b.net,acc[i],14);
      });
      return '<g transform="translate('+offset+' 0)">'+text(142,21,title,'#b4d7d0',15)+routes.reverse().join('')+'</g>';
    };
    const alt=bars.map(b=>term(b.pin)+' 从 '+term(b.before)+' 改连 '+term(b.after)).join('，');
    box.innerHTML='<svg role="img" aria-label="'+esc(alt)+'" viewBox="0 0 576 151" font-family="Consolas, Microsoft YaHei, monospace" font-weight="bold" stroke-linejoin="round" fill="none">'+side(false)+side(true)+'</svg><small>交叉点不相连。两版 PCB 文件相同，图中只画出这次互换。</small>';
    box.hidden=false;
  }else if(f.renames.length){
    const summary=f.renames.slice(0,4).map(([a,b])=>{
      const pins=f.changed.filter(x=>x.old===a&&x.now===b);
      const what=pins.length===2?pins.map(p=>term(p.pin)).join(' ↔ '):pins.length+' 个引脚';
      return '<div class="pair"><strong>'+esc(a)+'</strong> → <strong>'+esc(b)+'</strong>　'+esc(what)+'</div>';
    }).join('');
    box.innerHTML='<b>端点集合相同的网名变化</b>'+summary+'<small>端点相同仍需核对网名含义和规则。</small>';box.hidden=false;
  }
}
function edit(m,seed){
  mode=m;by('invalid').textContent='';
  for(const button of by('modes').children)button.setAttribute('aria-pressed',String(m===button.dataset.mode));
  const box=by('editor');
  if(m==='swap'){
    const options=(n)=>'<select aria-label="第 '+(n+1)+' 个引脚"><option value="">选引脚</option>'+
      entry.facts.rows.map((r,i)=>r.old?'<option value="'+i+'"'+(eq(seed?.pins?.[n],r.pin)?' selected':'')+'>'+esc(term(r.pin))+' · '+esc(r.old)+'</option>':'').join('')+'</select>';
    box.innerHTML='<span class="small">按旧版脚号，指定允许对调的两脚</span><div class="twins">'+options(0)+'↔'+options(1)+'</div>';
  }else if(m==='rename'){
    const names=seed?.names||[['','']];
    box.innerHTML='<span class="small">可指定网名。两栏都留空时，仅要求接法不变。</span>'+names.map(([old,next])=>
      '<div class="twins"><input aria-label="原网名" placeholder="原网名" value="'+esc(old)+'">→<input aria-label="新网名" placeholder="新网名" value="'+esc(next)+'"></div>').join('');
  }else box.innerHTML='<span class="small">让工具指出需要补充的要求。</span>';
}
function show(g,manual=false){
  active=g;dirty=false;
  const f=entry.facts,d=decide(f,g);
  by('verdict').dataset.state=d.status;
  by('status').textContent=labels[d.status];
  by('scope').textContent=f.samePCB?'两版 PCB 文件与读数相同':'PCB 未确认一致';
  by('title').textContent=d.title;
  by('reason').textContent=d.reason;
  by('question').textContent=d.question;
  by('next').innerHTML='<b>下一步</b>'+esc(d.next);
  by('why').textContent=f.samePCB&&f.peers.length&&!f.gaps.length&&!f.priorIssues.length?'如果照新版同步，原先按旧接口定义连接的外设可能不再匹配。':'';
  const [sch,pcb]=entry.format[1];
  by('caution').textContent=['整板仍需核对',f.open?f.open+' 脚没有网名':'',f.notices?f.notices+' 项原理图提示':'',
    f.syncNotice?'有图板同步提示':'',pcb.error+sch.error?'文件格式有 '+(pcb.error+sch.error)+' 项错误':'',
    d.warnings.length?d.warnings[0]:''].filter(Boolean).join(' · ');
  by('request').textContent=g.request;
  by('task').textContent=manual?'手动指定的要求':demo?'示例委托':'本次任务原话';
  by('current').textContent='本次核对 · '+(g.mode==='ask'?'先问清要求':g.mode==='swap'?'只互换 '+g.pins.map(term).join(' 和 '):g.names?'仅改 '+g.names.map(x=>x.join(' → ')).join('、'):'仅整理网名，保持接线不变');
  by('hint').textContent=demo?'选“对调 4、5 脚”，再点“指定换脚”和“重新核对”。原话是示例，手动改选后按你的选择判断。':'核对范围以结构化选项为准。若与原话不符，请手动更正。此页不调用模型，也不会写入工程。';
  edit(g.mode,g);
  if(f.sameBoard&&f.samePCB&&!f.gaps.length&&!f.priorIssues.length)draw(f);
  else by('sketch').hidden=true;
  const data=f.changed.slice().sort((a,b)=>Number(d.unexpected.includes(b))-Number(d.unexpected.includes(a)));
  by('count').textContent='两版原理图有 '+data.length+' 个引脚的网名或记录不同'+(d.unexpected.length?' · 其中 '+d.unexpected.length+' 个超出指定范围':'');
  by('table').innerHTML=!data.length?'<p>没有读到引脚网名差异。</p>':'<table><thead><tr><th>引脚</th><th>旧原理图</th><th>新原理图</th><th>PCB 网表</th><th>焊盘</th></tr></thead><tbody>'+
    data.map(x=>'<tr><td class="'+(d.unexpected.includes(x)?'mark':'')+'">'+esc(term(x.pin))+'</td>'+[x.old,x.now,x.pcb,x.pad].map((n,j)=>'<td class="'+(j===1?'mark':'')+'">'+esc(net(n))+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
  by('extra').innerHTML=[...new Set([...d.warnings,'只核对指定改名或两脚互换。没有检查所有布线规则、供电、丝印和外部接口。','电源网名按常见写法提醒，不能穷尽自定义标签。'])].map(s=>'<li>'+esc(s)+'</li>').join('');
  by('fingerprints').innerHTML=entry.revisions.map((sha,n)=>{
    const [a,b]=entry.format[n];
    return '<p>'+(n?'新版':'旧版')+'文件格式 · 原理图 '+a.error+' 错误 / '+a.warning+' 警告，PCB '+b.error+' 错误 / '+b.warning+' 警告</p><code>'+esc(sha)+'</code>';
  }).join('');
  by('goal').disabled=by('save').disabled=false;
}
function choose(n){
  index=n;entry=cases[n];
  by('meta').textContent=(demo?'BP-004 · 人为实验副本':entry.name)+'　·　EDA '+entry.editor;
  by('tabs').hidden=cases.length<2;by('intro').hidden=!demo;
  by('tabs').innerHTML=cases.map((v,i)=>'<button data-index="'+i+'" aria-pressed="'+(i===n)+'">'+esc(v.label)+'</button>').join('');
  by('links').innerHTML=reports?'<a href="before/report.html">旧版完整报告 ↗</a><a href="after/report.html">新版完整报告 ↗</a>':
    '<span class="small">回放数据来自公开 CH340 小板的副本，改动为实验设置。</span>';
  show(entry.intent);
}
function pending(){
  dirty=true;by('goal').disabled=by('save').disabled=true;
  by('invalid').textContent='选项已修改，点下方按钮后更新判断。';
}
by('editor').oninput=pending;
by('modes').onclick=e=>{
  const m=e.target.dataset.mode;if(!m)return;
  edit(m,m===active.mode?active:m===entry.intent.mode?entry.intent:demo&&m==='swap'?entry.exampleSwap:null);
  pending();
};
by('tabs').onclick=e=>{if(e.target.dataset.index!==undefined)choose(Number(e.target.dataset.index))};
by('reset').onclick=()=>choose(index);
by('commit').onclick=()=>{
  try{
    let goal;
    if(mode==='ask')goal={mode,request:'想调整这块板，还没有明确哪些连接可以改。'};
    if(mode==='rename'){
      const names=Array.from(by('editor').querySelectorAll('.twins'),el=>Array.from(el.querySelectorAll('input'),input=>input.value.trim())).filter(pair=>pair.some(Boolean));
      goal=names.length?{mode,names,request:'只改这些网名，其他连接不动。'}:{mode,request:'只改网名，保持所有接线不变。'};
    }
    if(mode==='swap'){
      const pins=Array.from(by('editor').querySelectorAll('select'),s=>s.value===''?null:entry.facts.rows[+s.value].pin);
      if(pins.includes(null)||eq(...pins))throw Error('请选择两个不同的引脚。');
      goal={mode,pins,request:'只互换 '+pins.map(term).join(' 和 ')+'，先不动 PCB。'};
    }
    show(validateIntent(goal),true);
    if(innerWidth<890)by('verdict').scrollIntoView({block:'start'});
  }catch(error){by('invalid').textContent=error.message}
};
by('goal').onclick=()=>{if(!dirty)download(active,'intent')};
by('save').onclick=()=>{
  if(dirty)return;
  const data={schema:entry.schema,demo,revisions:entry.revisions,sourceIntent:entry.intent,appliedIntent:active,
    decision:decide(entry.facts,active),format:entry.format,changed:entry.facts.changed,
    open:entry.facts.open,schematicNotices:entry.facts.notices,samePCB:entry.facts.samePCB};
  download(data,'decision');
};
function download(data,type){
  const link=document.createElement('a');
  link.href=URL.createObjectURL(new Blob([JSON.stringify(data,null,2)],{type:'application/json'}));
  link.download='BoardProof-'+entry.revisions[1].slice(0,10)+'-'+type+'.json';
  link.click();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
};
choose(0);
