# BoardProof · 嘉立创 EDA 指示灯改板助手

> 给这块 5 V 指示灯板再加一路红灯。电源接口、板框和第一路走线都要留在原位。

BoardProof 用一个 [Agent Skill](.agents/skills/boardproof/SKILL.md) 把需求变成改板和验板条件。模型选择操作和阻值，Node.js 通过嘉立创 EDA 专业版 CLI 在副本上画原理图、布局、布线，随后重新打开工程核对结果。

| A 版 · 单灯 | B 版 · 增加 R2 和 D2 |
| --- | --- |
| ![单路 PCB](docs/views/LED-A/pcb.png) | ![双路 PCB](docs/views/LED-B/pcb.png) |
| [单灯原理图](docs/views/LED-A/schematic.png) | [双灯原理图](docs/views/LED-B/schematic.png) |

**为什么还要单独验板？** 在测试副本里转动 D2 后，一次实测的原理图设计规则检查（DRC）仍为 0 项。按器件定义核对发现，D2 的阳极接到了地，阴极接到了电阻输出端。BoardProof 把两个引脚的期望网络和实际网络分别列了出来。[查看本次报告](docs/runs/demo.json) · [最初的排查记录](docs/experiment-01.md)

参加[嘉立创 EDA AI 驱动硬件开发工具生态热身赛](https://oshwhub.com/activities/ai-hardware-tool-ecosystem) AI Agent 赛道 · `#嘉立创EDA AI生态热身赛`

## 安装与体验

在 Windows 上安装 Git、Node.js 20 或更高版本、带 CLI 的嘉立创 EDA 专业版。打开专业版，使用半离线模式，确认能访问系统器件库。测试环境使用 Node.js 24.21.0 和专业版 4.1.128。项目只用 Node.js 内置模块。

在 PowerShell 中运行，按实际安装位置修改最后一行。已把 `lceda-pro` 加入 PATH 时可省略这一行。

```powershell
git clone https://github.com/Mojaven520/BoardProof.git
Set-Location BoardProof
$env:LCEDA_EXE = 'D:\App\lceda-pro\lceda-pro.exe'
```

在支持仓库级 Skill 的 Codex 中打开此目录，输入下面这句话。也可以直接请智能体读取 [SKILL.md](.agents/skills/boardproof/SKILL.md) 并按要求运行。模型由宿主提供，命令行程序本身只执行选定的操作。

> $boardproof 从空工程画一块 5 V 单灯板，再加一个相同的红灯。检查原走线，演示 D2 反接会怎样。

### 一条命令看完整流程

```powershell
node src/cli.mjs demo --out out/demo
```

打开 `out/demo/compare.html` 切换版本、PCB 和原理图。两版工程入口为 `LED-A/LED-A.eprj3` 与 `LED-B/LED-B.eprj3`，请保留各自的整个文件夹。反接仅在临时副本上执行。成功时 `report.json` 的 `success` 为 true，同时 `fault.issues` 精确列出 D2 的两个引脚差异。

每次使用新的输出路径，也可以省略 `--out` 自动生成目录。未安装 EDA 时可用 `node --test` 在本地回放历史数据，检查比对逻辑和异常处理。回放不生成新工程。

## 目标验收表

| 目标 | 检查办法 | 本轮结果 |
| --- | --- | --- |
| 画单灯板 | 从空工程放置 J1、R1、D1，回读两份网表 | 3 个器件，6 个引脚一致 |
| 加第二路 | 增加 R2、D2 并分别限流，回读布局和布线 | 5 个器件，PCB 违规及未连线均为 0 |
| 保留旧设计 | 比对板框轮廓、锁定状态、器件位置和角度，按网络与线宽检查原路径 | 原 3 个器件保留，原顶层走线覆盖 11/11 |
| 查极性 | 在双灯副本中接反 D2 | 分别指出 1 脚和 2 脚接错的网络 |
| 查错料 | 用两种阻值要求核验同一块 5.1 kΩ 版本 | 5.1 kΩ 通过，1 kΩ 拒绝，定位 R2 |

这张表记录本阶段的工程实测结果。交付范围限定为 900 × 600 mil 的 5 V 红色指示灯样板，两路共用电源，同时通电。暂不支持独立控制或任意 PCB。走线保留检查覆盖顶层直线，不能判断所有层、铜皮、过孔和丝印。实板亮度、焊接和通电尚未验证。

## 三个可复现案例

按顺序执行，后一项读取前一项生成的工程。下面的改版采用 5.1 kΩ，和上方一键演示的 1 kΩ 第二路不同。查看 [Codex 宿主实测记录](docs/agent-run.md) 可对照自然语言输入及四份原始报告。

**1 · 画板**　预期生成可编辑的单灯原理图和 PCB，J1.1 接 VIN，J1.2 接 GND。

```powershell
node src/cli.mjs draw --out out/basic
```

**2 · 改板**　第二颗灯目标更暗。预期 R1 保持 1 kΩ，R2 使用 5.1 kΩ（C23186），D2.1 接 LED_B，D2.2 接地，原工程保持不变。

```powershell
node src/cli.mjs extend --from out/basic/LED-A/LED-A.eprj3 --r2 5100 --out out/low
```

**3 · 验板**　两次审查读取同一块板。第一条命令预期通过。第二条故意要求 1 kΩ，预期退出码 1，报告中 R2 的料号与要求不符。

```powershell
node src/cli.mjs audit --from out/low/LED-B/LED-B.eprj3 --branches 2 --r2 5100 --out out/audit
node src/cli.mjs audit --from out/low/LED-B/LED-B.eprj3 --branches 2 --r2 1000 --out out/wrong
```

## 运行细节

- `extend` 和 `audit` 面向本工具输出的单板、单页、文件夹式工程。开始前先将手动修改保存到磁盘。程序只操作工作副本，不覆盖已有目录。
- `src/editor.mjs` 负责读写 EDA。空工程等待默认图框出现后再放 J1，放置后核对引脚几何和实际网络。
- `src/prepare.mjs` 在生成的临时工程里处理已知的画布和显示配置缺项，随后做文件格式校验。单文件校验中的 `REF_UNVERIFIABLE` 是跨文件引用提示，另检查工程关联并重新打开验证。
- `src/audit.mjs` 以期望的料号和逐脚网络作基准。新接点会把原走线分段，比较时合并同网、同宽的共线区间。
- 执行失败先看终端及本次生成的 `report.json`。故障副本只供检查，文件格式、规则检查或引脚不通过的结果不能作为已验收版本。
