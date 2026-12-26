# 声域视界（VocalScope）全项目系统审计与 Codex 接续开发总交付文档

## 当前交接状态 · 2026-12-26 · v1.5.3

**接手请从这里开始。** 阶段 1 和 2 已在本地完成，对应标签 `v1.5.2` 和 `v1.5.3`，主分支为 `main`。下方 Gemini 于 15:55 记录的双工作树、进程号、未提交状态和待办均为历史快照，请勿重复执行旧的合并和清理命令。临时模拟器已关闭，临时存储工作树已收回。原有项目介绍 PDF 保持未跟踪。未推送远端。

- 安装与迁移见 [README](README.md)。可核对 [v1.5.2 验收](VocalScope-v1.5.2-测试报告.md) 和 [v1.5.3 验收](VocalScope-v1.5.3-测试报告.md)。本地包为调试签名。重要录音先导出 WAV 和 CSV，迁移到录音库 v2 后不要直接降级。
- 当前存储入口为 `src/storage/recordingStore.ts`，文件编解码在 `recordingBackup.ts`。原声严格落盘后再追加曲线。浏览器和 Android 都走同一恢复校验逻辑。Android 文件选择器的 File 切片不可直接入库，保留分块复制和对应回归用例。恢复仅添加缺失 ID，包含录音时的分析快照，不替换全局设置或独立校准档案。
- 复测先运行第七节的自检。按第七节设置 Playwright 后，执行 `node.exe scripts/smoke-storage.cjs --stress`。另在本机 127.0.0.1 的 5189 端口托管 dist，再执行 `node.exe scripts/smoke-web.cjs 5189`。APK 用 `./scripts/build-android.ps1` 构建。依赖与模型未升级。
- 本轮补测了录音首次保存失败后的临时下载和重试、标签页并发、备份损坏及恢复中断、恢复后重启、黑键触摸和手机底栏。声学回归与 v1.5.1 结果一致。

### 审计建议的取舍

1. 采纳分表迁移、原声复用、按需加载、按录音 ID 增量恢复、原子回滚、独立报告与稳定的尺寸观察器。单个模块的 Promise 队列只覆盖当前页面，增加了同源 Web Locks，在不支持时保留队列和事务。
2. 保留现有界面和测试坐标，但固定 X=52、组件祖父节点层数只反映当前实现。后续更改字号或键宽时，应同步用可见性、对比度、点击命中和可访问名称验证。新增的短屏测试已直接比对画布与导航栏边界。
3. 不把关闭证书吊销检查作为通用联网步骤。遇到证书错误先排查时间、网络、代理和信任链。数据集的授权、歌手隔离和标签口径需逐项复核，不能仅依据历史表格认定可用于训练或商用。

### 下一步

从阶段 3 的评测与实体手机验证开始。先建立逐条来源、许可、歌手、设备、标签类型、数据划分的本地清单。现有 257 条单音反复参与过调整，保留作历史回归，不充当未见歌手盲测。分开汇报音高、声区、气声、待确认和高置信错误。真实手机与授权标注尚未覆盖，保持推理链不变。阶段 4、5 的算法与训练设想没有进入当前版本。

---

## Gemini 历史审计原文（以下为当时现场）

> **文档更新**：2026-12-26 15:55（Codex 限额中断后 → Gemini 完成全新统一 Logo、专业模式方案 A、全站四页 Apple HIG 视觉精修与双工作树全面审计终版）
> **文档定位**：本文件为 **零前置上下文（Cold-Start）唯一权威交付入口**。无论新开任何 Codex 会话，通读本文档即可完整掌握双工作树现场、Gemini 全部改动逐文件清单、Apple UI 复用契约、全项目审计结论，以及从 `v1.5.2` 收尾发版 → `v1.5.3` 存储接线 → `v1.6.0-alpha` → `v1.6.0` → `v2.0.0` 的逐步执行计划。
> **主工作树**：`D:\code\project\vocal-scope`（分支 `release/v1.5.2`，未提交工作区，Android 包名 `com.vocalscope.app`）
> **并行存储工作树**：`D:\code\project\vocal-scope-storage153`（分支 `feature/storage153`，未提交工作区，基线 `c522522`）
> **配套历史档案**：同目录 `VocalScope-v1.5.1-测试报告.md`、`CODEX_HANDOFF_v1.5.1.md`；另有未跟踪展示白皮书 `VocalScope-声域视界-项目全景介绍.pdf`（**严禁 `git add` 入库**）。

