# 从一句改版要求到工程读数

2026-12-17 · Windows · Node.js 24.21.0 · 嘉立创 EDA 专业版 4.1.128.eafc08c8，半离线模式。

本轮为开发自测。使用 OpenAI Codex（GPT-6，按宿主标识记录，未获取独立的模型快照编号），在同一会话中读取仓库的 [BoardProof Skill](../.agents/skills/boardproof/SKILL.md)，根据测试意图选择参数、运行命令并检查报告。以下测试输入为开发时构造的用例。代码对应 [05cd899](https://github.com/Mojaven520/BoardProof/commit/05cd899)，报告由本地 EDA 运行产生，里面没有模型调用记录。

复现时先按 [README](../README.md) 配好环境。把每一步的需求和前一步的工程路径交给能运行本地命令的模型。下方命令可以单独复核执行过程。重跑到同名目录会被拒绝，请换一个新目录并同步下游路径。

## 1 · 从空工程开始

> 画一块 5 V 单红灯板，留一个两针电源接口，输出能继续改的原理图和 PCB。

选用单灯样板，预期得到 J1、R1、D1，R1 选 1 kΩ。

```powershell
node src/cli.mjs draw --out out/basic
```

[单灯回读](runs/basic.json) 中 J1 的 1 脚、2 脚分别是 VIN 和 GND。R1 从 VIN 连到 LED_A，D1 从 LED_A 连到 GND。原理图与 PCB 的 6 个引脚一致。

## 2 · 第二颗灯暗一些

> 在刚才的板子上加一颗同色红灯，希望它暗一些。保留第一路、电源排针和板框。

这里把“暗一些”转成降低第二路电流的目标。两路共用 5 V 电源，分别串联电阻。可选值中 5.1 kΩ 比 1 kΩ 大，选择第二路用 5.1 kΩ。实物亮度仍取决于 LED 特性和装配结果。

```powershell
node src/cli.mjs extend --from out/basic/LED-A/LED-A.eprj3 --r2 5100 --out out/low
```

[改版回读](runs/low.json) 中 R1 仍为 C21190，R2 已为 C23186，D2 的 1 脚是 LED_B，2 脚是 GND。原有 3 个器件的位置、角度和板框保留，11 条原路径均被覆盖。对改版前后的输入目录逐文件计算 SHA-256，输入内容未改变。

## 3 · 只验板，检查选料

> 检查第二路的限流电阻是否为 5.1 kΩ，不要改动原工程。

```powershell
node src/cli.mjs audit --from out/low/LED-B/LED-B.eprj3 --branches 2 --r2 5100 --out out/audit
```

[正确要求](runs/audit.json) 预期退出码 0，实测通过，未连线为 0。接着只改变验收要求，把同一块板当作两路均为 1 kΩ 再验一次。

```powershell
node src/cli.mjs audit --from out/low/LED-B/LED-B.eprj3 --branches 2 --r2 1000 --out out/wrong
```

[错误要求](runs/wrong.json) 预期退出码 1，实测拒绝。原理图网表、PCB 网表、实际布局三处均指向同一只 R2。要求的料号 C21190 与回读的 C23186 不一致。两次审查后均核过输入工程的文件哈希，内容保持不变。

## 怎么看结果

`report.json` 中的 `required` 表示期望值，`observed` 表示实测值，`issues` 是差异。每个引脚行依次为位号、料号、1 脚网络、2 脚网络。坐标、线长、线宽使用 mil。判断模型是否完成任务时，还要看它选的约束是否符合需求。

本次只记录这一种宿主环境。没有把离线回放计作新的模型验证。
