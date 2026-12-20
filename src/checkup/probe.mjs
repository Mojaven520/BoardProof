// Runs inside a new headless EDA session on a local copy. No project content is evaluated.
export async function probe(eda, {action, rows, screenshots}) {
  const ec = eda.dmt_EditorControl, S = eda.sch_PrimitiveComponent, P = eda.pcb_PrimitiveComponent;
  function need(x,s) { if (!x) throw Error(s); return x }
  const wait = ms => new Promise(done=>eda.sys_Timer.setTimeoutTimer('bp-'+Math.random(),ms,done));
  let b;
  for (let i=0;i<30;i++) {
    if (await eda.dmt_Project.waitForReady(undefined,1000)) {
      const boards=await eda.dmt_Board.getAllBoardsInfo();
      if (boards.length===1 && boards[0].schematic?.page?.length===1 && boards[0].pcb?.uuid) {
        b=boards[0];break;
      }
    }
    await wait(200);
  }
  need(b,'需要一个原理图页和一个 PCB');
  async function open(uuid) {
    const t=await ec.openDocument(uuid);
    need(t && await ec.waitForDocumentReady(t,12000) && await ec.activateDocument(t),'文档未就绪');
  }
  function unpack(text) {
    const list=Object.values(JSON.parse(text).components);
    return list.map(c=>({
      ref:c.props.Designator, value:c.props.Value||'', code:c.props['Supplier Part']||'',
      pins:Object.entries(c.pinInfoMap??c.pins??{}).map(([id,v])=>[id,v.net??''])
        .sort(([a],[b])=>a.localeCompare(b))
    })).sort((a,b)=>String(a.ref).localeCompare(String(b.ref)));
  }
  await open(b.schematic.page[0].uuid);
  const settle=async()=>need((await eda.sch_Document.waitForAllDocsConsistent())?.ok,'等待原理图失败');
  await settle();
  if (action==='turn') {
    const parts=(await S.getAll()).filter(c=>c.getState_Designator()===rows.ref);
    const c=parts[0];
    need(parts.length===1&&c.getState_SupplierId()==='C2286','只允许修正已识别的双脚红灯');
    const pins=await S.getAllPinsByPrimitiveId(c.getState_PrimitiveId());
    need(pins.length===2 && pins.every(p=>p.getState_PinName()===({'1':'A','2':'K'})[p.getState_PinNumber()]),'灯脚定义不符');
    const angle=c.getState_Rotation();
    need([0,90,180,270].includes(angle),'只支持正交放置的灯');
    need(await S.modify(c.getState_PrimitiveId(),{rotation:(angle+180)%360}),'旋转失败');
    await settle();
    need(await eda.sch_Document.save(),'未能保存副本');
    const result={ref:rows.ref,from:angle,to:(angle+180)%360};
    if (rows.pcb) {
      await open(b.pcb.uuid);
      need(await eda.pcb_Document.importChanges(undefined,true),'PCB 同步失败');
      const targets=(await P.getAll()).filter(p=>p.getState_Designator()===rows.ref);
      const led=targets[0];
      need(targets.length===1&&led.getState_SupplierId()==='C2286','PCB 灯位不匹配');
      const rotation=led.getState_Rotation();
      need([0,90,180,270].includes(rotation)&&!led.getState_PrimitiveLock(),'PCB 灯已锁定或非正交放置');
      result.pcbFrom=rotation;
      result.pcbTo=(rotation+180)%360;
      need(await P.modify(led.getState_PrimitiveId(),{rotation:result.pcbTo}),'PCB 旋转失败');
      need(await eda.pcb_Document.save(),'PCB 保存失败');
    }
    return result;
  }
  need(action==='observe','未知动作');
  const sch=unpack(await eda.sch_Netlist.getNetlist());
  need(sch.length>0 && sch.length<=500,'只接收 1 至 500 个器件的单页原理图');
  const symbols=await S.getAll();
  const polarities=[];
  for(const led of sch.filter(p=>p.code==='C2286')){
    const hits=symbols.filter(p=>p.getState_Designator()===led.ref);
    const pins=hits.length===1?await S.getAllPinsByPrimitiveId(hits[0].getState_PrimitiveId()):[];
    polarities.push({ref:led.ref,pins:pins.map(p=>[String(p.getState_PinNumber()),p.getState_PinName()]).sort()});
  }
  const errors=await eda.sch_Drc.check(true,false,true);
  need(Array.isArray(errors),'原理图检查缺失');
  if (screenshots) {
    const f=await eda.sch_ManufactureData.getPngFile('schematic.png',{width:1900});
    need(f?.size && await eda.sys_FileSystem.saveFileToFileSystem(screenshots+'/schematic.png',f),'无法导出原理图');
  }
  await open(b.pcb.uuid);
  const pcb=unpack(await eda.pcb_Net.getNetlist());
  const d=await eda.pcb_Drc.checkDetailed({includeGroups:true});
  const rat=await eda.pcb_Document.getRatlines();
  const parts=[];
  for (const part of await P.getAll()) {
    const pads=await P.getAllPinsByPrimitiveId(part.getState_PrimitiveId());
    parts.push({ref:part.getState_Designator(),code:part.getState_SupplierId()||'',
      pads:(Array.isArray(pads)?pads:[]).map(p=>[String(p.getState_PadNumber()),p.getState_Net()??'',p.getState_X(),p.getState_Y()])
        .sort(([a],[b])=>a.localeCompare(b))});
  }
  parts.sort((a,b)=>String(a.ref).localeCompare(String(b.ref)));
  const tracks=(await eda.pcb_PrimitiveLine.getAll()).map(l=>[l.getState_Net(),l.getState_Layer(),
    l.getState_StartX(),l.getState_StartY(),l.getState_EndX(),l.getState_EndY(),l.getState_LineWidth()]);
  return {sch,pcb,parts,tracks,polarities,schErrors:errors.map(e=>[e.type,e.rule]),
    drc:{state:d.state,count:d.totalCount,failed:d.failedItems,unrouted:rat.total,
      rules:(d.violations??[]).map(x=>[x.ruleName,x.errorType])}};
}
