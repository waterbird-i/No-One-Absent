# 《A+》工程仓 —— 内容 / 数据 / 游戏代码 / 工具

**Babylon.js 9 + TypeScript + Vite** 的网页游戏（默认 WebGL，可选 WebGPU）。实现计划见 Obsidian `游戏/A+/实现路线图.md`（M0–M5，决策 #37–#41；#41 = 引擎由 Unity 改为 Babylon.js）；当前玩法以 `游戏/A+/v4 修订：手机解题 × 巡逻监考.md` 为准（决策 #42–#54）。

在一场没有人敢出声的考试里答对 6 道题。你可以用翻盖手机搜题，也可以听脚步、看老师的动作，等她低头时再行动。听到敲桌声就留意屏幕上的倒计时。


## 本地开发版《A+ · 夜考》

Windows 在仓库根目录双击 **Play.cmd**，浏览器会打开本机预览。保持命令窗口开启，关闭后服务停止。脚本优先使用已有 dist，开发时用 npm run dev，修改后请 npm run build 刷新成品。推荐桌面版 Chrome 或 Edge，键鼠操作，有突然声响、惊吓和闪光。

### 第一次进考场

在首页选择「考前演练」。这份独立试卷可以无限练习，没有贴脸惊吓，练习时不走考试时间。跟着左上角完成抬头和低头、作答、翻题、搜题、屏息与交卷。完成后自动换成正式试卷，话费、电量、时间和记名全部重置。按 G 可以跳过，之后仍可从主菜单重练。按 H 随时查看操作手册，Esc 暂停。

| 场景 | 操作 |
| --- | --- |
| 看卷子 | 移动鼠标低头，用 1–4 选择 A–D，滚轮或 W / S 翻题。鼠标不能锁定时，按住左键拖动 |
| 搜题 | 空格打开手机，按 1 输入卷面四位题码，Enter 确认。结果出现后再按空格收起手机 |
| 预警 | 看见红色倒计时，立即按住 F 1.8 秒。系统会收手机并低头，进度条填满后松开。提前松开会清空进度 |
| 交卷 | 低头按住 Enter 1.1 秒。预警或屏息期间不能交卷，考试时间耗尽自动收卷 |

巡考、瞪视、异视和听力违规会给出 4 秒的反应时间，点名则依次为 8、7.35 和 6.7 秒。点名最初 3.2 秒不会出现人偶，按住 F 能打断它的靠近。异视也可以抬头对准那双白眼睛，连续直视 1.5 秒。每次只会有一种预警，超时记名一次。若不想体验跳吓，在首页或暂停菜单选择「无跳吓」，依然需要及时防御，但不会有贴脸、惊吓音效和强闪光。

### 维护记录

本地开发起点为 2026-09-24 的 4659e04。原版有完整的考场循环、数据校验、CI、Pages 和浏览器冒烟测试，首轮校验为 106 项单测通过。原来正常提交、空卷和最后一次留级都回到开始菜单。夜考增加成绩与结局页、低头屏息、可见的记名次数、夜间光照、桌面道具、启动器和 Windows 冒烟支持。当前仍为单考场，重新加载页面不会保存进度。

答到第 2、5、8 题可提前触发点名。首次计时 24 秒，后续间隔 55 秒，遇到其他威胁会顺延。同场记名三次会重考，年份倒退。答对不足 6 题为补考，达标准予离场，无死亡无记名满分为隐藏结局，第 5 次死亡为永久留校。

### 画质和排查卡顿

开考前或暂停时可以选画质，浏览器会记住选择。按 F3 显示最近一秒的帧率、渲染后端和实际画布分辨率。对比时先确认当前显示的像素数。游戏窗口在 4K 桌面铺满时也可能用较低的分辨率渲染。