---

## 一、双工作树精确现场快照（动手前先核对）

### 1.1 主工作树：`D:\code\project\vocal-scope`（分支 `release/v1.5.2`，Web 端已完成 100%，待安卓同步打包发版）
- **Git 状态**：`main` 已快进对齐 `v1.5.1`（`c522522`）；当前处于 `release/v1.5.2`（`28` 个已修改文件，`+2535 / -1625` 行；`5` 个新增源码/测试文件；`1` 个未跟踪 PDF）。
- **Codex 上一轮已高质量完成的基线改动**：
  1. 浅色主题底座与高对比钢琴键盘（`src/components/pianoKeys.ts` + `pianoKeys.test.ts` 8 条单测；`scripts/patch-android-manifest.mjs` 浅色状态栏/导航栏）；
  2. 多音高校准防误覆盖与完整 CRUD（`targetMidi` 槽位键 + 实测 `chestRef.midi` 声学距离 + `> 50¢` 重采拦截 + 右侧参考联动 + 单音删除与一次性撤销 + 覆盖二次确认 + `saveProfiles()` 写盘失败显式报错；含 6 条 `CalibrationView.test.tsx` + `profileStore.test.ts` + 26 条 `personalCalibration.test.ts`）；
  3. 底噪检测防自锁（`src/audio/dsp/calibration.ts` `hasNoiseInterference()`：12 帧滑动窗 + 20% 静噪底座 + 音高起伏 + 相对响度 + HER/UHR 综合判定，无硬编码频率门槛）；
  4. `VocalDashboard` 主标接入 `registerLabel(latestFrame, true)`；切 Tab 通过 `PracticeSnapshot` 保留开声练习参数与成绩。
- **Gemini 本轮实施并全量验证的改动（详见第二章逐文件表）**：
  - 全新统一 Apple 风格蓝宝石 Logo（Web SVG + 全出血 PWA PNG + Favicon + Android 15 份 `mipmap-*`）；
  - 专业模式工具栏按「方案 A（Apple 分组设置卡片）」彻底重构并补 `MonitorView.test.tsx`；
  - 全站四页 Apple HIG 控件大一统、天光氛围与静息态柔化、Logic Pro 内嵌立体琴键声学视窗、校准页去“框中框”细线分组与进阶折叠、开声练习居中控制岛与单行节拍器、存档复盘语音备忘录风播放器与 Apple 储存空间式堆叠声区占比条。
- **当前现场实测门禁（2026-12-26 15:49 全绿）**：
  - `npm.cmd test`：**14 个测试文件 / 91 条用例全部通过**（1.40s）
  - `npm.cmd run build`（`tsc --noEmit && vite build && node scripts/check-wasm.mjs`）：退出码 **0**；单份 `ort-wasm-simd-threaded.wasm`（14.85 MB）；`dist/sw.js` 离线清单 15 项零重复
  - `scripts/smoke-web.cjs`（Edge + Playwright 1440/390/360 全流程，含录播、WAV 206 续读、断网重载导入、重解析另存）：**PASS**
  - 全站 12 屏双端截屏（`1440×900`、`390×844`）及 `360×800` 四页零横向溢出断言：**全部 PASS 并逐屏视觉复核**
