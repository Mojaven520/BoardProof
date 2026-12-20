let labRenderer,labState,labModel,benchActive=false,labIndex=-1;
function setupBench(){
  const changed=labIndex!==i;
  labModel=benchModel(q,a);labIndex=i;
  benchActive=!!labModel;
  $('bench').hidden=$('lifecycle').hidden=!benchActive;
  if(changed||!benchActive)$('proof').open=!benchActive;
  if(!benchActive){
    labRenderer?.dispose();
    $('insight').replaceChildren();
    $('lifecycle').replaceChildren();
    return;
  }
  const keys=labModel.keys;
  if(changed||!labState){
    labState={meter:false,flipped:false,measuring:null,power:true,volts:keys?3.3:labModel.voltage,vf:2,flow:true,flat:false,res:{},mask:keys?.closest??0,multi:true};
  }
  const host=$('theater');
  for(const el of host.querySelectorAll('.fakelens'))el.remove();
  host.classList.remove('fallback');
  let fallback=!q.outline;
  if(!fallback){
    try{
      labRenderer??=createBoard(host);
      labRenderer.load(q,a,labModel,partClicked,changed);
    }catch(e){
      fallback=true;
    }
  }
  if(fallback){labRenderer?.dispose();host.classList.add('fallback')}
  labState.fallback=fallback;
  host.querySelector('canvas').hidden=fallback;
  $('homeAngle').hidden=$('top').hidden=fallback;
  $('flow').hidden=fallback||!!keys;
  $('power').hidden=!!keys;
  $('meter').hidden=!!keys;
  $('meter').onclick=()=>{
    labState.meter=!labState.meter;
    labState.flipped=false;
    if(!labState.measuring){
      const target=labModel.leds.find(l=>l.ref===r.repair?.ref||l.state==='reversed')||labModel.leds.at(-1);
      labState.measuring=target.resistor;
    }
    refreshLab();
  };
  $('hint').textContent=fallback?'状态示意 · 未显示立体模型':keys?'点击板上按键 · 可拖动视角':'拖动看角度 · 点击元件查接线';
  $('homeAngle').onclick=()=>{labState.flat=false;labRenderer?.angle(false);$('top').setAttribute('aria-pressed',false)};
  $('top').setAttribute('aria-pressed',labState.flat);
  $('top').onclick=()=>{
    labState.flat=!labState.flat;labRenderer?.angle(labState.flat);
    $('top').setAttribute('aria-pressed',labState.flat);
  };
  $('flow').onclick=()=>{labState.flow=!labState.flow;refreshLab()};
  $('power').onclick=()=>{
    labState.power=!labState.power;refreshLab();
    if($('v'))$('v').dispatchEvent(new Event('input'));
  };
  refreshLab();
}
function partClicked(name){
  if(labState.meter){labState.measuring=name;labState.flipped=false;refreshLab();return}
  const j=labModel.keys?.keys.indexOf(name);
  if(j>=0){toggleSwitch(j);return}
  $('proof').open=true;focusPart(name);
  $('proof').scrollIntoView({behavior:'smooth',block:'start'});
}
function toggleSwitch(j){
  const bit=1<<j;
  labState.mask=labState.multi?labState.mask^bit:labState.mask===bit?0:bit;
  focusPart(labModel.keys.keys[j]);
  refreshLab();
}
function facts(...items){
  $('lifecycle').innerHTML=items.map(([name,title,info],n)=>
    '<article class="fact"><span><i>0'+(n+1)+'</i>'+esc(name)+'</span><b>'+esc(title)+'</b><p>'+esc(info)+'</p></article>').join('');
}
function visualize(opts){
  const {fallback}=labState,host=$('theater');
  if(!fallback){labRenderer.set(opts);return}
  for(const el of host.querySelectorAll('.fakelens'))el.remove();
  const refs=labModel.keys?.keys||labModel.leds.map(l=>l.ref);
  for(const ref of refs){
    const el=document.createElement('button'),on=labModel.keys?opts.down.includes(ref):opts.amps[ref]>0;
    el.textContent=ref+' '+(labModel.keys?on?'按下':'松开':on?'亮':'灭');
    el.className='fakelens'+(on?' on':'');el.onclick=()=>partClicked(ref);host.append(el);
  }
}
function refreshLab(){
  const {volts,power,flow,vf,res,mask,fallback}=labState;
  $('meter').setAttribute('aria-pressed',!!labState.meter);
  if(!labModel.keys&&!fallback)$('hint').textContent=labState.meter?'点击元件切换测量位置':'拖动看角度 · 点击元件查接线';
  $('supply').textContent=power?volts.toFixed(1)+' V　·　'+(labModel.keys?'按键模拟':'点灯模拟'):'电源已断开';
  $('supply').classList.toggle('active',power);
  $('power').setAttribute('aria-pressed',power);
  $('flow').setAttribute('aria-pressed',flow);
  const notice=fallback?'':'板框、焊盘和顶层直线来自工程，元件外观与外接线为示意。';
  const side=$('insight');
  if(labModel.keys){
    const {keys,combos}=labModel.keys;
    const name=s=>s.down.join(' + ')||'全部松开';
    const choices=combos.filter(c=>labState.multi||c.down.length<2);
    const other=c=>choices.filter(t=>t!==c).sort((x,y)=>Math.abs(x.mv-c.mv)-Math.abs(y.mv-c.mv))[0];
    const gap=c=>Math.abs(other(c).mv-c.mv);
    const hardest=choices.reduce((c,d)=>gap(c)<=gap(d)?c:d);
    const c=combos[mask],d=other(c);
    const tied=gap(c)<.0001;
    const u=labModel.keys.uncertainty;
    const bands=u.assessed?choices.map(combo=>u.ranges[combo.mask]):[];
    const risk=bands.some((x,j)=>bands.slice(j+1).some(y=>x.min<=y.max&&y.min<=x.max));
    const caution=u.assessed?(risk?'假设电阻误差 ±1%，不同板子间的读数范围有重叠，需实测后再定阈值。':'假设电阻误差 ±1%，不同按法的范围暂未重叠，仍需考虑采样误差。'):u.reason+'，请复核最接近的两种按法。';
    $('simulationNote').textContent=caution+notice+'仅按网表试算，按 3.3 V 供电、理想开关、采样端无负载计算。立体图不显示底层走线。未实测或验证全部铜皮。';
    side.innerHTML='<div><div class="stepLabel">按键识别<span>'+choices.length+' 种状态</span></div><h1>'+
      (tied?'按法变了，读数却没变':'哪两种按法最难分？')+'</h1><p>'+
      (tied?'在理想模型下，这一路电压无法区分下面两种按法。点一下切换，看哪些按键发生变化。':
        '当前按法和最接近的一组相差 '+gap(c).toFixed(3)+' mV。实际能否区分，还要考虑误差和噪声。')+'</p></div>'+
      '<div class="simkeys">'+keys.map((ref,j)=>btn(ref,j,!!(mask&1<<j))).join('')+'</div>'+
      '<div class="totals"><div class="values"><span>'+esc(name(c))+'</span><strong>'+c.mv.toFixed(2)+' mV</strong></div>'+
      '<div class="values"><span>'+esc(name(d))+'</span><strong>'+d.mv.toFixed(2)+' mV</strong></div></div>'+
      '<button class="mainAction" id="flipKey">切换到另一种按法<span>⇄</span></button>'+
      '<div class="lineup"><button id="modeKey" class="minor">'+(labState.multi?'只看单按':'允许组合键')+'</button>'+
      '<button class="minor" id="closestKey">找最难分的两组</button><button class="minor" id="allUp">松开</button></div>';
    side.querySelector('.simkeys').onclick=e=>{if(e.target.dataset.i!==undefined)toggleSwitch(+e.target.dataset.i)};
    $('flipKey').onclick=()=>{labState.mask=d.mask;refreshLab()};
    $('modeKey').onclick=()=>{labState.multi=!labState.multi;labState.mask=labState.multi?labModel.keys.closest:0;refreshLab()};
    $('allUp').onclick=()=>{labState.mask=0;refreshLab()};
    $('closestKey').onclick=()=>{labState.mask=hardest.mask;refreshLab()};
    const count=new Set(choices.map(u=>u.mv)).size;
    facts(['工程核对',a.match.matched+' 个引脚同网','原理图、PCB 网表和焊盘已逐个对照。'],
      ['模拟结果',choices.length+' 种按法，'+count+' 个读数','包含全部松开。切换单按和组合模式，观察区别。'],
      ['最小电压差',gap(hardest).toFixed(3)+' mV',name(hardest)+' 与 '+name(other(hardest))+' 最接近。']);
    visualize({down:c.down});return;
  }
  const lights=labModel.leds;
  const amps=Object.fromEntries(lights.map(l=>[l.ref,predictLight(l,power?volts:0,vf,res[l.resistor]||l.ohms)]));
  const count=lights.filter(l=>amps[l.ref]>0).length;
  const bad=lights.find(l=>l.state==='reversed'),fix=r.repair;
  const schOnly=!!(a.risks.find(x=>x.state==='reversed'&&x.where==='sch')&&!bad);
  const mixed=lights.length===2&&!bad&&!schOnly&&!fix&&lights[0].ohms!==lights[1].ohms;
  const override=Object.keys(res).length>0;
  let heading,copy,label;
  if(k&&fix){
    heading=fix.pcb?(lights.length===2?'修复后，两颗灯都亮了':'灯的方向改对了'):'原理图和 PCB 对上了';
    copy=fix.pcb?'在副本里把 '+fix.ref+' 转了 180°，正极现在通过电阻接电源，负极接地。原工程保留不动。':'只修正了原理图，PCB 上的灯本来就接对了。板上接线和模拟结果保持原样。';
    label='修复副本 · 已重开复查';
  }else if(bad){
    heading=lights.length===2&&count===1?'两颗灯，为什么只亮一颗？':bad.ref+' 为什么不亮？';
    copy=bad.ref+' 的正负极接反了。'+(a.drcOK?'原理图和 PCB 的接法一致，两边的规则检查都没报错。':'这条支路的电源经电阻接到了灯的负极。');
    label='原工程 · 发现反接';
  }else if(schOnly){
    heading='灯能点亮，原理图却画反了';
    copy='PCB 的灯脚方向正确。反接发生在原理图上，直接同步可能把错误带到板上。';
    label='原工程 · 图板不一致';
  }else if(mixed){
    heading=override?'换成相同电阻，再比一次':'灯都亮了，电流差多少？';
    copy=override?'假设两条支路阻值和灯的压降都一样，估算电流也会一样。这次试算不会修改原工程。':'两路电阻不一样。点击下方按钮，试试把两颗电阻换成相同的阻值，再比较电流。';
    label=override?'试算 · 未改工程':'原工程 · 电流对比';
  }else{
    heading=lights.length===1?'这颗灯的方向正确':'各条灯支路的方向正确';
    copy='电源通过各自的电阻接到灯的正极。你可以改变模拟电压，查看支路电流。';
    label='原工程 · 支路检查';
  }
  if(!power){heading='模拟电源已断开';copy='板上的灯都熄灭了。打开模拟通电开关，重新观察电流。'}
  else if(volts<=vf){heading='模拟电压没有超过灯的压降';copy='在当前简化模型中，所有支路的电流都为零。'}
  const list=lights.map(l=>'<div class="values"><span class="bulblet '+(amps[l.ref]>0?'on':'')+'">'+esc(l.ref+'　'+l.resistor+' · '+rlabel(res[l.resistor]||l.ohms))+'</span><strong>'+amps[l.ref].toFixed(2)+' mA</strong></div>').join('');
  const action=fix?(k?'回看修复前':'切换到修复后'):mixed?(override?'恢复原来的电阻':'试用相同的电阻'):'查看每只脚的接线';
  const note=fix?'对照修复前后的两份工程，原文件保持不动。':mixed?'仅在本页试算，未写入工程。':'点击板上的元件可以直接定位引脚。';
  side.innerHTML='<div><div class="stepLabel'+(k||!bad&&!schOnly?' green':'')+'">'+esc(label)+'<span>预计点亮 '+count+' / '+lights.length+'</span></div>'+
    '<h1>'+esc(heading)+'</h1><p>'+esc(copy)+'</p></div>'+
    '<div class="totals">'+list+'</div>'+
    '<div><button class="mainAction" id="switchVersion">'+action+'<span>'+(k?'↶':'→')+'</span></button>'+
    '<div class="olabel">'+esc(note)+'</div></div>';
  $('switchVersion').onclick=()=>{
    if(fix){selectCase(i,k?0:1);$('switchVersion').focus({preventScroll:true})}
    else if(mixed){
      labState.res=override?{}:Object.fromEntries(lights.map(l=>[l.resistor,lights[0].ohms]));
      refreshLab();if($('v'))$('v').dispatchEvent(new Event('input'));
    }else partClicked((bad||lights[0]).ref);
  };
  const supplyNote=a.pcb.hi==='VIN'?'VIN 未标明电压，默认按 5 V 试算。请核对实际供电、电流与额定功率。':'';
  $('simulationNote').textContent=supplyNote+notice+'灯光和读数为理想模型估算，假设正向压降 '+vf.toFixed(1)+' V，反接时忽略漏电和击穿。未实物通电。';
  const trouble=bad||lights.find(l=>l.ref===(fix?.ref||a.risks.find(x=>x.where==='sch')?.ref))||lights[0];
  const f1=['嘉立创检查',q.schErrors.length+' 项原理图提示，'+q.drc.count+' 项 PCB 违规',a.drcOK?'规则检查不包含这颗灯是否按预期点亮。':'两张图有差异，先确认应该保留哪一边。'];
  const f2=k&&fix?['修复范围',fix.ref+' 已旋转 180°',fix.pcb?'原理图和 PCB 都改了这颗灯的朝向。':'仅旋转原理图上的灯，PCB 保持不动。']:
    bad||schOnly?['找到原因',trouble.ref+' 正极接到了地',schOnly?'只有原理图接错，当前 PCB 的方向正确。':'按供电指示灯用途，正极应通过 '+trouble.resistor+' 接电源。']:
    ['支路检查',lights.length+' 颗灯独立限流','电流依赖阻值和灯的压降，亮度需要实测。'];
  const f3=fix?['副本复查',fix.tracks+' 段走线未变','工程重开后，'+fix.pins+' 个引脚的网络全部对上。']:
    ['引脚核对',a.match.matched+' 个引脚同网','从原理图、PCB 网表和实际焊盘三处交叉核对。'];
  facts(f1,f2,f3);
  const points=labState.meter?meterPanel(lights,fix):null;
  visualize({power,flow,amps,points,res:Object.fromEntries(lights.map(l=>[l.resistor,res[l.resistor]||l.ohms]))});
}
function meterPanel(lights,fix){
  const {measuring,volts,vf,flipped,power,res}=labState;
  const reading=meterReading(labModel,a.pcb,q.parts,measuring,power?volts:0,vf,flipped,res);
  if(!reading)return null;
  const targets=[...lights.flatMap(l=>[[l.resistor,'电阻'],[l.ref,'灯']]),[a.pcb.jack,'电源']];
  const kind=targets.find(t=>t[0]===measuring)[1];
  const {dv,points,mode}=reading;
  let help;
  if(!power)help='模拟电源已经断开。在这个无储能的简化电路里，两个测点的电位都为零。';
  else if(mode==='input')help='这是电源两脚之间的电压。对调表笔，读数的正负号会改变。';
  else if(mode==='lamp'){
    const led=lights.find(l=>l.ref===measuring);
    const reverse=led.state==='reversed';
    help='红笔接'+(flipped?'负极':'正极')+'，黑笔接'+(flipped?'正极':'负极')+'。'+
      (reverse?'灯的正极电位比负极低，按模型不会正常发光。':volts<=vf?'供电没有超过假定的正向压降。':'灯的正极电位高于负极。试试测旁边的电阻。');
  }else{
    const l=lights.find(l=>l.resistor===measuring);
    const n=res[l.resistor]||l.ohms;
    help=Math.abs(dv)<.0001?'电阻两端电位相同，模型里这一路没有电流。'+
      (l.state==='reversed'?'再点 '+l.ref+'，看灯的正负极电压。':'请核对模拟电源和假定的正向压降。'):
      '电阻两端相差 '+Math.abs(dv).toFixed(2)+' V，除以 '+rlabel(n)+'，得到约 '+(Math.abs(dv)*1000/n).toFixed(2)+' mA。';
  }
  const fmt=v=>(v<0?'−':'')+Math.abs(v).toFixed(2)+' V';
  $('insight').innerHTML='<div class="stepLabel">模拟万用表 · '+esc(k?'修复后':'原工程')+
    '<button id="exitMeter" class="minor">回到点灯</button></div>'+
    '<div class="display"><div class="lineup"><small>直流电压　'+esc(measuring+' '+kind)+'</small><button id="swapProbe">对调表笔 ⇄</button></div>'+
    '<b>'+fmt(dv)+'</b><div class="reads">'+points.map((p,j)=>'<span>'+(j?'黑笔':'红笔')+' '+esc(measuring+'.'+p.id)+'  '+fmt(p.volts)+'</span>').join('')+'</div></div>'+
    '<div class="meterChoice">'+targets.map(([ref,t],j)=>btn(ref+' '+t,j,measuring===ref)).join('')+'</div>'+
    '<p id="explain">'+esc(help)+'</p><button class="mainAction" id="switchVersion">'+(fix?(k?'对比修复前':'对比修复后'):'回到点灯')+'<span>→</span></button>';
  $('exitMeter').onclick=()=>{labState.meter=false;refreshLab()};
  $('switchVersion').onclick=()=>{if(fix)selectCase(i,k?0:1);else $('exitMeter').click()};
  $('swapProbe').onclick=()=>{labState.flipped=!labState.flipped;refreshLab()};
  $('insight').querySelector('.meterChoice').onclick=e=>{
    if(e.target.dataset.i!==undefined)partClicked(targets[+e.target.dataset.i][0]);
  };
  return points;
}
