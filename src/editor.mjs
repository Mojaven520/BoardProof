// Serialized as a single async function for "lceda-pro invoke". Keep it self-contained.
// The host CLI supplies the action, validated part numbers and private output path.
export async function editor(eda, { action, rows, screenshots }) {
  const ec = eda.dmt_EditorControl;
  const S = eda.sch_PrimitiveComponent, P = eda.pcb_PrimitiveComponent;
  const wait = ms => new Promise(done =>
    eda.sys_Timer.setTimeoutTimer('boardproof-' + Math.random(), ms, done));
  function need(value, message) {
    if (!value) throw Error(message);
    return value;
  }
  let board;
  for (let i = 0; i < 35; i++) {
    if (await eda.dmt_Project.waitForReady(undefined, 1000)) {
      const boards = await eda.dmt_Board.getAllBoardsInfo();
      if (boards.length === 1 && boards[0].schematic?.page?.length === 1 && boards[0].pcb?.uuid) {
        board = boards[0];
        break;
      }
    }
    await wait(300);
  }
  need(board, '未加载单页工程，请检查专业版的本地工程模式');
  async function focus(uuid) {
    const tab = need(await ec.openDocument(uuid), '打开文档失败');
    need(await ec.waitForDocumentReady(tab, 12000) && await ec.activateDocument(tab), '文档未就绪');
    return tab;
  }
  async function image(tab, name) {
    if (!screenshots) return;
    if (name==='schematic') {
      const file=await eda.sch_ManufactureData.getPngFile('schematic.png',{width:1800});
      need(file?.size && file.name.toLowerCase().endsWith('.png') &&
        await eda.sys_FileSystem.saveFileToFileSystem(screenshots+'/schematic.png',file),
        '单页原理图 PNG 导出失败');
      return;
    }
    await wait(300);
    need(await ec.zoomToRegion(-60,960,635,-35,tab), '缩放失败');
    await wait(650);
    const blob = await ec.getCurrentRenderedAreaImage(tab);
    need(blob?.size && await eda.sys_FileSystem.saveFileToFileSystem(
      screenshots + '/' + name + '.png',blob), '视图导出失败');
  }
  function pins(text) {
    return Object.values(JSON.parse(text).components).map(c => {
      const map = c.pinInfoMap ?? c.pins;
      need(map && Object.keys(map).length === 2 && map[1] && map[2], '遇到非双引脚器件');
      return [c.props.Designator, c.props['Supplier Part'],map[1].net,map[2].net];
    }).sort((a,b) => a[0].localeCompare(b[0]));
  }
  async function settle() {
    const state=await eda.sch_Document.waitForAllDocsConsistent();
    need(state?.ok,'等待原理图数据同步超时');
  }
  async function schematic() {
    await settle();
    const drc = await eda.sch_Drc.check(true,false,true);
    need(Array.isArray(drc), '原理图 DRC 未返回明细');
    return { errors: drc.map(d => [d.type,d.rule]), pins: pins(await eda.sch_Netlist.getNetlist()) };
  }
  async function layout() {
    const drc = await eda.pcb_Drc.checkDetailed({includeGroups:true});
    const rat = await eda.pcb_Document.getRatlines();
    return {
      drc: drc.state, violations: drc.totalCount, failedItems: drc.failedItems, unrouted: rat.total,
      pins: pins(await eda.pcb_Net.getNetlist()),
      parts: (await P.getAll()).map(c => [
        c.getState_Designator(), c.getState_SupplierId(), c.getState_X(), c.getState_Y(),
        c.getState_Rotation(), c.getState_PrimitiveLock(), c.getState_Layer()
      ]).sort((a,b) => a[0].localeCompare(b[0])),
      outline: (await eda.pcb_PrimitivePolyline.getAll(undefined,11)).map(a =>
        [a.getState_PrimitiveLock(), a.getState_Polygon().getSource()]),
      top: (await eda.pcb_PrimitiveLine.getAll(undefined,1)).map(l => [
        l.getState_Net(), l.getState_StartX(), l.getState_StartY(), l.getState_EndX(),
        l.getState_EndY(), l.getState_LineWidth()
      ])
    };
  }
  const schTab = await focus(board.schematic.page[0].uuid);
  if (action === 'read') {
    const sch = await schematic();
    await image(schTab,'schematic');
    const tab = await focus(board.pcb.uuid);
    const pcb = await layout();
    await image(tab,'pcb');
    return {sch,pcb};
  }
  if (action === 'reverse') {
    const d = (await S.getAll()).find(c => c.getState_Designator() === 'D2');
    need(d && d.getState_SupplierId() === 'C2286', '缺少测试器件 D2');
    need(await S.modify(d.getState_PrimitiveId(),{rotation:270}), '反接测试失败');
    await settle();
    need(await eda.sch_Document.save(), '测试副本保存失败');
    return await schematic();
  }
  const adding = action === 'extend';
  need(adding || action === 'draw','未知编辑请求');
  if (!adding) {
    // In 4.1.128, document readiness can precede the default sheet insertion.
    // An earlier create() can return an ID that disappears as the frame loads.
    let initialized=false;
    for (let i=0;i<80;i++) {
      if ((await S.getAll()).some(c=>c.getState_ComponentType()==='sheet')) {
        initialized=true;
        break;
      }
      await wait(150);
    }
    need(initialized, '默认图框未加载，已停止放置器件');
    await settle();
  }
  const existing = (await S.getAll()).filter(x=>x.getState_Designator());
  need(existing.length === (adding ? 3 : 0),'起始原理图不符合样板条件');

  async function place(ref,x,y,mirror=false) {
    const code = rows.find(r=>r[0] === ref)[1];
    const d = await eda.lib_Device.getByLcscIds(code);
    need(d?.otherProperty?.['Supplier Part'] === code && d.footprint?.uuid,
      '查不到带封装的器件 ' + code + '，请检查系统库连接');
    const c = need(await S.create(d,x,y,undefined,0,mirror,true,true),'无法放置 '+ref);
    const id = c.getState_PrimitiveId();
    // Creation may return before the editor can resolve the new ID.
    await settle();
    let placed;
    for (let i=0; i<20; i++) {
      placed=(await S.getAll()).find(p=>p.getState_PrimitiveId()===id);
      if(placed) break;
      await wait(150);
    }
    need(placed,ref+' 未在原理图中出现');
    const rotation=ref.startsWith('D') ? 90 : 0;
    if (placed.getState_Designator()!==ref || placed.getState_Rotation()!==rotation) {
      need(await S.modify(placed,{designator:ref,rotation}), '无法设置 '+ref);
      await settle();
    }
    const actual = await S.getAllPinsByPrimitiveId(id);
    for (const p of actual) {
      const first = p.getState_PinNumber() === '1';
      const [dx,dy] = ref === 'J1' ? [20,first?5:-5] :
        ref.startsWith('D') ? [0,first?20:-20] : [first?-20:20,0];
      need(p.getState_X() === x+dx && p.getState_Y() === y+dy,
        ref + ' 引脚几何变化，已停止布线');
      if (ref.startsWith('D')) need(p.getState_PinName()===(first?'A':'K'), 'LED 引脚定义变化');
    }
    need(actual.length===2,'引脚数量变化');
  }
  async function wire(path,net) {
    need(await eda.sch_PrimitiveWire.create(path,net),'原理图连线失败');
  }
  if (!adding) {
    await place('J1',350,455,true);
    await place('R1',550,540);
    await place('D1',710,460);
    await wire([370,460,430,460,430,540,530,540],'VIN');
    await wire([570,540,710,540,710,480],'LED_A');
    await wire([370,450,430,450,430,380,710,380,710,440],'GND');
  } else {
    await place('R2',550,665);
    await place('D2',910,460);
    await wire([430,540,430,665,530,665]);
    await wire([570,665,910,665,910,480],'LED_B');
    await wire([710,380,910,380,910,440]);
  }
  need(await eda.sch_Document.save(),'原理图保存失败');
  const sch = await schematic();
  const matches = actual => actual.length === rows.length &&
    rows.every(row=>actual.some(p=>row.every((v,i)=>v===p[i])));
  need(!sch.errors.length && matches(sch.pins), '导入前核验失败 '+JSON.stringify(sch));
  await focus(board.pcb.uuid);
  need(await eda.pcb_Document.importChanges(undefined,true),'PCB 导入变更失败');
  for (let i=0; i<15 && (await P.getAll()).length!==rows.length; i++) await wait(300);
  need(matches(pins(await eda.pcb_Net.getNetlist())), '导入后的焊盘网络不符合要求');

  async function position(ref,x,y,rotation,ty,lock=false) {
    const c = (await P.getAll()).find(c=>c.getState_Designator()===ref);
    const id = need(c,'PCB 缺少 '+ref).getState_PrimitiveId();
    need(await P.modify(id,{x,y,rotation,primitiveLock:lock}), '器件定位失败 '+ref);
    const a = (await eda.pcb_PrimitiveAttribute.getAll(id,3)).find(a=>a.getState_Key()==='Designator');
    need(a && await eda.pcb_PrimitiveAttribute.modify(a.getState_PrimitiveId(),
      {x,y:ty,rotation:0,alignMode:5,fontSize:40,lineWidth:6}), '丝印定位失败 '+ref);
    const pads = await P.getAllPinsByPrimitiveId(id);
    const nets = rows.find(r=>r[0]===ref);
    for(const pad of pads) {
      const n = Number(pad.getState_PadNumber());
      const sign = n===1 ? -1 : 1;
      const px = ref==='J1' ? x : x+sign*(ref.startsWith('R') ? 29.7 : 29.5);
      const py = ref==='J1' ? y-sign*50 : y;
      need(pad.getState_Net()===nets[n+1] &&
        Math.hypot(pad.getState_X()-px,pad.getState_Y()-py)<0.15,'焊盘位置或网络异常 '+ref);
    }
    need(pads.length===2,'焊盘数量异常');
  }
  async function route(net,path) {
    for(let i=2;i<path.length;i+=2)
      need(await eda.pcb_PrimitiveLine.create(net,1,...path.slice(i-2,i+2),12,false),'走线失败 '+net);
  }
  if (!adding) {
    const shape=eda.pcb_MathPolygon.createPolygon([0,0,'L',900,0,900,600,0,600,0,0]);
    need(await eda.pcb_PrimitivePolyline.create('',11,shape,4,true),'板框创建失败');
    await position('J1',160,300,270,470,true);
    await position('R1',420,420,0,510);
    await position('D1',690,420,180,510);
    await route('VIN',[160,350,260,350,330,420,390.3,420]);
    await route('LED_A',[449.7,420,660.5,420]);
    await route('GND',[719.5,420,770,420,810,380,810,105,770,65,205,65,160,110,160,250]);
    for (const [text,x,y,size] of [['+',62,350,42],['-',62,250,42],['5V',160,138,38]])
      need(await eda.pcb_PrimitiveString.create(3,x,y,text,'default',size,6,5,0,false,0,false,false),'丝印创建失败');
  } else {
    await position('R2',420,210,0,126);
    await position('D2',690,210,180,126);
    await route('VIN',[260,350,260,280,330,210,390.3,210]);
    await route('LED_B',[449.7,210,660.5,210]);
    await route('GND',[719.5,210,810,210]);
  }
  need(await eda.pcb_Document.save(), 'PCB 保存失败');
  return {sch,pcb:await layout()};
}