- **唯一待补产物**：`android/app/build/outputs/apk/debug/app-debug.apk`（生成于 14:47:51）早于 Gemini 本轮改动，**已过期**，须重跑 `npx cap sync android` 与 `./scripts/build-android.ps1`。

### 1.2 并行存储工作树：`D:\code\project\vocal-scope-storage153`（分支 `feature/storage153`，完成度 ~55%）
- **Git 状态**：基于 `v1.5.1`（`c522522`）拉出，修改 3 文件 + 新增 3 文件（均未提交）：
  - 修改：`src/storage/recordingStore.ts`（+331/-40）、`src/storage/recordingStore.test.ts`、`scripts/WavWriterPlugin.java`（放行 `application/octet-stream` MIME 供安卓 SAF 导出 `.vsbackup`）
  - 新增：`src/storage/recordingBackup.ts`（`.vsbackup` v1 二进制清单 + 4 MiB 分块 SHA-256 校验 + 严格 Schema 校验 + `sameAudio()` 逐字节去重）、`src/storage/recordingBackup.test.ts`、`scripts/smoke-storage.cjs`
- **已通过验证**：`npm.cmd test`（11 文件 / 66 用例 PASS）；`scripts/smoke-storage.cjs --stress`（20×180s / 471 MB / 225,000 帧压测：`listMs 1.5 ms`、`backupMs 570 ms`、`restoreMs 874 ms`，v1 迁移、损坏回滚、引用计数回收、QuotaExceeded 中断回滚全部 PASS）。
- **未完成阻断项（预期状态）**：`tsc --noEmit` 报 `src/App.tsx(115,21): Type 'RecordingMeta[]' is not assignable to type 'PracticeRecording[]'`，因前端 `App.tsx` / `ArchiveView.tsx` 尚未接入新三表 API，且尚未 Rebase 到 `v1.5.2`。

### 1.3 后台空闲进程提醒
- 上轮限额中断遗留无头 Android 模拟器进程：`emulator`（PID `33440`）与 `qemu-system-x86_64-headless`（PID `19404`）。Codex 可直接复用它验证 `v1.5.2` APK，验收完毕后请执行 `adb emu kill` 释放内存。

---

## 二、Gemini 本轮改动逐文件清单（Codex 合并/接线必读）

> 下表列出 Gemini 在 `release/v1.5.2` 上直接修改或新增的全部文件，便于 Codex 准确把握现状并在 `v1.5.3` 接线时沿用同一套 Apple HIG 设计规范。

