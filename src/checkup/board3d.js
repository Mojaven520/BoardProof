// Board-space dimensions in mils. Positions and top-layer straight traces come
// from EDA. The package bodies, header leads and solder mask are illustrations.
function createBoard(host){
  const T=BP3,canvas=host.querySelector('canvas');
  const gl=canvas.getContext('webgl2',{alpha:true,antialias:true,preserveDrawingBuffer:true});
  if(!gl)throw Error('WebGL2 unavailable');
  const renderer=new T.WebGLRenderer({canvas,context:gl,alpha:true,antialias:true});
  renderer.setPixelRatio(Math.min(2,devicePixelRatio||1));
  renderer.shadowMap.enabled=true;
  renderer.shadowMap.type=T.PCFSoftShadowMap;
  const scene=new T.Scene(),camera=new T.OrthographicCamera(-1,1,1,-1,1,20000);
  const pm=new T.PMREMGenerator(renderer),room=new T.RoomEnvironment();
  const env=pm.fromScene(room,.03);
  scene.environment=env.texture;scene.environmentIntensity=.68;
  room.dispose();pm.dispose();
  scene.add(new T.HemisphereLight(0xf2ffff,0xd6c6ab,.94));
  const key=new T.DirectionalLight(0xfff7e8,2.3);
  key.position.set(-720,1940,800);key.castShadow=true;
  key.shadow.mapSize.set(2048,2048);key.shadow.bias=-.00025;key.shadow.normalBias=.85;
  scene.add(key);
  const rim=new T.DirectionalLight(0xd9f9ff,1.5);
  rim.position.set(450,480,-840);scene.add(rim);
  const mat=(color,metalness=0,roughness=.55,extra={})=>new T.MeshStandardMaterial({color,metalness,roughness,...extra});
  const add=(parent,geo,material,x,y,z)=>{
    const mesh=new T.Mesh(geo,material);mesh.position.set(x,y,z);
    mesh.castShadow=mesh.receiveShadow=true;parent.add(mesh);return mesh;
  };
  const box=(o,m,x,y,z,a,b,c,r=0)=>add(o,r?new T.RoundedBoxGeometry(a,b,c,2,r):new T.BoxGeometry(a,b,c),m,x,y,z);
  const cylinder=(o,m,x,y,z,r,t)=>add(o,new T.CylinderGeometry(r,r,t,44),m,x,y,z);
  const plane=(o,m,x,y,z,a,b)=>{
    const t=add(o,new T.PlaneGeometry(a,b),m,x,y,z);
    t.rotation.x=-Math.PI/2;t.castShadow=false;return t;
  };
  const lamps=new Map(),contacts=new Map(),resistors=new Map(),tags=host.querySelector('.pinLayer');
  const svg=host.querySelector('.routeLayer');
  let board,model,w,h,cx,cy,viewWidth,viewHeight,action,active=false;
  let probes=null;
  let yaw=.255,tilt=.70,powered=true,flows=true;
  function dispose(){
    if(!board)return;
    scene.remove(board);
    const mats=new Set();
    board.traverse(m=>{if(m.geometry)m.geometry.dispose();if(m.material)mats.add(m.material)});
    for(const m of mats){m.map?.dispose();m.dispose()}
    lamps.clear();resistors.clear();contacts.clear();tags.replaceChildren();svg.innerHTML='';
    board=null;active=false;
  }
  function surface(width,height,paint){
    const c=document.createElement('canvas');
    const scale=Math.min(2.4,3200/Math.max(width,height));
    c.width=Math.round(width*scale);c.height=Math.round(height*scale);
    const ctx=c.getContext('2d');ctx.scale(scale,scale);paint(ctx);
    const tex=new T.CanvasTexture(c);
    tex.anisotropy=Math.min(8,renderer.capabilities.getMaxAnisotropy());
    tex.colorSpace=T.SRGBColorSpace;return tex;
  }
  function label(value){
    let n=value,exp=0;while(n>=100&&n%10===0){n/=10;exp++}
    const txt=n<100?String(n)+exp:String(value);
    return surface(190,113,c=>{
      c.fillStyle='#151719';c.fillRect(0,0,190,113);c.fillStyle='#f2eee9';
      c.textAlign='center';c.textBaseline='middle';c.font='bold 72px Consolas, monospace';c.fillText(txt,95,58);
    });
  }
  function load(read,analysis,input,handler,reset){
    dispose();
    model=input;action=handler;
    if(reset){yaw=model.keys ? .10 : .255;tilt=model.keys ? .49 : .70}
    const [minX,minY,maxX,maxY]=read.outline;
    w=maxX-minX;h=maxY-minY;cx=(maxX+minX)/2;cy=(maxY+minY)/2;
    const size=Math.max(w,h);
    Object.assign(key.shadow.camera,{left:-size*.78,right:size*.78,top:size*.78,bottom:-size*.78,near:10,far:5000});
    key.shadow.camera.updateProjectionMatrix();
    board=new T.Group();scene.add(board);
    const ledByRef=new Map((model.leds||[]).map(o=>[o.ref,o]));
    const resByRef=new Map(analysis.resistors.map(o=>[o.ref,o.ohms]));
    const endpoints=read.parts.map(p=>{
      const pts=p.pads.map(([,net,x,y])=>({net,x:x-cx,z:cy-y}));
      return {...p,pts,x:pts.reduce((s,t)=>s+t.x,0)/pts.length,z:pts.reduce((s,t)=>s+t.z,0)/pts.length};
    });
    function stencil(c){
      const g=c.createLinearGradient(0,0,w,h);
      g.addColorStop(0,'#127a63');g.addColorStop(.6,'#076550');g.addColorStop(1,'#044437');
      c.fillStyle=g;c.fillRect(0,0,w,h);
      c.save();c.translate(w/2,h/2);
      c.lineCap='round';c.lineJoin='round';
      for(const [,layer,x,y,u,v,width] of read.tracks){
        if(layer!==1)continue;
        for(const [extra,color] of [[5,'#063d30'],[2,'#5ba987'],[0,'#348660']]){
          c.strokeStyle=color;c.lineWidth=width+extra;
          c.beginPath();c.moveTo(x-cx,cy-y);c.lineTo(u-cx,cy-v);c.stroke();
        }
      }
      let seed=211;
      function rand(){seed=(seed*16807)%2147483647;return seed/2147483647}
      c.globalAlpha=.09;
      for(let j=0;j<50000;j++){
        c.fillStyle=j%2?'#e1f8c2':'#003528';c.fillRect(rand()*w-w/2,rand()*h-h/2,1,1);
      }
      c.globalAlpha=1;
      c.fillStyle='#f6fff8';c.strokeStyle='#d9ffed';c.lineWidth=3;c.textAlign='center';c.textBaseline='middle';
      const type=(text,x,z,n=32)=>{c.font='bold '+n+'px Consolas, monospace';c.fillText(text,x,z)};
      for(const p of endpoints){
        const led=ledByRef.has(p.ref),rs=resByRef.has(p.ref),sw=p.code==='C71845';
        const dx=Math.max(...p.pts.map(t=>Math.abs(t.x-p.x))),dz=Math.max(...p.pts.map(t=>Math.abs(t.z-p.z)));
        if(led||rs){
          type(p.ref,p.x,p.z-dz-60,model.keys?39:36);
          c.strokeRect(p.x-dx-29,p.z-dz-27,dx*2+58,dz*2+54);
          if(led){
            for(const [j,point] of p.pts.entries())type(j===0?'+':'−',p.x+(point.x-p.x)*1.24,p.z+(point.z-p.z)*1.24+(!dz?51:0),34);
          }
        }else if(sw){
          type(p.ref,p.x,p.z+168,46);c.strokeRect(p.x-139,p.z-108,278,216);
        }else{
          type(p.ref,p.x,p.z-dz-99,40);
          for(const [j,pt] of p.pts.entries())type(pt.net==='GND'?'−':j===0?'+':'S',p.x-90,pt.z,41);
          c.strokeRect(p.x-60,p.z-dz-60,120,dz*2+120);
        }
      }
      c.restore();
    }
    const gold=mat(0xffbb4b,.83,.21),silver=mat(0xdad8d1,.82,.3),plastic=mat(0x191d21,.05,.56);
    const porcelain=mat(0xfff8ec,.05,.4);
    box(board,mat(0x164f41,.04,.69),0,-26,0,w,51,h,6);
    box(board,mat(0xa48248,.17,.48),0,-32,0,w+.3,2,h+.3,1);
    plane(board,mat(0xffffff,.10,.56,{map:surface(w,h,stencil)}),0,0,0,w,h);
    const floor=surface(800,600,c=>{
      c.shadowColor='rgba(0,0,0,.99)';c.shadowBlur=71;c.shadowOffsetY=28;c.fillStyle='#0d2520';c.fillRect(98,99,604,402);
    });
    plane(board,new T.MeshBasicMaterial({map:floor,transparent:true,opacity:.52,depthWrite:false}),14,-69,-3,w*1.32,h*1.49).receiveShadow=false;
    for(const p of endpoints){
      const led=ledByRef.get(p.ref),rs=resByRef.get(p.ref),sw=p.code==='C71845';
      const group=new T.Group();group.position.set(p.x,1,p.z);board.add(group);
      group.userData.ref=p.ref;
      const angle=Math.atan2(p.pts[1].z-p.pts[0].z,p.pts[1].x-p.pts[0].x);
      if(led||rs||sw)group.rotation.y=-angle;
      for(const pt of p.pts){
        if(led||rs)box(board,silver,pt.x,3,pt.z,38,6,42,3).rotation.y=-angle;
        else if(sw)box(board,silver,pt.x,3,pt.z,80,6,78,3).rotation.y=-angle;
      }
      if(led||rs){
        for(const sign of [-1,1])box(group,silver,sign*30,15,0,17,24,37,3);
        box(group,porcelain,0,14,0,56,21,35,3);
        if(rs){
          const top=plane(group,mat(0xffffff,.02,.6,{map:label(rs)}),0,26,0,46,34);
          if(Math.abs(angle)>2)top.rotation.z=Math.PI;
          resistors.set(p.ref,{top,value:rs});
        }else{
          box(group,mat(0xf1b72b,.65,.25),0,27,0,42,4,33,1);
          const core=box(group,mat(0xb2a07e,.1,.3),0,31,0,34,10,27,4);
          box(group,mat(0x374738,.08,.52),18,31,0,5,7,33,1);
          const lens=box(group,mat(0xfff8dd,.05,.19,{transparent:true,opacity:.38}),0,34,0,44,15,36,6);
          lens.castShadow=false;
          const glow=document.createElement('span');glow.className='ledlight';tags.append(glow);
          const tag=document.createElement('button');tag.className='boardtag';tag.onclick=()=>action(p.ref);tags.append(tag);
          lamps.set(p.ref,{group,core,lens,tag,glow,led});
        }
      }else if(sw){
        box(group,plastic,0,32,0,194,63,179,12);box(group,silver,0,65,0,187,12,175,7);
        for(const x of [-72,72])for(const z of [-65,65])cylinder(group,plastic,x,77,z,12,13);
        cylinder(group,plastic,0,76,0,62,13);
        const button=cylinder(group,mat(0xf3c655,.1,.54),0,99,0,49,50);
        contacts.set(p.ref,button);
      }else{
        for(const [idx,pt] of p.pts.entries()){
          const x=pt.x-p.x,z=pt.z-p.z;
          cylinder(group,gold,x,3,z,42,4);box(group,plastic,x,34,z,97,60,97,10);
          box(group,gold,x,130,z,24,180,24,3);
          box(group,mat(0x242932,.16,.47),x,166,z,77,147,78,9);
          const sign=idx===0?-1:1;
          const path=new T.CatmullRomCurve3([[x,225,z],[x-8,263,z+sign*16],[x-102,289,z+sign*97],[x-298,241,z+sign*128],[x-1650,84,z+sign*40]].map(a=>new T.Vector3(...a)));
          const color=idx===0?0xc82f20:pt.net==='GND'?0x22242b:0xd99f28;
          add(group,new T.TubeGeometry(path,52,17,16,false),mat(color,.07,.45),0,0,0);
        }
      }
    }
    active=true;
  }
  function project(x,y,z){
    const p=new T.Vector3(x,y,z).applyMatrix4(board.matrixWorld).project(camera);
    return [Math.round((p.x+1)*viewWidth/2),Math.round((1-p.y)*viewHeight/2)];
  }
  function paint(){
    if(!active||!host.clientWidth||!host.clientHeight)return;
    const width=host.clientWidth,height=host.clientHeight;
    if(viewWidth!==width||viewHeight!==height){
      renderer.setSize(width,height,false);
      viewWidth=width;viewHeight=height;
    }
    board.rotation.order='YXZ';
    board.rotation.y=yaw;
    // The Y axis points away from the board. Tilt the camera, not the labels.
    const a=Math.abs(Math.sin(yaw)),b=Math.abs(Math.cos(yaw));
    const uw=w*b+h*a,uh=(h*b+w*a)*Math.cos(tilt)+Math.sin(tilt)*117;
    const ratio=Math.min(width*(model.keys ? .87 : .79)/uw,height*.795/uh);
    const vx=width/ratio/2,vy=height/ratio/2;
    const offset=model.keys?0:.032*uw;
    camera.position.set(offset,Math.cos(tilt)*4500,Math.sin(tilt)*4500);
    camera.up.set(0,0,-1);camera.lookAt(offset,0,0);
    Object.assign(camera,{left:-vx,right:vx,top:vy,bottom:-vy});
    camera.updateProjectionMatrix();camera.updateMatrixWorld();
    renderer.render(scene,camera);
    svg.setAttribute('viewBox','0 0 '+width+' '+height);
    let lines='';
    for(const {led,group,glow,tag,current} of lamps.values()){
      const [x,y]=project(group.position.x,42,group.position.z);
      const set=(el,u,v)=>{el.style.left=u+'px';el.style.top=v+'px'};
      set(glow,x,y);
      const tx=Math.round(Math.min(width-(width>450?50:39),x+Math.min(136,width*.19)));
      set(tag,tx,y);
      const start=x+Math.min(26,width*.047),end=tx-tag.offsetWidth/2;
      if(end>start+3)lines+='<path d="M'+start+' '+y+' H'+end+'" stroke="#f8fff4" stroke-width="3.3"/><path d="M'+start+' '+y+' H'+end+'" stroke="#314a48" stroke-width="1.2"/>';
      if(current>0&&powered&&flows){
        for(const segment of led.route){
          const pts=segment.map(([u,v])=>project(u-cx,4,cy-v));
          // Keep the overlaid current dashes clear of the package bodies.
          for(const end of [0,pts.length-1]){
            const pos=pts[end],next=pts[end===0?1:end-1];
            const len=Math.hypot(next[0]-pos[0],next[1]-pos[1])||1;
            const delta=Math.min(.43,Math.min(20,width*.026)/len);
            pos[0]+=(next[0]-pos[0])*delta;
            pos[1]+=(next[1]-pos[1])*delta;
          }
          const path=pts.map(t=>t.join(' ')).join(' L');
          lines+='<path class="liveTrace" d="M'+path+'"/><path class="pulse" d="M'+path+'"/>';
        }
      }
    }
    if(probes){
      const tips=probes.map(p=>project(p.x-cx,12,cy-p.y));
      tips.forEach(([x,y],j)=>{
        const side=(tips[0][0]<tips[1][0])===(j===0)?-1:1;
        const color=j===0?'#e83523':'#1b2130',k=Math.min(1,width/660);
        const length=Math.min(108,Math.max(56,(height-y)*.6));
        const dx=side*length*.68,dy=length;
        const line='M'+x+' '+y+' l'+dx+' '+dy;
        const lead='M'+(x+dx)+' '+(y+dy)+' q'+(dx*.4)+' '+dy*.4+' '+dx*2.2+' '+dy*4;
        const wire=(d,stroke,sw)=>'<path d="'+d+'" stroke="'+stroke+'" stroke-width="'+sw+'"/>';
        const body='M'+(x+dx*.35)+' '+(y+dy*.35)+' L'+(x+dx)+' '+(y+dy);
        lines+=wire(lead,'#ffffffad',9*k)+wire(lead,color,6*k)+wire(line,'#373637',6*k)+wire(line,'#dfe0dd',4*k)+
          wire(body,'#ffffffb8',18*k)+wire(body,color,15*k)+wire('M'+(x+dx*.39)+' '+(y+dy*.39)+' l'+dx*.04+' '+dy*.04,color,22*k)+
          '<circle cx="'+x+'" cy="'+y+'" r="'+Math.max(4,7*k)+'" fill="'+color+'" stroke="white" stroke-width="1.7"/>';
      });
    }
    svg.innerHTML=lines;
  }
  function set({amps={},down=[],power=true,flow=true,res={},points=null}){
    probes=points;
    powered=power;flows=flow;
    for(const [ref,lamp] of lamps){
      const ma=power?amps[ref]||0:0,on=ma>0;
      lamp.current=ma;
      lamp.tag.classList.toggle('on',on);
      lamp.tag.textContent=ref+'  '+(!power?'断电':on?'亮':'灭');
      lamp.glow.style.opacity=probes&&on ? .30 : on?Math.min(1,.12+Math.pow(ma/3,.6)):0;
      lamp.glow.style.setProperty('--light',Math.min(1.28,.47+ma*.2));
      lamp.core.material.emissive.set(on?0xff3216:0);
      lamp.core.material.emissiveIntensity=on?2.1:0;
      lamp.lens.material.color.set(on?0xff391e:0xfff8df);
    }
    for(const [ref,button] of contacts){
      const pressed=down.includes(ref);
      button.position.y=pressed?78:99;button.material.color.set(pressed?0xef552e:0xffc651);
    }
    for(const [ref,n] of Object.entries(res)){
      const item=resistors.get(ref);
      if(!item||item.value===n)continue;
      item.value=n;item.top.material.map.dispose();item.top.material.map=label(n);item.top.material.needsUpdate=true;
    }
    paint();
  }
  let drag=null;
  canvas.onpointerdown=e=>{
    if(e.button!==0)return;
    drag={x:e.clientX,y:e.clientY,yaw,tilt};canvas.setPointerCapture(e.pointerId);
  };
  canvas.onpointermove=e=>{
    if(!drag)return;
    yaw=Math.max(-.54,Math.min(.54,drag.yaw+(e.clientX-drag.x)*.004));
    tilt=Math.max(.003,Math.min(1.04,drag.tilt+(e.clientY-drag.y)*.005));
    paint();
  };
  canvas.onpointercancel=()=>drag=null;
  canvas.onpointerup=e=>{
    if(!drag)return;
    const moved=Math.hypot(e.clientX-drag.x,e.clientY-drag.y);
    drag=null;
    if(moved>4||!active)return;
    const rc=new T.Raycaster(),rect=canvas.getBoundingClientRect();
    rc.setFromCamera({x:(e.clientX-rect.left)*2/rect.width-1,y:1-(e.clientY-rect.top)*2/rect.height},camera);
    for(const hit of rc.intersectObjects(board.children,true)){
      let obj=hit.object;
      while(obj&&!obj.userData.ref)obj=obj.parent;
      if(obj){action(obj.userData.ref);break}
    }
  };
  new ResizeObserver(paint).observe(host);
  return {load,set,dispose,angle(flat){
    yaw=flat?0:model.keys ? .10 : .255;tilt=flat ? .003 : model.keys ? .49 : .70;
    paint();
  }};
}
