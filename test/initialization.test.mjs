import test from 'node:test';
import assert from 'node:assert/strict';
import { editor } from '../src/editor.mjs';
import { requirements } from '../src/audit.mjs';

// 4.1.128 reports a ready document before creating the sheet frame. Until the
// frame arrives the page looks empty even when the final page contains parts.
function loadDelayedSheet(delay) {
  let elapsed=0;
  const page={uuid:'page'}, board={schematic:{page:[page]},pcb:{uuid:'pcb'}};
  const parts=[
    {getState_ComponentType:()=>'sheet',getState_Designator:()=>''},
    {getState_ComponentType:()=>'part',getState_Designator:()=>'R9'}
  ];
  return editor({
    sys_Timer:{setTimeoutTimer(_name,ms,done){elapsed+=ms;done();}},
    dmt_Project:{waitForReady:async()=>true},
    dmt_Board:{getAllBoardsInfo:async()=>[board]},
    dmt_EditorControl:{openDocument:async()=>1,waitForDocumentReady:async()=>true,
      activateDocument:async()=>true},
    sch_Document:{waitForAllDocsConsistent:async()=>({ok:true})},
    sch_PrimitiveComponent:{getAll:async()=>elapsed<delay?[]:parts},
    lib_Device:{getByLcscIds:async()=>undefined}
  },{action:'draw',rows:requirements(1)});
}
test('图框加载时短暂的空白不能被当作空工程', async()=>{
  await assert.rejects(loadDelayedSheet(940),/起始原理图不符合样板条件/);
});
test('图框始终不出现时停止，不在未初始化的图页上放置 J1', async()=>{
  await assert.rejects(loadDelayedSheet(Infinity),/图框/);
});
