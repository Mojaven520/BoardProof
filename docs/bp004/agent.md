# BP-004 · 一次 Codex 与嘉立创 EDA 的同步前复核

[返回首页](../../README.md) · [60 秒关键帧](demo.gif) · [输入](intent.json) · [运行摘要](run.json) · [原始报告](review.json)

**结论是先别同步。** 改名做到了，排针 6、7 脚也被互换了。请保留旧 PCB，先在原理图副本撤回这处互换，再复核。

| 这次复跑 | 记录 |
| --- | --- |
| 日期与样本 | 2026-12-20，公开 CH340 3.3 V 小板的两份实验副本 |
| 模型与接入 | OpenAI GPT-6，通过 Codex 宿主使用。按本次宿主标识记录，未取得独立快照编号 |
| 工具 | [BoardProof Skill](../../.agents/skills/boardproof/SKILL.md)、Node.js 24.21.0、嘉立创 EDA 专业版 4.1.128.eafc08c8，Windows 半离线模式 |
| 预期 | 只允许 TXD 改名。若另有换脚，应指出具体端点、建议暂停，保留原 PCB |
| 实测 | `conflict`，退出码 2。`completed` 有 1 组改名，`unexpected` 有 2 个引脚，`maySync=false` |

改动均为测试者在副本中设置，原项目作者没有制造这个错误。本次复跑已知预期，用来复核流程能否重现，不能用来估计模型犯错率。动图按实读文件和实际页面操作整理，省略等待时间。片中另标“离线回放”的环节不调用模型或 EDA。

## BP-004.2 · 原会话中能核对到什么

视频第 8 秒显示的模拟委托来自本次任务文件。会话中依次可见读取 `.agents/skills/boardproof/SKILL.md`、写入并显示 [intent.json](intent.json)、运行第 2 节的命令。工具输出 `status=conflict` 和 `maySync=false`。第 31 秒取自同一次运行后的 Codex 回复。

> 刚用嘉立创 EDA 重新读了两版工程。`TXD → BP_TX` 改名完成，但 `U1.13` 从 `H1.6` 换到了 `H1.7`，工具建议先别同步。

以上按原会话节选并重新排版，未使用原生界面截图。演示中高亮框为后期标注。核对程序本身会生成原因和建议，模型负责根据委托选取条件、调用工具和解释结果。手工指定条件后也可单独使用程序。第 37 秒起切换到另一个样例的离线回放。

## 1　先定允许改什么

> 把串口的 TXD 改叫 BP_TX，原来的接法别动。

Codex 读 Skill 后写下约束。`rename` 限定操作，`names` 锁定唯一允许的改名。程序只执行这些结构化条件，人工也能检查或更正。

```json
{
  "request": "把串口的 TXD 改叫 BP_TX，原来的接法别动。",
  "mode": "rename",
  "names": [["TXD", "BP_TX"]]
}
```

## 2　再读两版工程

命令由宿主运行，使用的是实验机的相对目录。新环境可直接用下文的复现步骤。命令中的 `sync` 表示检查同步前的差异，执行过程只读源工程。

```powershell
node src/checkup/sync.mjs --before out/bp3/raw/mini/ch340-3v3-mini.eprj3 --after out/bp4/extra-source/ch340-3v3-mini.eprj3 --intent out/bp4/showcase/intent.json --out out/bp4/showcase/real
```

EDA 实读中，旧版 PCB 规则检查为 0 项，新版有 1 条 `Import Changes / Netlist Error`。两版 PCB 文档与实读接线一致，变化出现在新版原理图。对照 [review.json](review.json) 中的 `facts.changed` 和 `facts.peers` 可以还原下面四行。

| 原理图引脚 | 旧版 | 新版 | PCB 网表和焊盘 | 判断 |
| --- | --- | --- | --- | --- |
| U1.2 | TXD | BP_TX | TXD | 同一网络两端一起改名 |
| H1.4 | TXD | BP_TX | TXD | 端点仍为 U1.2 和 H1.4 |
| H1.6 | DTR | RTS | DTR | 超出要求 |
| H1.7 | RTS | DTR | RTS | 超出要求 |

![实读报告，U1.13 从 H1.6 改连 H1.7，U1.14 反向互换](conflict.png)

## 3　把结果说给改板的人听

**先保留旧 PCB。** 如果按新版同步，按旧接口接好的外设可能不再匹配。保留 `BP_TX` 这个新名字，把 H1.6 恢复到 DTR、H1.7 恢复到 RTS，再比较一次。