- 自动模式以约 207 万像素为目标。自动和流畅模式会根据帧率及慢帧比例调整分辨率。持续两秒低于 51 FPS 或慢帧偏多时降低分辨率，严重掉帧时一秒后降低，连续稳定十二秒后逐步恢复。静态教室使用缓存阴影，动态角色使用贴地阴影。
- 流畅模式以约 104 万像素为目标，关闭投影、泛光和 FXAA。精细模式以约 415 万像素为目标，每四帧刷新阴影，开启胶片颗粒和惊吓时的色差。
- 默认使用 WebGL，优先请求高性能显卡。在支持的系统上可在游戏地址后加 `?renderer=webgpu` 对比 WebGPU。画质与后端的效果受浏览器及显卡驱动影响。

引擎模块统一由 `src/babylon.ts` 引入，保留阴影、贴图和模型加载所需的注册逻辑。页面先在菜单背后预热教室和手机。改动这些导入后，运行 `npm run smoke` 验证构建产物，设置 `$env:BENCH_GPU='1'` 可复查 WebGPU 路径。

### 监考与教室

[考前演练](Docs/night-exam/drill.jpg) · [点名预警](Docs/night-exam/warning.jpg) · [考场视角](Docs/night-exam/room.jpg) · [监考与同学](Docs/night-exam/patrol.jpg) · [试卷](Docs/night-exam/paper.jpg) · [点名](Docs/night-exam/ghost.jpg)

截图来自本地浏览器渲染。巡考、全班回头和近景使用测试脚本固定角色动作和相机，方便逐次对比。

