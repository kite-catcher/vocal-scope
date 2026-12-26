# 声域视界（VocalScope）系统审查与 Codex 接续开发总交付文档

> **当前交接 · 2026-12-27**　`v1.6.0-alpha.1` 已完成本地及 Android API 35 模拟器验收。稳定版仍为 `v1.5.3`。从下文第四章**阶段 2** 接续，暂不合并、打正式标签或推送。
>
> [本版测试报告](VocalScope-v1.6.0-alpha.1-测试报告.md) · [评测指南](docs/alpha-evaluation.md) · [使用说明](README.md)
>
> **本次核验**　第二章 6 项均已处理。22 个文件 134 项单测、Web 构建、采音与网页回归、存储压力测试和 Android 调试构建通过。模拟器已从 10503 覆盖升级至 1060001，旧录音导出与原件哈希一致。临时模拟器及静态服务已关闭。测试包归档到 `releases/VocalScope-v1.6.0-alpha.1-debug.apk`。
>
> **未完成项**　个人核听清单有 21 段，已标注 0 段。没有符合条件的外部独立盲测集，未生成正式锁。按用户要求只做本地与模拟器验证，尚未做实体手机双录。暂不调整推理和评分参数。
>
> **审计记录**　下文第一、二章保留 Gemini 于 2026-12-26 21:45 记录的现场和建议，旧进程号、未提交列表、133 项用例均为历史快照。
> **文档定位**：本文件为 **零前置上下文（Cold-Start）唯一权威交接入口**。新会话直接从此文件启动，旧双工作树（`vocal-scope-storage153`）与 `v1.5.2` / `v1.5.3` 待办均已完成回收，请勿重复执行历史合并或旧清理步骤。
> **项目目录**：`D:\code\project\vocal-scope`（单工作树，Android 包名 `com.vocalscope.app`，未推送远端）
> **当前分支**：`feature/v1.6.0-alpha`（开发分支，基线 `main` = `v1.5.3` `6c85321`）
> **配套档案**：[README.md](README.md)、[VocalScope-v1.5.2-测试报告.md](VocalScope-v1.5.2-测试报告.md)、[VocalScope-v1.5.3-测试报告.md](VocalScope-v1.5.3-测试报告.md)、[docs/superpowers/plans/2026-12-26-alpha1.md](docs/superpowers/plans/2026-12-26-alpha1.md)；根目录未跟踪的 `VocalScope-声域视界-项目全景介绍.pdf` **严禁 `git add` 入库**。

---

## 一、精确现场快照（2026-12-26 21:15 实测核验）

### 1.1 已正式交付的稳定基线（`main` = `v1.5.3` `6c85321`）
- **`v1.5.2`（Tag `v1.5.2` / `a9889be`）**：全站 Apple HIG 浅色主题与统一蓝宝石 Logo、高对比钢琴黑白键（`pianoKeys.ts`）、专业模式方案 A 折叠卡片、多音高校准防误覆盖/单删撤销/写入报错、防工频自锁底噪检测、开声切页状态保留；已归档 `releases/VocalScope-v1.5.2-debug.apk` 与 `source.zip`。
- **`v1.5.3`（Tag `v1.5.3` / `6c85321`，已合入 `main`）**：
  - IndexedDB v2 三表架构（`recordings_meta` / `recordings_frames` / `recordings_audio`）+ 原声引用计数 + v1 自动迁移与损坏回滚；
  - `.vsbackup` 4 MiB 分块 SHA-256 备份与增量恢复 + **Android SAF `File.slice` 写库 `InvalidBlob` 根因修复**（校验时逐块复制为独立字节脱离外部文件句柄，必须保留对应回归用例）；
  - 同源 Web Locks 跨标签页写互斥（不支持时降级单页 Promise 串行队列 + 严格事务）；
  - `PitchRollCanvas` 稳定 `ResizeObserver`（依赖收敛至 `[framesRef, isLive]`）+ 离线只读 `frames` prop + `ArchiveView` 独立缓存报告与 Apple 风格 `StoragePanel`；
  - 临时存储工作树已回收，已归档 `releases/VocalScope-v1.5.3-debug.apk` 与 `source.zip`。