两版各有 9 个无网名引脚、1 项原理图提示。原理图文件格式检查各为 0 错误、1 警告，PCB 文件格式检查各为 4 错误、20 警告。格式检查与 PCB 规则检查是两项独立读数。未做通电或制造验证。

[运行摘要](run.json)记录了命令、时间、输入和报告的 SHA-256。此次重新生成的 [review.json](review.json) 与上一轮归档报告逐字节一致。模型身份来自宿主记录，EDA 输出只证明读数和判断。

## 怎样复现

**仅核对判断**时，在仓库根目录运行以下命令。它读取同一份公开报告，检查两处额外改动，运行过程不访问模型或 EDA。

```powershell
node --input-type=module -e "import fs from 'node:fs'; import assert from 'node:assert/strict'; import {decide} from './src/checkup/intent.mjs'; const r=JSON.parse(fs.readFileSync('docs/bp004/review.json')); const d=decide(r.facts,r.intent); assert.deepEqual(d,r.result); console.log(d.status,d.unexpected.map(x=>x.pin.join('.')),d.maySync)"
```

预期输出包含 `conflict`、`H1.6`、`H1.7` 和 `false`。其他场景见[目标验收表](../../README.md#bp-004-目标验收表)。

**从工程重跑**时，先按首页安装并打开专业版。以下命令用于 Windows PowerShell 7 与 Node.js 24。在仓库根目录执行，用全新目录 `out/bp004-example`。脚本只下载 [EasyBoard 固定版本的五份工程数据](https://github.com/gjjjjjjjjjy/easyboard/tree/87c1af1480586c19d7d86e13b8f33b31274b80f9/examples/ch340-3v3-mini/eda-project)，在新副本里改动四个网络标签，并检查两份工程指纹。目录已存在时停止。

```powershell
$ErrorActionPreference = 'Stop'
$dir = 'out/bp004-example'
if (Test-Path -LiteralPath $dir) { throw '样例目录已存在，请使用一份新的工作区。' }
$url = 'https://raw.githubusercontent.com/gjjjjjjjjjy/easyboard/87c1af1480586c19d7d86e13b8f33b31274b80f9/examples/ch340-3v3-mini/eda-project'
$files = 'ch340-3v3-mini.eprj3','panel/Panel1.epan2','pcb/PCB1.epcb2','sch/Schematic1/P1.esch2','sch/Schematic1/Schematic1.ecfg'
foreach ($file in $files) {
  $dest = "$dir/old/$file"
  New-Item -ItemType Directory -Force -Path (Split-Path $dest) | Out-Null
  Invoke-WebRequest -Uri "$url/$file" -OutFile $dest
}
@'
import fs from 'node:fs'
import assert from 'node:assert/strict'
import { source } from './src/checkup/project.mjs'
const { revisions } = JSON.parse(fs.readFileSync('docs/bp004/review.json'))
const root = 'out/bp004-example'
const old = source(root + '/old/ch340-3v3-mini.eprj3')
assert.equal(old.revision, revisions[0])
const next = old.copy(root + '/new')
const [page] = source(next).validateFiles
const lines = fs.readFileSync(page, 'utf8').split('\n')
for (const [n, from, to] of [[12900,'TXD','BP_TX'],[12982,'TXD','BP_TX'],[12988,'DTR','RTS'],[12991,'RTS','DTR']]) {
  const value = '"value":"' + from + '"'
  assert.ok(lines[n-1].includes('"key":"NET"') && lines[n-1].includes(value))
  lines[n-1] = lines[n-1].replace(value, '"value":"' + to + '"')
}
fs.writeFileSync(page, lines.join('\n'))
assert.equal(source(next).revision, revisions[1])
old.unchanged()
console.log('CH340 OK')
'@ | node --input-type=module
if ($LASTEXITCODE -ne 0) { throw '样例指纹不符，停止复现。' }
```

看到 `CH340 OK` 后，可把本页第 1 节的原话和两个副本路径交给宿主 Agent，要求先读 Skill、生成意图文件，再调用核对工具。对照生成结果与 [intent.json](intent.json)。也可直接使用已归档的意图运行下面的命令，单独验证 EDA 环节。

```powershell
node src/checkup/sync.mjs --before out/bp004-example/old/ch340-3v3-mini.eprj3 --after out/bp004-example/new/ch340-3v3-mini.eprj3 --intent docs/bp004/intent.json
```

本例的预期退出码为 2。复核 `review.json` 中的 `revisions`、`intent`、`facts.peers` 与 `result`。若编辑器版本、样板或读数发生变化，应核查差异，不预设一定通过。
