import {join,resolve} from 'node:path';
import {execFile} from 'node:child_process';
import {promisify} from 'node:util';
import {inspect} from './inspect.mjs';
import {writeReport} from './report.mjs';
import {compareProjects} from './review.mjs';

// Script bodies are fixed. Project paths and displayed strings are data, never PowerShell source.
async function dialog(code,data={}){
  const prefix="$ErrorActionPreference='Stop'; [Console]::OutputEncoding=[Text.Encoding]::UTF8; Add-Type -AssemblyName System.Windows.Forms; ";
  const {stdout}=await promisify(execFile)('powershell.exe',['-NoProfile','-STA','-Command',prefix+code],
    {windowsHide:true,env:{...process.env,...data}});
  return stdout.trim();
}
async function choose(title){
  return dialog([
    '$p = New-Object System.Windows.Forms.OpenFileDialog',
    '$p.Title = $env:BP_TITLE',
    '$p.Filter = "嘉立创专业版 (*.eprj3)|*.eprj3"',
    'if(Test-Path -LiteralPath $env:BP_EXAMPLES){$p.InitialDirectory=$env:BP_EXAMPLES}',
    'if($p.ShowDialog() -eq "OK"){[Console]::Write($p.FileName)}',
    '$p.Dispose()'
  ].join('; '),{BP_EXAMPLES:resolve('samples'),BP_TITLE:title});
}
async function pick(){
  const compare=process.argv[2]==='--compare';
  const from=await choose(compare?'第 1 步 · 选改动前的旧版工程（可用上次检查的 copy 文件夹）':'选择已保存的嘉立创文件夹工程');
  if(!from)return;
  const after=compare?await choose('第 2 步 · 选改动后的新版工程（另一个文件夹）'):null;
  if(compare&&!after)return;
  const eda=process.env.LCEDA_EXE||await dialog(
    'Get-Process -Name lceda-pro -ErrorAction SilentlyContinue | Where-Object { $_.Path } | Select-Object -First 1 -ExpandProperty Path'
  )||'lceda-pro';
  console.log('正在读取工程副本，请保持嘉立创专业版运行。');
  if(compare){
    const {dir}=await compareProjects({before:from,after,eda});
    const file=join(dir,'review.html');
    console.log('同步前复核',file);
    await dialog('Invoke-Item -LiteralPath $env:BP_FILE',{BP_FILE:file});
    return;
  }
  async function offer({ref,pcb}){
    const area=pcb?'原理图和 PCB 上的灯':'原理图上的灯，保留现有 PCB';
    const message=ref+' 按 VIN 为正、GND 为地判断为反接。若它是正常供电时应当点亮的指示灯，是否在副本中旋转'+area+'？\n\n选择“是”将重新打开副本并核对接线与走线。选择“否”只看体检报告。原工程均不修改。';
    const answer=await dialog('[System.Windows.Forms.MessageBox]::Show($env:BP_MESSAGE,"BoardProof","YesNo","Question","Button2").ToString()',{BP_MESSAGE:message});
    return answer==='Yes';
  }
  const {dir,report}=await inspect({from,eda,offer});
  writeReport(dir);
  const file=join(dir,'report.html');
  console.log('体检报告',file);
  if(report.refused)console.log(report.refused);
  await dialog('Invoke-Item -LiteralPath $env:BP_FILE',{BP_FILE:file});
  if(report.repair)await dialog('Invoke-Item -LiteralPath $env:BP_FOLDER',{BP_FOLDER:join(dir,'fixed')});
}
pick().catch(e=>{console.error('未完成本次操作。'+e.message);process.exitCode=1});