| 文件路径 | 改动性质 | 核心改动内容 |
| :--- | :--- | :--- |
| `scripts/generate-icons.mjs` + `public/icons/*` + `public/favicon.ico` + `android/.../mipmap-*` | 重写 & 全量生成 | 统一全新 Apple 风格蓝宝石 Logo（纵深渐变 + 左上镜面光晕 + 3 条音高标尺线 + 胸声暖金至头声莹白的实时上扬旋律弧 + 终点锁音光点）。Web SVG 带圆角，PWA/iOS PNG 全出血（`corner=0`），已同步刷新 Android 全套 15 份 `mipmap-*`。 |
| `index.html` | 微调 | 修复浅色主题文本选中高亮（`selection:bg-brand/15 selection:text-foreground`），消除浅青选中后文字发白。 |
| `src/audio/types.ts` | 调整 | 柔化 `REGISTER_META` 全部声区徽章浅色纸面底色（`/12` 底 + `/25` 边框）；将 `unvoiced` 从暗灰 `bg-slate-700/30` 改为 `bg-overlay border-border text-muted`。 |
| `src/index.css` | 深度扩展 | ① 苹果天光背景渐变、多层微阴影 `--sheet`、`--secondary: #6e6e73`、`--tertiary: #86868b`；② 68px 毛玻璃顶栏 + `rgba(118,118,128,.11)` 分段槽；③ 全局统一 Apple 细轨白钮滑块（`.app-main input[type=range]`）、全局 Apple 细箭头下拉框（`.app-main select`）、`.ios-switch` / `.ios-switch-sm`、`.page-header`；④ 专业模式 `.pro-settings` 分组卡片（移动端折叠摘要 + 桌面 3×3 双栏）；⑤ 音准尺静息去饱和（`.meter-tune[data-idle=true]`）、移动端 `.meter` 2×2 十字细线；⑥ `.roll-shell` / `.roll-stage` 内嵌圆角声学画框；⑦ `.app-controls[data-passive=true]` 非监控页顶栏自动让焦；⑧ 移动端 `.saved-toast` 顶部居中毛玻璃胶囊。 |
| `src/App.tsx` | 交互精修 | 为 `.app-controls` 添加 `data-passive={tab !== 'monitor' && !isListening && !isRecording}`；录音保存 Toast 改为移动端顶栏下方居中胶囊（不遮压画布坐标轴）且在 `tab === 'archive'` 时自动隐藏。 |
| `src/components/MonitorView.tsx` | 方案 A 重构 | 移除原 `flex-wrap` 散落彩色胶囊工具栏，重构为 `<section className="pro-settings">`（移动端默认折叠单行摘要栏、展开为 iOS 分组列表；桌面端自动展开为 3×3 对称双栏）；为 `.meter-note` / `.meter-tune` / `.meter-register` / `.meter-range` 增加 `data-idle` 静息态柔化。 |
| `src/components/MonitorView.test.tsx` | **新增测试** | 新增 2 条 Vitest + jsdom 交互单测，覆盖专业模式默认折叠、摘要联动、双 iOS Switch、`音名 C4 / 简谱 1` 分段控件与首调调号动态显隐、声部切换与简洁模式隐藏逻辑。 |
| `src/components/VocalDashboard.tsx` | 对比度修复 | 修复 `:84` 光谱条纯白隐身游标（改为 `bg-foreground ring-2 ring-white shadow-sm`）与 `:237` 不可见白边框（改为 `border-brand/45 bg-[#eef5ff]`）；去除彩虹杂色小图标；修顺 `闭合倾向` / `气声程度` 间距与去校准蓝色胶囊。 |
| `src/components/PitchRollCanvas.tsx` | 视窗与琴键升级 | 外层改 `.roll-shell` + `.roll-stage` 内嵌圆角暗夜蓝宝石视窗；画布底色升级暗夜蓝宝石纵向渐变；象牙白琴键向右投射 8px 柔和立体阴影，黑键增加顶部微反光倒角；`上限 / 下限` 标签加半透明底衬防曲线穿字；离线模式下 `w < 480` 自动隐藏右下角谐波谱避免小屏遮挡曲线，且无声文案区分实时「等待发声」与离线「当前帧无声」（**严格保留 `PIANO_WIDTH = 59` 与 `fillText` X=52 供 E2E 校验**）。 |
| `src/components/CalibrationView.tsx` | 去框中框重构 | 补齐 `.page-header` 无框页面 H1；左栏彻底取消 7 个嵌套灰框，重构为 iOS 序号圆标 + 细线分组列表（核心 1–3 步直出，进阶 4–6 步默认折叠收纳，使桌面首屏同时展示「试唱与微调」）；修复 390px 滑块标签断行崩坏；禁用主按钮改标准苹果浅灰；右栏声部预设改无框浅灰浮卡 + 选中态纯白蓝环；声学参考表改柔和色点表头并补齐 `换声区来源：` 冒号。 |
| `src/components/PracticeControls.tsx` + `src/components/practice.css` + `src/components/Metronome.tsx` | 布局与控件升级 | 补齐统一 H1 与无框 Apple 分段进度；桌面端将 700px 拉宽蓝条与相距 800px 的移调按钮收束为底部居中浮动控制岛（`.practice-controls-bar` + `.transpose-seg`）；`耳机模式` 原生 Checkbox 换为 `.ios-switch-sm`；右栏将 `练习设置` 上提至首位；`Metronome` 重做为单行对齐 36px Apple 控制条（不再触底裁切）；`pitch-grid` 同步暗夜蓝宝石渐变；静息态 `—` 柔化降噪；修复桌面端 `.options-toggle` 优先级不泄露。 |
| `src/components/ArchiveView.tsx` | 全页重构 | 列表页补齐 `.page-header`、改横向精炼导入条、苹果蓝 `逐帧复盘` 胶囊、纤细 6px 声区条、卡片微悬浮反馈，清除 `IndexedDB` 技术黑话；详情页拆为干净的两层导航头（返回 + 标题 + 胶囊按钮行 / 细线分隔的双 iOS Switch 重解析选项行）、语音备忘录风实心蓝播放器、去除玫红标题与软盘图标、修复光谱隐身游标与术语统一（`气声程度`）、用 Apple 储存空间式堆叠占比横条替代 `2+2+1` 畸形零值五格，并将柱状图 `maxTotal` 提炼至 `.map()` 之外。 |