- [监考老师](https://studio.tripo3d.ai/zh/workspace/generate/e2523f9b-0f9a-4c94-9011-1647afe32d1d)和[同学](https://studio.tripo3d.ai/zh/workspace/generate/b96af1bb-b25d-4aac-a409-16852e408667)使用 Tripo H2.5 生成。原件为 `models/teacher-source.glb` 和 `models/student-source.glb`，Blender 工程与网页模型分别位于 `models` 和 `public`。两件免费版角色素材仅用于非商业用途，商用前需另行取得授权或替换。
- Blender 整理朝向、压缩贴图、减少面数，移除同学模型自带的桌椅并修补衣物。网页端在 `src/game/characters.ts` 绑定监考骨骼，控制步态、俯身、视线、记名册和异常面孔。全班共用一个坐姿体型和贴图，使用不同发型和头部动作。
- `models/classroom.blend` 是独立课桌椅组合。完整教室按 `ClassroomLayout` 实时布置。墙面、地面接触阴影、窗雨、浮尘、讲台灯和走廊警示灯由 `src/game/interior.ts` 与 `src/game/classroom.ts` 生成。

重建时先备份手改的同名 Blender 文件，以下命令会重新导出模型。将 blender 替换为本机 Blender 4.5 可执行文件，首次运行解码工具需要联网。

```powershell
foreach ($role in 'teacher','student') {
  $decoded = Join-Path $env:TEMP "aplus-$role-decoded.glb"
  npm exec --yes --package=@gltf-transform/cli@4.2.1 -- gltf-transform dequantize "models/$role-source.glb" $decoded
  $yaw = if ($role -eq 'teacher') { -90 } else { 0 }
  blender -b --factory-startup --python-exit-code 1 -P models/characters.py -- $role $decoded $yaw
}
blender -b --factory-startup --python-exit-code 1 -P models/classroom.py
npm run build
```

可运行 `npm run smoke` 测浏览器交互。在 PowerShell 中设 `$env:BENCH='1'` 和 `$env:SMOKE_HEADED='1'` 后再运行该命令，可用临时浏览器配置测量桌面、环视和手机场景。另设 `$env:BENCH_RUN='1'` 可测连续操作，`$env:BENCH_4K='1'` 请求较大的测试窗口，实际尺寸以输出为准。测试完成后关闭这个终端或清空这些环境变量。

### 美术与授权

- models/rollcall.blend 为 Blender 4.5 制作的瓷面人偶，models/clock.blend 为手工重建的双铃闹钟。两份源文件都已保留。游戏现在加载 public/rollcall.glb 与 public/clock-h25.glb，原重建版 public/clock.glb 作为备份。可在仓库根目录用 Blender 后台运行 models/rollcall.py 和 models/clock.py 重建，注意脚本会覆盖同名 blend 和 GLB。
- 当前闹钟使用 [Tripo H2.5 原网格](https://studio.tripo3d.ai/zh/workspace/generate/6d778a0f-79fb-4e29-9870-47d5b4f21d28)。models/clock-h25.glb 为 Tripo 工作台提供的 GLB 原文件，models/clock-h25.blend 为 Blender 4.5.9 减面和缩图后的可编辑版本，网页资产为 10,000 面。免费版模型只用于非商用，商业发行前请更换该资产或获得授权。
- 如需重新构建 H2.5 网页模型，从项目根目录运行以下 PowerShell 命令。把 blender 换成本机程序路径即可，无需重新提交 Tripo 任务。首次解码时 npm 需要联网。

```powershell
npm exec --yes --package=@gltf-transform/cli@4.2.1 -- gltf-transform dequantize models/clock-h25.glb "$env:TEMP\aplus-clock-decoded.glb"
blender -b --factory-startup --python-exit-code 1 -P models/optimize_clock.py -- "$env:TEMP\aplus-clock-decoded.glb"
npm run build
```

- 备份版双铃闹钟参考 [Tripo 生成资产](https://studio.tripo3d.ai/zh/workspace/generate/42576ddd-885e-4a56-a14f-175f1795561c)。使用公开预览 models/tripo-clock.webp 作表盘 UV 贴图，没有导出 H3.5 原网格。依据 [Tripo 免费方案说明](https://www.tripo3d.ai/help/billing/free-plan-features-and-trial-information)，该道具仅限非商用。商业发行前替换道具或另外取得对应授权。
- src/hall.png 是为本项目生成的静态标题插画，游戏内场景为 Babylon.js 实时渲染。原有环境答案源挂点仍未完成。

## 在线试玩

**https://waterbird-i.github.io/A-Plus/** —— 每次 push 到 `main` 由 `.github/workflows/pages.yml` 重建。
真人测试就用这个链接（`?seed=4242` 固定种子复现同一张卷子，`?debug` 出调试面板）。
> [!important] 游戏逻辑在 `src/core/`，不在呈现层里
> `src/core/` 是**不引用 Babylon、不做 IO 的纯 TypeScript**，由原 C# `APlus.Core` 逐文件移植，同种子下输出与 C# 版逐字节一致。
> 所以**不开浏览器也能跑全部逻辑测试**（`npm test`），`src/game/` 只做表现与输入。

## 目录

| 路径 | 内容 | 谁改 |
|---|---|---|
| `Assets/Localization/` | **String Table**：9 张 CSV 文本表 + `validate.js` | 文案 |
| `Assets/Data/` | **关卡数据**：`sources.csv`（答案源）· `answer_chain.csv`（答案链）· `occlusion_ids.csv`（遮挡状态枚举桥）· `enum_labels.csv`（中文枚举 → ASCII id 桥）+ `validate_chain.js` | 关卡设计 |
| `src/core/` | 纯逻辑：CSV 解析 · String Table · 视线状态机（记名 / 召唤 / 异象）· 抽题器 · 四选一构造（`answerExpression` + `choiceBuilder`）· 考试时钟与广播 · 监考调度 · **巡逻监考** `invigilatorPatrol`（视锥 / 起疑 / 听觉 / 抓现行）· **翻盖机** `flipPhone`（搜题 / 问学霸 / 收件箱 / 计算器 / 情景模式 · 话费 · 电量）· 教室布局 `classroomLayout` · 死亡曲线 · 跨轮状态 · 单场考试 `ExamSession` · 轮次模拟器 | 程序 |
| `src/data/` | 浏览器端数据入口：构建时把两个 CSV 目录打进包里 | 程序 |
| `src/game/` | Babylon 呈现层：低多边形教室与坐着的同学（`lowpoly` · `characters` · `classroom`）· 老师常态 / 暴怒两种形态 · 3D 翻盖机与点阵屏（`phoneView`）· 程序合成音效（`audio`，Web Audio）· 镜头与管道视野 · 试卷贴图 · 异象 · `ExamController` · 调试面板 | 程序 |
| `tests/` | Vitest 测试（含硬编码扫描、core 纯度检查） | 程序 |
| `scripts/` | Node 工具：`hardcodedStringScanner.ts` | 程序 |
| `Docs/` | **制作规格**：`遮挡表现规格.md`（18 个遮挡状态的可施工/可验收规格）· `字体决策.md` · `难度配比标定.md` | 美术 / 制作 |

> [!note] 旧 Unity / C# 骨架已删除（决策 #41）
> 删除范围：`Assets/Scripts/` · `Assets/Tests/` · `Assets/Settings/` · `Assets/Scenes/` · `Assets/Input/` · `Packages/` · `ProjectSettings/` · `Tools/`。
> 删除前在 `cc8dd68` 打了 tag **`unity-skeleton-final`**（那个提交里的完整 Unity 工程共 **130** 个文件；上面这些范围合计删除 **72** 个）。要翻旧实现：`git show unity-skeleton-final:<路径>`，或 `git worktree add /tmp/aplus-unity unity-skeleton-final`。

**设计文档的主本不在这里。** 唯一真源是 Obsidian 库的 `游戏/A+/`（Mac：`~/Obsidian/游戏/A+/`）。本仓的 `Docs/` 放的是**从设计大纲派生出来的制作规格**，不复制大纲正文。

## 怎么跑

需要 Node 20+（本机 24）。

```bash
npm install

npm run dev        # 开发服务器，浏览器打开终端里给的地址；开发版自带调试面板（默认关着，按 \` 开）
npm test           # Vitest：逻辑测试 + 硬编码扫描（110 条）
npm run validate   # 两个 CSV 校验器（文本表 + 答案链）
npm run build      # 类型检查 + 生产构建到 dist/（npm run preview 本地预览）
npm run smoke      # 无头浏览器全流程冒烟：构建产物 + 本机 Chrome，夜考版 19 项断言
```

**CI**（`.github/workflows/ci.yml`）在每次 push / PR 上跑校验、类型检查、测试、构建四道门。
`npm run smoke` **不在 CI 里** —— 它要真的 Chrome，Linux runner 上还没验过。
它的定位是「**把构建产物交给真人之前跑一遍**」：它会拦住那些 Vitest 看不见的东西
（Babylon 静默退回 NullEngine、资源 404、呈现层抛错），而且它跑的是**构建产物**而不是 dev server。
排查时用 `SMOKE_HEADED=1 npm run smoke` 看得到画面。
想验**已经发出去的**那个链接（不构建、不起本地服务，直接把它当被测对象）：
`SMOKE_URL=https://waterbird-i.github.io/A-Plus npm run smoke`。
请确认测试输出中的检查项全部通过，并核对线上页面使用的版本。

- 固定种子：地址后加 `?seed=4242`；生产版要看调试面板加 `?debug`。
- 操作：点「开始考试」锁定鼠标（ESC 暂停）· **鼠标就是视线**：抬头环视、低头看卷子，游戏按俯仰角自动判定（没有抬头/低头键）· 翻题：滚轮或 W/S，或把准星对准卷子上的「上一题 / 下一题」按钮点左键 · 1–4 选 · **按住 Enter 1.1 秒交卷** · **H 看「怎么玩」**（单独一屏，开着时等于暂停，绝不盖在考试上）· \` 调试面板（默认关着，只在开发版 / `?debug` 下按得出来）。
- 手机：**空格**掏出 / 收回。掏着时鼠标变成光标，点手机上的键；也可以用键盘：数字键 · Enter 确定 · Backspace 返回 · W/S（或方向键）上下 · Q = \* · E = #。主菜单：1 搜题（输卷面上的 4 位题码）· 2 问学霸（输题号）· 3 收件箱 · 4 计算器 · 5 情景模式（响铃 / 静音）。
- 只跑某个测试文件：`npx vitest run tests/session.test.ts`；监听模式：`npx vitest`。

## 四条硬规则（改这个仓之前先读）

1. **CSV 一律 UTF-8 with BOM + CRLF。**
   不是洁癖：**PowerShell 的 `Get-Content` 在没有 BOM 的文件上会按系统 ANSI（中文 Windows 上是 GBK）解码**，
   而 GBK 是双字节编码，会把紧随其后的换行也当尾字节吃掉 —— 本项目已经因此损坏过两个文件（修复记录见 `Docs/遮挡表现规格.md` §7.7）。
   **改 CSV 请用编辑器或 Node，不要用 PowerShell 的 `Get-Content`/`Set-Content` 往返。**
2. **代码里一个中文字面量都不留**（设计文档 5.5.5）。中文文本只存在于 CSV 与 `Docs/`；注释不受限。
   中文枚举标签通过 `Assets/Data/enum_labels.csv` 映射成 ASCII id，所以源码可以保持纯 ASCII 字面量。
   `npm test` 里的扫描测试会强制这一条（连 `\uXXXX` 转义都会解出来再判）。
3. **语义文本走 String Table，呈现文本走资产。**
   试卷抬头 / 规则墙 / 记名册笔迹 / 点阵短信的**字本身是美术**，CSV 里只留 `max_chars` / `lines` / `font_variant` 三个参数。
4. **数据与文本分表。** 答案 / 落位池 / 遮挡是**关卡设计**（`Assets/Data`），题干是**文本**（`Assets/Localization`）。
   两者变更频率与责任人不同，混成一张表会让「校训改一个字」牵动整行设计数据。

## 上游基线状态（4659e04）

| 项 | 状态 |
|---|---|
| String Table | 9 张 CSV · 221 行 · `validate.js` 0 错误 0 警告 |
| 题库 / 答案链 | 62 道（Demo 60），**全部四选一**（决策 #38），双向参照完整性通过 |
| 答案源 / 遮挡状态 | 21 个源（Demo 16）/ 18 个遮挡状态（`Docs/遮挡表现规格.md`） |
| 答案长度档（#34） | 每题声明答案字符数范围（`answer_chars`）：实测 **档 A 31 · 档 B 18 · 档 C 13**。遮挡规格 §2.1 的可读性下限按它分档，固定题静态强制、动态题按真实求值验证 |
| 难度配比 | 已实测标定（`Docs/难度配比标定.md`） |
| 字体 | 四槽位 + 隐性界面槽位已决策（`Docs/字体决策.md`），**授权状态一律需在发布前核实**；灰盒暂用系统字体 |
| 逻辑层（`src/core`） | 全部移植完成（M0 时与 C# 版同种子对拍一致），另加 v4 的翻盖机、巡逻监考、教室布局；Vitest 106/106，含两个机器人整场对局：一直掏手机的会死于记名；小心的作弊者 6 个种子全部活着交卷，平均 8.3/9 |
| 呈现层（`src/game`） | 可玩：*How to Fish* 式低多边形教室 · 18 名坐着的同学 · 巡逻老师（常态 / 暴怒两种形态，被抓时闪现到你身旁）· 可按键的 3D 翻盖机（点阵屏 11 字 / 行，掏出时视野收窄）· **鼠标自由视角**（按俯仰角自动判定「卷子 / 环视」，迟滞带 30° 进 / 22° 出）· 试卷（题码 + 翻题按钮 + 准星）· 异象驱散 · 死亡 · 复读 / 留级循环 · 「怎么玩」教学**单独一屏**（开始按钮旁边那颗 / H 键，游玩过程中不弹）· 程序合成的全部音效（占位，M2 换录音）。环境答案源挂点、记名册、正脸终稿尚未做 |
| 包体 | 主 chunk 约 6.6 MB（gzip 约 1.5 MB），来自 Babylon 总入口导入 · dist 约 7 MB（生产构建已关 sourcemap，之前是 31 MB）。**深导入的尝试失败并已回退**：按符号深导入能把主 chunk 压到 1.59 MB（gzip 401 KB），但 Babylon 9 的引擎能力是在总入口里**注册到引擎原型**上的，深导入不带这些副作用 —— 真引擎会在建阴影贴图时炸（`createRenderTargetTexture is not a function`），而且这件事只有跑构建产物才看得见。详见 `scripts/smoke.mjs` 的存在理由 |
