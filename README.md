# BoardProof · AI 改板，同步前先看一眼

> **只让 AI 改个名字，为什么还换了两只脚？**

[看 Codex 实读记录](docs/bp004/agent.md) · [看 60 秒关键帧](docs/bp004/demo.gif) · [看 60 秒演示视频](docs/bp004/demo.mp4) · [查原始结果](docs/bp004/review.json) · [使用 Skill](.agents/skills/boardproof/SKILL.md)

[![嘉立创 EDA 实读报告。只允许 TXD 改名，U1.13 却从 H1.6 改连 H1.7，先别同步。](docs/bp004/conflict.png)](docs/bp004/agent.md)

**先别同步。** 在 CH340 实验副本里，`TXD → BP_TX` 已完成，但排针的 6、7 脚也互换了。保留旧 PCB，在原理图副本撤回这次互换，再核对一次。

**AI 把口头要求变成核对条件并调用工具，嘉立创 EDA 读出接线，BoardProof 在同步前指出超出要求的改动。**

[嘉立创EDA AI驱动硬件开发工具生态热身赛](https://oshwhub.com/activities/ai-hardware-tool-ecosystem) · AI Agent 赛道 · #嘉立创EDA AI生态热身赛

## 从一句话到两只脚 · BP-004.2

> 把串口的 TXD 改叫 BP_TX，原来的接法别动。

1. **Codex** 读取 [BoardProof Skill](.agents/skills/boardproof/SKILL.md)，把原话整理为 [只允许这一组改名的约束](docs/bp004/intent.json)。
2. **嘉立创 EDA 专业版** 读取旧版和新版副本。只改名和额外换脚的实验都出现了 1 条 `Import Changes / Netlist Error`。单看这条提示，无法判断改动是否符合委托。
3. **BoardProof** 核对原理图、PCB 网表和焊盘的网络记录，返回 `conflict`。`U1.13` 的 DTR 从 `H1.6` 改连 `H1.7`，`U1.14` 的 RTS 反向互换。Codex 据此建议暂缓同步。

[本次运行记录与复现步骤](docs/bp004/agent.md)包含会话摘录、命令、输入、报告和检查边界。改动是为测试而设置的。工具只读并给出建议，不会操作 EDA 的同步按钮，也没有测量实物导通。

## 安装与运行

安装 Node.js 20 或更高版本。下载仓库并解压，或用 Git 克隆，然后在仓库根目录打开 PowerShell。回放只用 Node.js 内置模块，无需安装 npm 依赖、EDA 或模型。

```powershell
node tools/field/intent.mjs
```

打开生成的 `out/boardproof-intent.html`。选“对调 4、5 脚”，默认只允许改名，结果为 `conflict`。点“指定换脚”，确认选中 H1.4 和 H1.5，再点“按此要求重新核对”。同一份接线读数变为 `matched`。原始报告和工程保持不变。这个页面回放[实读摘要](test/data/intent-replay.json)，不会调用模型。

## BP-004 目标验收表

在上面的页面逐项切换，或运行 `node --test test/intent.test.mjs` 自动核对四个副本与四组要求。`npm test` 运行全套测试。

| 要验证的能力 | 可运行案例与操作 | 预期结果 |
| --- | --- | --- |
| 识别改名 | 选“只改 TXD 网名” | `matched`，目标网络两端不变 |
| 找出额外换脚 | 选“改名时多换两脚” | `conflict`，已经改名，另有 H1.6、H1.7 两个越界引脚 |
| 区分用户授权 | 选“对调 4、5 脚”，再按上文指定换脚 | `conflict` 转 `matched`，仅指定两脚互换 |
| 要求不清时追问 | 在对调案例点“没说清”，重新核对 | `ask`，询问该保留哪种接法 |
| 供电含义需人工核对 | 选“互换电源标签” | `review`，不能靠网名推断电压 |

## 用 Agent 检查工程副本

Windows 上安装带 CLI 的嘉立创 EDA 专业版，打开半离线模式。在能读本地文件、能运行命令的 Agent 中打开本仓库，指定 [SKILL.md](.agents/skills/boardproof/SKILL.md)，提供同一块板的两个文件夹式 `.eprj3` 副本和改动要求。请 Agent 先写出约束，再读取工程。当前用 OpenAI Codex（GPT-6）实测。

已备好两个副本时，可单独重跑确定性核对。下面的任务文件仅适用于 `TXD → BP_TX`，换任务时须换成相应的要求。若 `lceda-pro` 已在 PATH，可省略第一行。

```powershell
$env:LCEDA_EXE = 'D:\App\lceda-pro\lceda-pro.exe'
node src/checkup/sync.mjs --before ".\old\board.eprj3" --after ".\new\board.eprj3" --intent docs/bp004/intent.json
```

打开命令返回的 `review.html`，机器可读结果在同目录 `review.json`。退出码 0 表示符合本次约定，2 表示越界，3 表示需复核或追问，1 表示执行失败。也可双击 `compare.cmd` 选择副本。没有样板时，可按[公开 CH340 复现步骤](docs/bp004/agent.md)准备。

## 能查到哪里

当前重点验证单页、单板、同一 PCB 文档的两个版本。`matched` 只回答已读接线是否符合约定。供电、未命名引脚、文件格式和实际电气功能仍需核实。缺料号、源保护、超出读取范围等情况会要求人工复核或停止读取。

| 其他工程的实读结果 | 停在何处 |
| --- | --- |
| 基于公开配方重建的两电阻板，4/4 连接，0 开路 | 板框未识别，范围有限。改名变体因原理图检查提示变化停在 `review` |
| USB-C 转 3.3 V 小板，28/28 连接，0 开路 | J1.7 有四个同号焊盘，VBUS 需确认，停在 `review` |

这些数量是连接核对数，不能推算跨工程成功率。尚未做实物打样、通电、固件联调或同题 AI 盲测。

<details>
<summary>历史验证与工程底座</summary>

[早期实验、安装细节和原有验收表](README-历史底座.md)记录了双灯、电阻改版、按键分压和公开工程回读。[早期 Agent 记录](docs/agent-run.md)对应旧版本，本次以 [BP-004 实读记录](docs/bp004/agent.md)为准。

</details>