---

## 三、UI 规范与自动化测试防破坏契约（`v1.5.3` 接线必守）

Codex 后续在 `ArchiveView.tsx`、`App.tsx` 等处接入 `v1.5.3` 存储/备份 UI 时，请严格遵守以下约定，避免视觉回退或触发测试失败：

1. **视觉控件复用约定**：
   - 新增开关一律用 `<button type="button" role="switch" aria-checked={...} className="ios-switch ios-switch-sm">`（禁止回退原生 Checkbox）；
   - 新增 `<select>` 与 `<input type="range">` 放在 `.app-main` 内即自动继承 Apple 细箭头下拉与细轨白钮滑块样式；
   - 新增存储空间/备份恢复区域放在 `ArchiveView` 列表页导入条下方或顶部双卡布局中，使用 `rounded-2xl border border-border bg-card`、浅蓝 Tinted 胶囊（`bg-[#e7f1ff] text-[#0058c4]`）与克制预警条，严禁引入玫红/荧光绿大色块或向用户暴露 `IndexedDB` 字样。
2. **关键 E2E / 单测 DOM 契约（禁止破坏）**：
   - `scripts/smoke-web.cjs` 依赖：
     - 录音列表卡片内 `<h3>{rec.title}</h3>` 的祖父级容器（`.locator('..').locator('..')`）必须同时包含精确名称按钮 `逐帧复盘`；
     - 复盘详情内 `<h2>{activeRec.title}</h2>` 的直接父容器内文本必须包含 `稳定音域 <Low> – <High>`；
     - 按钮精确名称保持不变：`录制当前练唱`、`停止并保存录音`、`清空音高曲线`、`重置音域`、`停止检测`、`存档与复盘`、`逐帧复盘`、`返回列表`、`播放录音`、`导出 WAV`、`导出 CSV`、`实时检测`、`专业模式`、`返回简洁模式`、`校准与音域`、`开声练习`、`重解析并另存`（`重解析并另存` 需在进入详情页后直接可见可点，勿藏入默认折叠面板）；
     - `PitchRollCanvas` 白键 `fillText` 的 X 坐标保持 `PIANO_WIDTH - 7 = 52`。
   - `CalibrationView.test.tsx` 依赖：核心步骤 2、3 必须默认展开可见（`2. 舒适真声采集`、`3. 轻柔假声采集`），`[aria-label="个人声学参考"]` 与 `input[aria-label="真假声判定微调"]` 保持不变。

---

## 四、剩余架构审计与技术债清单