### 1.2 审计时的未提交工作区：`feature/v1.6.0-alpha`（完成度 ~80%，中断于 20:50:33）
- **版本**：`package.json` 已升至 `1.6.0-alpha.1`；`android/app/build.gradle` 已写入 `versionCode 1060001` / `versionName "1.6.0-alpha.1"`。
- **已修改（8 文件）**：`package.json`、`package-lock.json`、`tsconfig.json`、`scripts/benchmark-register.ts`、`scripts/patch-android-manifest.mjs`、`src/App.tsx`、`src/audio/audioEngine.ts`、`src/components/MonitorView.tsx`。
- **新增未跟踪（核心模块）**：
  - 多源评测协议脚手架：`scripts/evaluation/{manifest,metrics,audit,audio,review,runner,run}.ts` 及 5 组单元测试；
  - 采音诊断与亮屏生命周期：`src/audio/captureStatus.ts`、`src/audio/__tests__/captureStatus.test.ts`、`src/components/CapturePanel.tsx`、`scripts/smoke-capture.cjs`；
  - Android 预发布版本码映射：`scripts/android-version.mjs`、`scripts/android-version.test.mjs`；
  - 实施计划：`docs/superpowers/plans/2026-12-26-alpha1.md`。
- **本机数据产出（`D:\code\datasets\vocal-scope\alpha1\`，项目外）**：
  - `history.json`、`historical-report.json`（513 条 CCMUSIC 复现 `test` 196/257、`validation` 198/256）；
  - `review-pitch-factor.json` 与 `个人核听清单.csv`（21 个高音区间共 167 帧，待用户人工回听标注）。
- **精确中断点**：**20:50:17** 刚打完 `android/app/build/outputs/apk/debug/app-debug.apk`（9,255,691 B，`versionCode 1060001`），**20:50:33** 启动无头模拟器准备做 `v1.5.3 → v1.6.0-alpha.1` 覆盖升级验证时额度耗尽。
- **后台滞留进程提醒**：本机可能仍残留 `emulator`（PID `43024`）+ `qemu-system-x86_64-headless`（PID `38708`，约 4 GB 内存）与 Gradle `java`（PID `38676`，约 639 MB）。恢复开发时可先检查状态，完成验机后务必执行 `adb emu kill`。

### 1.3 全量门禁复测结果（2026-12-26 21:08–21:20 实测全绿）
| 检查项 | 实测结果 |
| :--- | :--- |
| `npm.cmd test` | **22 个测试文件 / 133 条用例全部通过**（2.04s） |
| `npm.cmd run build` | 退出码 **0**（`tsc --noEmit` + `vite build` + `check-wasm.mjs`，单份 14.85 MB WASM，PWA 15 项零重复） |
| `scripts/smoke-capture.cjs` | **PASS**（16 kHz 低采样警报、WakeLock、静音暂停/恢复、断麦先保 WAV 再释放、重连恢复、360/390/1440 零溢出） |
| `scripts/smoke-web.cjs` | **PASS**（稳定观察器、共享原声、离线备份恢复、低空间预警、原声抢救与防关页拦截、206 续播） |
| `scripts/smoke-storage.cjs` | **PASS**（同页串行写、错误恢复、双标签页 Web Locks 互斥、v1 迁移与损坏回滚） |

---

## 二、Gemini 审查清单（已处理）

复查时旧面板的实际 `display` 仍为 `flex`。可复现的问题是左栏独自容纳整块诊断内容，导致整行过高。新版改为全宽摘要，亮屏开关移至右栏。编号校验、盲测锁和宏平均共用 `singerKey`。`vite-node` 显式锁定为当前安装的 3.2.4，断轨自清理已有回归测试。指标边界和 8 个命令见[评测指南](docs/alpha-evaluation.md)。

1. **【P0-1 — 文档断链】缺失 `docs/alpha-evaluation.md`**
   - **定位**：`scripts/evaluation/run.ts:68`
   - **问题**：CLI 参数报错指向 `docs/alpha-evaluation.md`，但该文件尚未创建。
   - **修复**：新建 `docs/alpha-evaluation.md`，明确 `index-history / check / seal / dev / holdout / history / pair / review` 用法、清单 JSON 字段与许可规则、盲测锁流程、实体手机双录对照步骤及下方 P1-4 指标口径说明。

2. **【P1-1 — 专业模式桌面布局失衡 & CSS 类名冲突】`CapturePanel` 撑爆左栏**
   - **定位**：`src/components/MonitorView.tsx:207`、`src/components/CapturePanel.tsx:26`
   - **实机现象**：`{capturePanel}` 整体塞进 `.pro-settings` 左栏后，1440×900 桌面端左栏增高 ~240px，右栏下方留出整片空白，且音高曲线被顶出首屏（仅露 `F5/E5` 两键）；同时 `CapturePanel.tsx:26` 混写 `pro-row block !items-start flex-col !gap-1.5 !py-3`，`block` 覆盖了 `display: flex` 导致 `flex-col` 与 `!gap-1.5` 失效。
   - **修复**：
     - 去掉 `CapturePanel.tsx:26` 的 `block`，保留 `flex-col !items-start !gap-1.5`；
     - 将「检测时保持亮屏」开关放入右栏保持左右行数对称，把「采音诊断」拆为横跨两栏底部的全宽条（`grid-column: 1 / -1`），默认折叠为单行摘要（`采音诊断 · 48 kHz · 15 ms ⌄`），仅点击展开或触发 `≤16 kHz` 低采样率告警时自动展开（同步核对 `smoke-capture.cjs` 定位器）。

3. **【P1-2 — 歌手名归一化口径不一致】**
   - **定位**：`scripts/evaluation/audit.ts:29` vs `scripts/evaluation/manifest.ts:63`
   - **问题**：`manifest.ts` 用 `singer.normalize('NFKC').toLowerCase()`，`audit.ts` 的 `resolveSeal()` 仅用 `e.singer.toLowerCase()`。
   - **修复**：`audit.ts:29` 统一改为 `e.singer.normalize('NFKC').toLowerCase()`。

4. **【P1-3 — `npm run evaluate` 依赖未显式声明的传递依赖】**
   - **定位**：`package.json:12`
   - **问题**：`"evaluate": "vite-node scripts/evaluation/run.ts"` 借用 `vitest` 内部传递安装的 `vite-node`，未在 `devDependencies` 中声明。
   - **修复**：在 `devDependencies` 显式声明与 `vitest@3.2.7` 匹配的 `vite-node` 版本（或切换为已显式依赖/Node 原生执行方式）。

5. **【P1-4 — 评测指标口径须在文档中明确标注】**
   - **定位**：`scripts/evaluation/metrics.ts:52, 66-73`
   - **说明**：① `octaveError` 仅统计 ±1 八度（`Math.abs(distance - 1200) < 50`）；② 现行 `v1.5.1` 分类器将 `breathy` 放在与 `chest/falsetto` 互斥的枚举中，带 `{ register: 'falsetto', breathy: true }` 标注的样本会被计为声区未命中（因 `uncertain=true` 不计入 `wrongStrong`），这是 `v1.6.0` 解耦「声区 vs 气声」的直接依据，须在 `docs/alpha-evaluation.md` 注明避免误读。

6. **【P2-1 — `audioEngine.ts` 启动末尾断轨抛错自清理】**
   - **定位**：`src/audio/audioEngine.ts:281-283`
   - **问题**：`startMic()` 创建完 `AudioContext` 后若 `!mic || mic.readyState === 'ended'` 直接 `throw`，目前靠 `App.tsx:343` 的 `catch` 调 `stopMic()` 兜底。
   - **修复**：抛错前在 `startMic()` 内先调 `this.stopMic(this.isRecording)` 实现类内自闭环。

---

## 三、不可回退的架构红线与开发规范

1. **开源许可红线**：核心运行时依赖仅限 **MIT / Apache-2.0 / ISC**（React `19.3.1`、TS `5.9.3`、ORT Web `1.31.1`、Vite `7.3.8`、PWA `1.3.0`、Capacitor `7.6.11`、Vitest `3.2.7`、`idb` `8.0.4`、`lucide-react` `0.542.0`）。严禁引入 AGPL/GPL 或强耦合 LGPL（`PESTO` 为 LGPL-3.0，暂不采用）；所有外部数据集的许可与商用边界须逐条在清单中人工核实，不可想当然用于商用训练。
2. **存储与恢复红线**：原声先以 `durability: 'strict'` 落盘、失败保留临时原声与防关页拦截，再补写曲线；保留 `recordingBackup.ts` 的 4 MiB 分块复制（防 Android SAF `InvalidBlob`）与 Web Locks + 串行队列；恢复仅增量添加缺失 ID，不覆盖目标设备已有备注、全局偏好或独立校准档案。
3. **推理隔离与单 WASM**：实时流与离线临时 Worker 物理隔离；每次 `npm.cmd run build` 必须通过 `scripts/check-wasm.mjs`。
4. **Android 原生保护**：绝不覆盖 Capacitor `BridgeWebChromeClient`；原生端注销 PWA SW；改原生导出插件必须改 `scripts/WavWriterPlugin.java` 模板；注意 `patch-android-manifest.mjs` 会拒绝本地 `gradle` 版本号降级，若从 `feature/v1.6.0-alpha`（`1060001`）切回 `main`（`10503`）打热修包须先核对/还原 `android/app/build.gradle`。
5. **工程与算法解耦**：`v1.6.0-alpha.1` **严格保持 `v1.5.1` 推理、声区判定和评分参数不变**；所有 UI 变更须保证可见性、对比度、触控命中与 Apple HIG 一致性（参考 `StoragePanel.tsx` / `MonitorView.tsx`），不向普通用户暴露 `IndexedDB` 等底层名词。

---

## 四、后续开发路线图

### 阶段 1：完成 `v1.6.0-alpha.1` 收尾交付（已完成，以下留作复测步骤）
1. 修复第二章全部 6 项问题（P0-1 `docs/alpha-evaluation.md`、P1-1 `CapturePanel` 桌面双栏平衡与去 `block`、P1-2 `audit.ts` NFKC、P1-3 `vite-node` 显式声明、P1-4 文档口径、P2-1 `audioEngine.ts` 自清理）。
2. 全量门禁复跑：
   ```powershell
   Set-Location D:\code\project\vocal-scope
   $env:PATH = "D:\code\node24;$env:PATH"
   npm.cmd test && npm.cmd run build
   ```
   随后启动本地静态服务依次跑通 `scripts/smoke-capture.cjs`、`scripts/smoke-web.cjs`、`scripts/smoke-storage.cjs --stress`，再执行 `./scripts/build-android.ps1`。
3. 模拟器验收：在 API 35 模拟器验证 **`v1.5.3`（`10503`）→ `v1.6.0-alpha.1`（`1060001`）** 覆盖升级、采音诊断、亮屏开关与旧录音保留无损，完成后执行 `adb emu kill` 释放后台内存。
4. 归档与提交：拷贝签名调试包至 `releases/VocalScope-v1.6.0-alpha.1-debug.apk`，编写 `VocalScope-v1.6.0-alpha.1-测试报告.md`（明确外部盲测集与实体手机的当前缺项），检查 `git status --untracked-files=all` 确保**不提交根目录 PDF**，在 **`feature/v1.6.0-alpha`** 分支提交（暂不合并 `main`）。

### 阶段 2：多源盲测集与实体 Android 真机实测（进入 `v1.6.0` 的前置硬门槛）
- **本机数据目录**：全部存放于 `D:\code\datasets\vocal-scope\`，严禁入 Git 或打包进 APK。
- **数据建设**：
  1. 待用户完成核听后，依据 `D:\code\datasets\vocal-scope\alpha1\个人核听清单.csv`（21 段中高音，167 帧）建立首批个人高音标注；
  2. 按许可与适用边界分批接入 **Vocadito**（仅 F0）、**VocalSet**（仅分条件稳定性，无配对胸/假声标签）、**GTSinger**（中文流行混/假/气声，拆开评估声区与气声，严守 `CC BY-NC-SA 4.0` 非商用边界）及**自有授权男女家用麦/手机实录**；
  3. 确认无重复与跨集歌手后执行 `npm.cmd run evaluate -- seal` 固化盲测锁，再独立跑 `dev` 与 `holdout` 基线报告。
- **实体 Android 真机对照**：安装 `v1.6.0-alpha.1` APK，录同句「手机系统录音机干声 vs App 实时录音 WAV」，用 `npm.cmd run evaluate -- pair` 量化 `2–4 kHz` / `4–8 kHz` 频谱差值。单次双录无法归因到 OEM，需同声源多次对照。端到端延迟、蓝牙低带宽切换与大文件或云盘 SAF 表现分别实测。

### 阶段 3：`v1.6.0` 数据驱动的识别准确率升级（盲测证明净收益才合并）
1. 离线 **Viterbi 防八度跳变** 实验（同步验收八度误差下降、弱声漏检不增、真实八度跳进不抹平、滑音/颤音自然与起音无偏移）；
2. **LPC 共振峰补偿** A/B/C 实验（原分类器 vs +LPC vs +LPC+时序平滑，实测准确率、高置信错误率、待确认率与 CPU 开销）；
3. **声区与气声正交解耦** + 基于标注男女中高音实录调优；
4. **`smoothedNoiseDb` 平滑策略对照**（非对称 / 对称指数 / 短窗中位数+指数）及基于真机延迟实测决定是否开放低延迟档位。

### 阶段 4：`v2.0.0` 端侧轻量智能声区 & 正式产品化
1. 在确认训练数据许可合规前提下，利用本机 **RTX 5070 Ti（PyTorch `cu130` / `sm_120`）** 训练轻量端侧 ONNX 声区模型 + 个人声学特征适配，复用现有 `onnxruntime-web`；
2. 仅当实体真机频谱对比证明 OEM 底层扭曲 WebView 麦克风时，再开发原生 Android `AudioRecord(UNPROCESSED)` 插件；
3. Release Keystore 正式签名发版。

---

## 五、本机环境速查与新会话启动命令

- **所有环境、缓存与数据集统一位于 D 盘（严禁写入 C 盘）**：
  - 项目目录：`D:\code\project\vocal-scope`；评测数据：`D:\code\datasets\vocal-scope\`
  - Node 24：`D:\code\node24`（**不在系统 PATH**，每次先 `$env:PATH = "D:\code\node24;$env:PATH"`，调用 `node.exe` / `npm.cmd`）
  - Python 3.13：`D:\code\Python313`（PyTorch `cu130` 适配 RTX 5070 Ti `sm_120`；PyPI 镜像仅用腾讯云 `https://mirrors.cloud.tencent.com/pypi/simple/`）
  - Android：`D:\code\tools\android-env.ps1`（JDK 21、SDK 35、Gradle `D:\code\tools\gradle-8.11.1`）
  - Playwright 复用：`PLAYWRIGHT_MODULE='D:\code\tools\playwright-mcp\node_modules\playwright'`、`PLAYWRIGHT_CHANNEL='msedge'`
- **排障与 Shell 注意**：PowerShell 查找命令用 `where.exe`（勿用 `where`）；联网遇证书错误优先排查时间、代理、信任链与本机卡巴斯基扫描规则，不把跳过证书校验当作通用联网步骤。
- **新会话启动自检**：
  ```powershell
  Set-Location D:\code\project\vocal-scope
  $env:PATH = "D:\code\node24;$env:PATH"
  git status -sb
  npm.cmd test && npm.cmd run build
  ```