1. **`release/v1.5.2` 剩余唯一任务（P1）**：重同步并构建 Android APK（包含全新蓝宝石 Logo 与全站 Apple HIG UI），在 API 35 模拟器验证后归档发布并合并 `main`。
2. **`feature/storage153`（`v1.5.3`）待办（P0–P1）**：
   - **【P0】先合并 `v1.5.2` 再 Rebase `feature/storage153`**：`storage153` 仅改了 `src/storage/*` 和 `scripts/WavWriterPlugin.java`，先合并 `v1.5.2` 再 `git rebase main` 冲突极小；
   - **【P0】前端三表与备份恢复接线**：`App.tsx` 切为 `RecordingMeta[]` 并透传存储统计/备份/恢复回调（复用 `exportTake` 互斥锁）；`ArchiveView.tsx` 列表仅用轻量 `RecordingMeta`、点击复盘懒加载 `loadRecording(id)` + `loadAudio(audioId)`（带加载态、竞态丢弃守卫与 `URL.revokeObjectURL`）、备注改调 `updateRecordingNote()`、重解析传原 `audioId` 共享原声、新增本机存储统计 + 低空间预警 + `.vsbackup` 备份/恢复 UI；
   - **【P1】`recordingStore.ts:397-420` 写操作并发加固**：为 `saveRecording / deleteRecording / restoreRecordingBackup` 增加轻量模块级 Promise 串行写队列，彻底消除 `restoreRecordingBackup` 预检与 `writeAll` 之间的极窄并发窗口；
   - **【P1】渲染性能与 React 规范遗留项**：
     - `src/components/PitchRollCanvas.tsx:614` 主 `useEffect` 仍依赖 `[framesRef, isLive, profile, keyRoot, useSolfege, showHarmonics]`，拖动微调滑块仍会重建 `ResizeObserver`——须将后 4 个 prop 收入 ref，变更时仅调用 `paint.current()`；
     - 离线复盘改为向 `PitchRollCanvas` 传递只读 `frames?: readonly PitchFrame[]` prop（禁止在 render 阶段写 `framesRef.current`）；
     - 将 `ArchiveView` 底部复盘报告拆分为 `React.memo` 子组件（注：`maxTotal` 已由 Gemini 移出 `.map()`，无需重复做）；
   - **【P1】Android `.vsbackup` SAF 实测**：真机/模拟器实测 `exportRecordingBackup()` 通过 `WavWriterPlugin`（`application/octet-stream`）导出 `.vsbackup` 扩展名保留情况及清库后选文件完整恢复。
3. **低优先级技术债（P2，不阻塞 `v1.5.2`）**：`tailwind.config.js:24-33` 的暗色调名反向映射表（如 `amber-100 → #703700`），建议在后续迭代触及旧组件时逐步替换为语义 token 并最终移除。

---

## 五、不可回退的架构红线与开源许可边界

1. **开源许可红线**：核心依赖仅限 **MIT / Apache-2.0 / ISC**（当前实际安装：React `19.3.1`、TS `5.9.3`、ORT Web `1.31.1`、Vite `7.3.8`、PWA `1.3.0`、Capacitor `7.6.11`、Vitest `3.2.7`、`idb` `8.0.4`、`lucide-react` `0.542.0`）。严禁引入 AGPL/GPL 或强耦合 LGPL（注：`PESTO` 为 LGPL-3.0，暂不采用）。
2. **原声优先严格持久化与抢救**：`finishRecording()` → `persistTake()` 必须先以 `durability: 'strict'` 落盘原声 WAV，失败保留 `unsaved` 临时原声与防关页拦截，再离线生成曲线；时长以真实采样为准。
3. **实时与离线推理物理隔离**：离线分析走串行队列 + 独立临时 Worker（完结 `terminate()`），不与实时流共用 `ort.InferenceSession`。
4. **单份 WASM 与离线清单零重复**：每次构建必须通过 `scripts/check-wasm.mjs`。
5. **开声练习零串扰**：`inGuide()` 屏蔽钢琴示范帧进入 `StableRange`。
6. **Android 原生能力保护**：绝不覆盖 Capacitor `BridgeWebChromeClient`；原生端注销 PWA SW；改原生插件必须改 `scripts/WavWriterPlugin.java` 模板。
7. **工程与算法改动解耦**：`v1.5.2` 与 `v1.5.3` **严格冻结 `v1.5.1` 声学核心算法不变**。

---

## 六、Codex 后续分阶段完整执行清单

### 阶段 1：`v1.5.2` 最终收尾与发版（立即执行，预计 1–2 小时）
1. **复核 Web 门禁**：
   ```powershell
   Set-Location D:\code\project\vocal-scope
   $env:PATH = "D:\code\node24;$env:PATH"
   git status -sb
   npm.cmd test && npm.cmd run build
   ```
2. **同步并构建 Android APK**：
   - 运行 `npx cap sync android`（`android/app/src/main/res/mipmap-*` 已包含新蓝宝石图标）与 `./scripts/build-android.ps1`；
   - 复用在线 API 35 模拟器验证：从旧版覆盖安装、桌面全新蓝宝石启动图标、浅色状态栏/导航栏、高对比钢琴黑白键、专业模式折叠/展开、录音播放与 WAV/CSV 导出；
   - 验收后执行 `adb emu kill` 关闭空闲模拟器（清理 PID `33440` / `19404`）。
3. **归档与 Git 收口**：
   - 拷贝签名调试包至 `releases/VocalScope-v1.5.2-debug.apk`（确认 `.gitignore` 忽略 `releases/`）；
   - 生成 `VocalScope-v1.5.2-测试报告.md`；
   - 执行 `git status --untracked-files=all`，**严禁暂存 `VocalScope-声域视界-项目全景介绍.pdf`**；
   - 在 `release/v1.5.2` 提交、打 `v1.5.2` 标签并快进合并至 `main`。

### 阶段 2：`v1.5.3` IndexedDB v2 接入、备份 UI 与渲染优化（紧随 `v1.5.2`）
1. 在 `D:\code\project\vocal-scope-storage153`（`feature/storage153`）先将现有存储后端 6 个文件提交为一个暂存 Commit，再 `git rebase main` 对齐至 `v1.5.2` 并复跑 `scripts/smoke-storage.cjs --stress`。
2. 给 `recordingStore.ts` 写操作加轻量串行队列；完成 `App.tsx` 与 `ArchiveView.tsx` 三表懒加载、`audioId` 共享重解析、`updateRecordingNote()`、以及符合第三章 Apple HIG 规范的本机存储统计/低空间预警/`.vsbackup` 备份与恢复 UI。
3. 修复 `PitchRollCanvas.tsx:614` 拖动微调滑块重建 `ResizeObserver` 问题、离线复盘改只读 `frames` prop、拆分 `ArchiveView` 底部报告为 `React.memo` 子组件。
4. 跑通全量单测、`npm.cmd run build`、`scripts/smoke-storage.cjs --stress`、`scripts/smoke-web.cjs`（补充备份→删除→恢复断言）及 Android 模拟器 `.vsbackup` SAF 导出/导入往返实测。
5. 发布 `v1.5.3`、合并至 `main` 并打标签，执行 `git worktree remove D:\code\project\vocal-scope-storage153` 清理临时工作树。

### 阶段 3：`v1.6.0-alpha` 多源评测体系与实体 Android 真机验证（可提前并行准备）
1. **建立按歌手隔离（Singer-Disjoint）的盲测留出集**（统一存放于 `D:\code\datasets\`，严禁入 Git）：
   - **保留基线**：CCMUSIC `chest_falsetto`（`CC BY-NC-ND 4.0`，仅作历史纵比）；
   - **第一批接入**：
     - **Vocadito**（`CC BY 4.0`，`zenodo.org/records/5578807`）→ 真实多设备清唱 F0 精度、八度错误、漏检率核心集；
     - **VocalSet**（`zenodo.org/records/1442513`）→ 仅用于验证 5 元音与 17 种唱法稳定性（**无配对胸/假声标注，不可直接算真假声准确率**）；
     - **GTSinger**（`CC BY-NC-SA 4.0`，`github.com/AaronZ345/GTSinger`）→ 中文流行混/假/气声研究（**未标假声 ≠ 真声，气声可与声区并存，须把声区识别与气声程度拆开评估**；未来商用训练前单独核查授权）；
     - **自有授权男女家用麦/手机实录** → 补齐真实女声与人工逐帧标注中高音（含《愿与愁》`B♭3–E4` 部分补偿 167 帧核听）。
   - **第二批接入**：真实房间脉冲响应 RIR 卷积压力测试 + MIR-1K。
2. **实体 Android 手机专项实测**（不等到 v2.0）：
   - 对比「手机系统录音机干声导入」与「App WebView 实时采音」频谱，定位 OEM 隐藏 AGC/降噪影响；
   - 实测端到端延迟、防息屏（Screen Wake Lock）、蓝牙低带宽与音频焦点中断提示、大文件及云盘 SAF 导出边界。

### 阶段 4：`v1.6.0` 数据驱动的识别准确率升级（盲测证明净收益才合并）
1. **离线 Viterbi 防八度跳变**：同步验收八度误判下降、弱声漏检不增、真实八度跳进不被抹平、滑音/颤音自然度与起音无偏移；验证净收益后再评估实时模式。
2. **LPC 共振峰补偿（A/B/C 实验）**：对照 v1.5.1 基线 vs +LPC 特征 vs +LPC+时序平滑的准确率、高置信错误率、待确认率与真实 CPU 开销。
3. **`smoothedNoiseDb` 对比实验**：对比非对称 / 对称指数平滑 / 短窗中位数+指数平滑（`reset()` 顺手归零）。
4. **男女中高音补偿优化 & 低延迟模式评估**：基于标注男女实录与真机实测端到端延迟决定取舍。

### 阶段 5：`v2.0.0` 端侧轻量智能声区 & 正式产品化
1. 在合规数据前提下，利用本机 **RTX 5070 Ti（PyTorch `cu130` / `sm_120`）** 训练轻量端侧 ONNX 声区分类模型 + 个人声学特征适配，复用现有 `onnxruntime-web`；
2. 仅当真机频谱对比实测证明 OEM 底层扭曲 WebView 麦克风时，再开发原生 Android `AudioRecord(UNPROCESSED)` 插件；
3. Release Keystore 正式签名发版。

---

## 七、本机环境速查与新会话启动命令

- **磁盘与工具链（全部在 D 盘，严禁写入 C 盘）**：
  - 主目录：`D:\code\project\vocal-scope`；存储工作树：`D:\code\project\vocal-scope-storage153`；数据集：`D:\code\datasets\`
  - Node 24：`D:\code\node24`（**不在系统 PATH**，每次先 `$env:PATH = "D:\code\node24;$env:PATH"`，调用 `node.exe` / `npm.cmd`）
  - Python 3.13：`D:\code\Python313`（PyTorch `cu130` 适配 RTX 5070 Ti `sm_120`；PyPI 仅配腾讯云 `https://mirrors.cloud.tencent.com/pypi/simple/`）
  - Android：`D:\code\tools\android-env.ps1`（JDK 21、SDK 35、Gradle `D:\code\tools\gradle-8.11.1`）
  - Playwright：`PLAYWRIGHT_MODULE='D:\code\tools\playwright-mcp\node_modules\playwright'`、`PLAYWRIGHT_CHANNEL='msedge'`
- **PowerShell 防坑**：查命令用 `where.exe`（勿用 `where`）；国际站 `curl` 加 `--ssl-no-revoke`。
- **新会话启动自检**：
  ```powershell
  Set-Location D:\code\project\vocal-scope
  $env:PATH = "D:\code\node24;$env:PATH"
  git status -sb
  git worktree list
  npm.cmd test && npm.cmd run build
  ```
