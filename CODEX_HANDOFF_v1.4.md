# VocalScope（声域视界）v1.4.0 系统评审报告与 Codex 交接文档

> **评审基线**：`D:\code\project\vocal-scope`（`version: 1.4.0`，经字节级比对与 `VocalScope-v1.4.0-source.zip` 完全一致，0 差异）  
> **变更对照**：对比接手前快照 `vocal-scope-before-fixes.zip`（新增 14 文件 / 修改 23 文件 / 删除 0 文件）  
> **自动化基线（评审时现场复测）**：`npm test` 6 文件 33 条用例全部通过（1.42s）；`tsc --noEmit` 退出码 0；`VocalScope-v1.4.0-debug.apk` 体积 13.67 MB（458 个压缩条目）  
> **文档用途**：直接面向后续接手开发的 Codex，提供基于源码实证的**保护红线、分级缺陷清单（P0→P2）、具体修复方案、回归测试建议与分阶段路线图**。本文档未改动任何生产源码。

---

## 一、v1.4.0 核心亮点与保护红线（Must-Keep Invariants）

Codex 在 v1.3 → v1.4 周期内完成了高质量的工程整改，以下 6 项核心能力已被源码和测试证实有效，**后续迭代必须作为架构不变量加以保护，严禁回退**：

1. **录播时间轴与原始 WAV 持久化契约**
   - 清空画布、重置音域统计、重启麦克风与录音状态彻底解耦；录音时长由实际写入 WAV 的采样点数决定（`src/audio/audioEngine.ts`、`src/audio/session.ts:archiveDuration`）。
   - `finishRecording()`（`src/App.tsx:296-339`）采用“**先落盘原声 WAV → 再从零离线分析曲线**”策略，即使离线分析异常或途中清屏/切麦，用户干声也不会丢失。
   - `pitchWorker.ts` 通过 `nativeSample(frame, rate)` 累计取整差分消除 44.1 kHz 长时间裁剪漂移，通过 `originSec` 保留过载丢块缺口，并统一了实时/离线居中 3 帧中值滤波。
2. **开声跟唱零串扰契约**
   - `PracticeControls.tsx` 与 `src/audio/practice.ts` 改为“先听钢琴示范（不评分）→ 3 拍倒计时 → 独唱跟唱 → 逐音诊断（漏唱/过轻/低八度/偏高偏低）+ 单音重练”。
   - `audioEngine.ts` 的 `inGuide()` 窗口屏蔽引导音期间的帧进入 `StableRange`，杜绝钢琴外放虚高音域。
3. **Android WebView 原生能力恢复契约**
   - `scripts/patch-android-manifest.mjs` 移除了此前覆盖 Capacitor `BridgeWebChromeClient` 的自定义匿名 `WebChromeClient`，恢复了原生 `<input type="file">` 音频导入能力，同时保留麦克风权限与 Android 15 Edge-to-Edge 深色状态栏/导航栏适配。
   - 原生 Capacitor 环境下主动禁用 PWA Service Worker（`src/App.tsx`），避免离线缓存锁死 WebView 资源更新。
4. **定量声学基准与认识论诚实**
   - 引入 `scripts/benchmark-register.ts` 并基于 CCMUSIC `chest_falsetto`（257 音测试集）完成可复现评估：默认直接命中率 `46.3% → 68.1%`（48 kHz 下 `71.6%`），真/假二分类 `64.2% → 82.5%`，高置信片段达 `87.0%`。
   - 新增 `uncertain`（待确认）状态、削波检测、成对同音同元音校准（`paired`）、可选个人混声参考（`mixRef`）及重复滑音换声点一致性校验（`passaggioSource`），界面文案克制诚实，不再对无个人参考的“混声”做过度自信的绝对宣称。
5. **稳定音域统计口径统一**
   - `src/audio/dsp/stableRange.ts` 以连续 9 帧（128 ms）中位数窗口过滤换气/爆破/次谐波尖峰，并统一了实时检测、存档摘要与高/低音定位帧三处口径。
6. **移动端视觉与布局质量显著提升**
   - 核验 `VocalScope-v1.4-安卓校准.png` 与 `VocalScope-v1.3-手机复盘-测试信号.png`：移动端顶栏/底栏安全区、卡片间距、字号层次、暗色对比度与单手可读性整体表现优秀。

---

## 二、系统审查发现清单（P0 → P1 → P2）

### 【P0-1】Worker 内实时流与离线分析并发调用 `ort.InferenceSession.run()` 存在竞态崩溃与线程饥饿

- **精准定位**：
  - `src/audio/workers/pitchWorker.ts:125, 336-337, 366, 437, 469, 611`
  - `src/App.tsx:296-339, 358-375, 476`
  - `src/components/ArchiveView.tsx:241-271, 273-309`
- **根因与触发路径**：
  - `pitchWorker.ts` 中模块级标志位 `inferBusy`（第 125 行）**仅保护 `processRealtimeQueue()`（第 336 行），完全没有保护 `handleOfflineAnalysis()`（第 437 行）**。
  - 二者共用同一个 `onnxruntime-web` WASM 单例 `session` 调用 `runSwiftF0()` → `session.run(...)`。而 `onnxruntime-web` 的 WASM `InferenceSession.run()` **不支持重入并发**，并发进入会抛出 `Error: Session already started`。
  - 线上存在 **3 条高频触发路径**：
    1. **开麦状态下结束录制（最高频）**：用户开着麦克风录制，点击顶栏「停止并保存录音」走 `toggleRecord()`（`App.tsx:373`）→ `finishRecording()`（`App.tsx:314`）直接调用 `analyzeAudioFile()`；此时 `isListening` 仍为 `true`，`AudioWorklet` 仍在以 ~60 次/秒推送 `realtime_chunk`，与离线推理在 Worker 中直接撞车。
    2. **开麦状态下切到存档页导入/重解析**：`ArchiveView.tsx:244`（`handleImportFile`）或 `284`（`handleReanalyzeWithLatestEngine`）未检查麦克风是否活跃，直接发 `analyze_offline`。
    3. **保存分析期间重新点「开始检测」**：`App.tsx:476` 的「开始检测」按钮仅设置了 `disabled={starting}`，未禁用 `saving`，用户可在离线保存分析尚未结束时重启麦克风。
  - **次生问题**：`handleOfflineAnalysis` 第 494-522 行的逐帧声学特征计算是同步 `for` 循环，3 分钟录音（~11,250 帧）会独占 Worker 主线程数秒，导致并行的实时 `pendingRealtimeChunks` 队列积压丢块。
- **实际影响**：
  - 录制结束保存时偶发/必现触发 `App.tsx:321` 兜底报错：`原声已保存，曲线分析失败，可在存档中重解析`，或导致实时检测流中断报错。
- **建议修复方案**：
  1. **Worker 侧严格串行化（必做）**：在 `pitchWorker.ts` 内为所有 `session.run()` 调用引入统一异步互斥锁（或串行 Promise 链 `sessionQueue`），保证任意时刻只有一个 `runSwiftF0` 执行；更优方案是在离线分析运行期间让 `processRealtimeQueue()` 等待锁释放或暂缓消费（并在离线声学循环每处理 ~250 帧后 `await Promise.resolve()` / `setTimeout(0)` 让出事件循环），或者为离线分析按需创建独立轻量 `InferenceSession`（`swiftf0.onnx` 仅 135 KB，内存开销极小，但需确认 WASM 堆与释放时机）。
  2. **UI 侧状态防护（辅助）**：
     - `App.tsx:476` 调整为 `disabled={starting || saving}`；
     - 在 `ArchiveView` 执行导入或重解析前，若麦克风处于开启状态，自动暂停或提示等待，避免离线与实时互相抢占 CPU。
- **验收标准 / 回归测试**：
  - 新增自动化测试：在单 Worker 实例中**同时**持续投喂 `realtime_chunk` 并触发 `analyze_offline`，验证 0 异常、离线返回完整帧、实时流在离线结束后无错误恢复。
  - 手动验证：开启检测 → 点击录制唱 10 秒 → 不关麦克风直接点「停止录制」→ 连续重复 5 次，确认每次均无报错且曲线完整保存。

---

### 【P0-2】复盘播放期间 60fps 反复销毁重建 `ResizeObserver`、重分配双 Canvas 显存，且谐波示波器帧错位 + 空闲态持续空转

- **精准定位**：
  - `src/components/PitchRollCanvas.tsx:172, 201-210, 417-418, 496, 552`
  - `src/components/ArchiveView.tsx:148-216, 218-235`
- **根因与触发路径**：
  1. **主画布每帧销毁重建**：`PitchRollCanvas.tsx` 的主绘制 `useEffect`（第 142–552 行）依赖数组包含了 `playheadSec`、`loopRange`、`selectedFrame`、`profile`、`showHarmonics`（第 552 行）。在 `ArchiveView.tsx:218-235` 中，点击播放后会开启 `requestAnimationFrame` 每帧执行 `setPlayheadSec(el.currentTime)`（~60 fps）。结果导致 `PitchRollCanvas` **每秒 60 次**：
     - 执行 cleanup：`cancelAnimationFrame` + `ro.disconnect()`；
     - 重新执行 effect：`new ResizeObserver(resize)` → 立即调用 `resize()` → 重新赋值 `canvas.width` / `canvas.height`（触发浏览器销毁并重新分配整个高 DPI 2D/GPU 帧缓冲）→ 重启 `rAF`。
  2. **全曲缩略导览条每帧重分配 + 全量遍历**：`ArchiveView.tsx:148-216` 的 `minimapRef` `useEffect` 同样依赖 `playheadSec`，导致播放时每秒 60 次重置 `minimap.width/height` 并遍历整首曲子的**全部几千至上万帧**（`for (const f of previewFrames)`），只为挪动一根 1.6px 宽的白色播放头竖线。
  3. **复盘谐波示波器错显示全曲最后一帧**：`PitchRollCanvas.tsx:496` 写死 `const latest = frames[frames.length - 1];`，导致用户在存档复盘页拖动/播放任意时间点时，右下角谐波示波器永远停在整首歌最后一帧（通常还是无声尾音）。
  4. **静态空闲态持续 60fps 空转**：`PitchRollCanvas` 在 `!isLive` 且未播放、无拖拽交互时依然无限执行 `requestAnimationFrame(render)`，在安卓手机上白白消耗 GPU 与电量。
- **实际影响**：
  - 移动端复盘播放 1–3 分钟录音时 CPU/GPU 占用飙升、发热掉帧、播放头卡顿闪烁，并缩短手机续航；同时谐波示波器在复盘模式下不可用。
- **建议修复方案**：
  1. **Ref 同步动态参数，挂载期稳定 `ResizeObserver`**：在 `PitchRollCanvas` 中引入 `renderPropsRef` 保存 `playheadSec`、`loopRange`、`selectedFrame`、`profile`、`keyRoot`、`useSolfege`、`showHarmonics`、`isLive`，`useEffect` 仅在挂载时初始化一次 `ResizeObserver`（依赖 `[]` 或仅 `framesRef`）。
  2. **按需渲染（Demand-driven）**：`isLive === true` 时保持 rAF 循环；`!isLive` 时仅在 `playheadSec` / `selectedFrame` / `loopRange` / `profile` / 缩放拖拽变化或 `resize` 发生时调用一次 `scheduleDraw()`（合并到单次 `rAF`），暂停后 0% CPU 占用。
  3. **修复复盘谐波示波器数据源**：当 `playheadSec !== null` 时，使用二分查找定位 `timeSec` 最接近 `playheadSec`（或 `selectedFrame`）的那一帧送入谐波示波器；仅在实时模式取末帧。
  4. **拆分缩略导览条静态底图与动态播放头**：`ArchiveView.tsx` 的 `minimapRef` 仅在 `[activeRec, previewFrames, loopRange, previewProfile.passaggioLowMidi, previewProfile.passaggioHighMidi]` 变化时重绘一次；白色播放头直接用绝对定位 `div`（`style={{ left: `${(playheadSec / dur) * 100}%` }}`）或独立轻量覆盖层渲染，无需每帧重画整曲轨迹。
- **验收标准**：
  - Chrome DevTools Performance 录制复盘播放 5 秒：`ResizeObserver` 构造次数为 0，Canvas `width/height` 重置次数为 0，单帧脚本耗时 < 4 ms；暂停播放后 1 秒内 0 次 rAF 回调。
  - 复盘拖动进度条或播放时，右下角谐波示波器实时随当前发声点跳动。

---

### 【P1-1】`dist/` 与 APK 重复打包两份 14.85 MB 的 `ort-wasm-simd-threaded.wasm`（白白膨胀 33% APK 体积）

- **精准定位**：
  - `vite.config.ts:37-41`
  - `scripts/prepare-assets.mjs:40-52`
  - `src/audio/workers/pitchWorker.ts:193`
  - 构建产物实测：`android/app/src/main/assets/public/assets/ort-wasm-simd-threaded-qh98TCA_.wasm`（14,848,852 B）与 `android/app/src/main/assets/public/ort/ort-wasm-simd-threaded.wasm`（14,848,852 B）**同时存在**。
- **根因**：
  - `onnxruntime-web/wasm` 内部通过 `new URL('ort-wasm-simd-threaded.wasm', import.meta.url)` 静态引用了 WASM，Vite 打包时自动将其产出到 `dist/assets/ort-wasm-simd-threaded-*.wasm`；
  - 同时 `scripts/prepare-assets.mjs` 又复制了一份到 `public/ort/`，供 `pitchWorker.ts:193` 的 `ort.env.wasm.wasmPaths = normalizedBase + 'ort/'` 运行时加载。
  - `vite.config.ts:39` 已在 Workbox 里写了 `globIgnores: ['**/assets/ort-wasm-*.wasm']` 规避 PWA 双缓存，但**没有从 `dist/assets/` 物理删除它**，导致 `npx cap sync android` 原样打包进 APK。
- **实际影响**：
  - APK 从原本约 **9.1 MB** 无故膨胀到 **13.67 MB**（多占 4.50 MB 压缩体积、14.85 MB 手机安装空间），Web 部署也冗余多传 14.85 MB 静态文件。
- **建议修复方案**：
  - 在 `vite.config.ts` 中添加一个极简自定义插件（`closeBundle` 钩子）：校验 `dist/ort/ort-wasm-simd-threaded.wasm` 存在后，删除 `dist/assets/ort-wasm-*.wasm`（以及对应的无用重复 `.mjs` 如果有）；同时在 `npm run build` 后的校验脚本中断言 `dist/` 内仅存在 **1 份** `ort-wasm-*.wasm`。
  - **注意**：删前验证开发模式（`vite`）、预览模式（`vite preview`）与 Android WebView（`cap sync android`）下 `SwiftF0 AI` 均成功加载 `ort/ort-wasm-simd-threaded.wasm` 且无 404。
- **验收标准**：
  - `dist/` 与重新构建的 APK 内仅包含 `ort/ort-wasm-simd-threaded.wasm` 一份；APK 体积下降至 ~9.2 MB；真机/模拟器顶部引擎徽章稳定显示 `SwiftF0 AI`。

---

### 【P1-2】声学特征与声区分类的 4 个可量化改进点（采样率不变性、默认 `uncertain` 比例过高、个人校准有效半径与单点削波误报）

- **精准定位**：
  - `src/audio/dsp/vocalAcoustics.ts:42, 66-70, 290-296`
  - `src/audio/dsp/registerClassifier.ts:375-392, 425-468, 594-595`
- **4 个具体问题及源码依据**：
  1. **`cppDb` 存在采样率漂移（直接解释 benchmark 差异）**：
     - `vocalAcoustics.ts:66` 使用固定 `fftSize = 4096`，而有效分析窗长为 `targetWinLen = Math.round(sampleRate * 0.048)`（48 kHz 下 2304 点、占 56% 填充；22.05 kHz 下仅 1058 点、占 26% 填充）。零填充比例随采样率剧烈变化，导致对数幅度谱的倒谱基底与峰突值 `cppDb` 产生系统性偏移——这也直接解释了 Codex 自己在报告中观察到的现象（原始采样率 `68.1%` vs 重采样至 48 kHz 升至 `71.6%`）。
     - **建议**：在 `vocalAcoustics.ts` 内统一按固定目标填充比或动态选档 2 的幂次 `fftSize`（如 `22.05k/24k → 2048`、`44.1k/48k → 4096`、`96k → 8192`），或将倒谱分析输入统一归一化/重采样至标准 48 kHz（或固定 24 kHz 声学分析率），确保同一音频在不同采样率下 `cppDb` 误差 < 0.1 dB。
  2. **默认未校准模式过度依赖环境敏感的 `CPP`/`HNR`，导致家用麦约 40% 帧落入 `待确认`**：
     - `registerClassifier.ts:375-378` 中 `peak = sigmoid((cppDb - 1.65) * 3)`（权重最高 `0.38`）与 `periodic = sigmoid((hnrDb - 19) * 0.25)`（权重 `0.15`）合计占默认证据的 **53%**；且第 428-430 行 `conflicting` 规则在 `|peak - spectral| > 0.55` 或 `periodic < 0.3 && peak < 0.25` 时强制标为 `uncertain`。
     - 在 CCMUSIC 干声录音棚数据上该阈值表现良好，但在真实家用手机/桌面麦 + 房间轻混响环境中，普通流行轻胸声的 `HNR` 常落在 `12–16 dB`、`CPP` 落在 `1.0–1.5`，直接导致用户《愿与愁》61 秒实录中 `1,011 / 2,566`（约 **39.4%**）有声帧落入 `待确认`，降低练唱直观反馈。
     - **建议**：
       - 在保持 CCMUSIC 基准不明显退化的前提下，在 `scripts/benchmark-register.ts` 中加入**轻度房间混响 + 低电平白噪增强测试集（模拟家用麦）**，联合调优 `cppDb`/`hnrDb` 中心点或基于 `profile.noiseFloorDb` 自适应下调 `cppWeight`；
       - 区分“强冲突不可信（标 `待确认`）”与“轻度置信度下降（仍给倾向标签但降低 `confidence`）”，目标将实录有效段 `待确认` 占比压低至 ~15%–20% 以内，同时保持高置信区精度 ≥ 85%。
  3. **成对个人校准权重在 `±12` 半音外线性归零，且 `upperMix` 存在盲区**：
     - `registerClassifier.ts:386-387`：`weight = 0.78 * clamp(1 - |midiFloat - chestRef.midi| / 12, 0, 1)`。若男声以 `C4` 完成成对校准，唱主歌低音（`C3`）或副歌高音（`C5`）时，个人校准权重直接衰减为 **0%**，完全退回未校准默认启发式！
     - 同时第 432 行 `upperMix` 要求 `weight < 0.3`，导致已完成成对校准但未录可选第 3 步 `mixRef` 的用户，在参考音 `±7.4` 半音范围内失去 `upperMix` 识别通道，只能落在极窄的 `0.425–0.575`（`intermediate`）区间。
     - **建议**：
       - 将远音区个人校准权重保留合理下限（例如 `0.25–0.35` 对与音高弱相关的 `H1-H2 / HER / UHR` 个人基线修正），或支持可选“双锚点扩展校准”（中低音真声 + 高音假声 + 同音成对锚点）；
       - 将 `upperMix` 门控从 `weight < 0.3` 改为 `!this.profile.mixRef`，避免成对校准用户反而在换声区失去混声提示。
  4. **单采样点即触发削波（`clipped`）易误报**：
     - `vocalAcoustics.ts:42`：`if (Math.abs(s) >= .999) clipped = true;` —— 4096 点中只要有 **1 个点**碰到 `0.999`（导入经过 Peak Normalize 到 `0 dBFS` 的 WAV 或轻度辅音瞬态极易发生），整帧即被判削波、强制 `uncertain = true` 并覆盖副标题为 `输入削波 · 请降低音量`。
     - **建议**：改为**连续 ≥ 3 个采样点**或**窗内累计 ≥ 6 个采样点**达到 `>= 0.998` 才标记 `clipped = true`。

---

### 【P1-3】IndexedDB 全量载入扩展性瓶颈与「重解析」WAV 冗余拷贝

- **精准定位**：
  - `src/storage/recordingStore.ts:167-172`
  - `src/components/ArchiveView.tsx:273-309`
- **根因**：
  1. `listRecordings()` 调用 `db.getAllFromIndex('recordings', 'by-date')` 一次性把全部历史录音的 `audioBlob`（单首 1 分钟 48 kHz 单声道 WAV ≈ 5.76 MB，3 分钟 ≈ 17.3 MB）和完整 `frames[]` 数组（每首数千到上万对象）全部反序列化进主线程内存，且**每次刷新都对全部历史录音重跑 `summarizeFrames(rec.frames)`**。
  2. `handleReanalyzeWithLatestEngine()`（`ArchiveView.tsx:291-300`）每次点击「重解析」都会生成新 ID `review-${Date.now()}` 并复制整份 `activeRec.audioBlob`，反复调优几次就会让手机本地存储翻倍飙升，极易触发移动端 WebView `QuotaExceededError`。
- **建议修复方案**：
  1. **IndexedDB Schema 升级至 v2（向后兼容自动迁移）**：拆分为三张 Object Store：
     - `recordings_meta`（仅存标题、时间、时长、音域摘要、声区分布、备注、`audioId`、`analysis` 配置 —— 每条 < 2 KB）；
     - `recordings_frames`（按 `recordingId` 惰性读取）；
     - `recordings_audio`（按 `audioId` 存储 `Blob`，支持多条分析记录共享同一份原始音频，删除时按引用计数清理孤儿音频）。
  2. **列表页只读 `recordings_meta`**，仅在点击「逐帧复盘」时按需加载 `frames` 与 `audioBlob`；同时缓存 `summaryVersion` 避免每次启动重复跑 `summarizeFrames`。
  3. **重解析提供明确选项**：默认「更新当前分析结果」（不复制 WAV）或「另存分析副本（共享原声 WAV）」，并在存档页顶部展示当前已用空间（`navigator.storage?.estimate()`）与「导出/导入全量备份」。
- **验收标准**：
  - 存入 20 条 2 分钟录音后，应用冷启动与切换存档列表耗时 < 50 ms，堆内存增量 < 10 MB；重复「重解析」5 次后磁盘占用几乎零增长；旧版 v1 IndexedDB 数据打开后自动无缝迁移且 0 丢失。

---

### 【P1-4】实时前瞻延迟可配置化与开声倒计时听觉辅助

- **精准定位**：
  - `src/audio/workers/pitchWorker.ts:26`（`LOOKAHEAD_REALTIME = 6`，固定 96 ms）
  - `src/components/PracticeControls.tsx`
- **问题分析**：
  - 当前 `LOOKAHEAD_REALTIME = 6`（96 ms）叠加 AudioWorklet 缓冲、ONNX 推理与 Canvas 渲染，实测端到端视觉滞后约 120–150 ms。唱慢速长音很稳，但练快速音阶/琶音/转音时会感觉“线条慢半拍”。
  - 开声练习中“听完示范 → 3 拍倒计时 → 开唱”目前为纯视觉倒计时，用户若盯着歌词或闭眼找气息容易错过第一拍进唱点。
- **建议修复方案**：
  1. 在设置中提供「延迟模式」切换：`低延迟（3 帧 / 48 ms，适合快音阶）` 与 `稳健（6 帧 / 96 ms，默认，减少弱泛音断线）`。
  2. 开声练习 3 拍倒计时增加**可选的轻柔节拍器预备拍提示音**（默认开或可静音，且严格在 `answerStart` 前 ≥ 150 ms 结束发声、并纳入 `inGuide()` 屏蔽窗，绝不污染独唱评分）。

---

### 【P2】交互体验、状态健壮性、移动端触控与 Android 真机工程清单

1. **【P2-1】录制开关触发 `realtimeClassifier.reset()` 导致唱到一半声区瞬态跳变**
   - **定位**：`src/App.tsx:207-210`
   - **现象**：`useEffect` 依赖 `[profiles, activeProfile, isRecording]`，点击录制或结束录制时都会调用 `vocalAudioEngine.updateConfig({ profile })`，而 Worker 收到 `profile` 会执行 `realtimeClassifier.setProfile()` 进而重置平滑状态（`this.reset()`）。
   - **修复**：仅当实际传递给 Worker 的 `profile` 对象引用/内容变化时才发送 `updateConfig({ profile })`（用 `lastSentProfileRef` 去重）。
2. **【P2-2】`finishRecording` 离线分析缺少进度条提示**
   - **定位**：`src/App.tsx:314-315`
   - **现象**：传入 `onProgress = undefined`，仅顶部按钮变成不可点的 `保存中`。中低端安卓手机分析 2–3 分钟录音需数秒，用户容易误以为卡死并强杀 App。
   - **修复**：接入 `onProgress` 状态，在顶栏或轻量 Toast 中显示 `正在离线生成高清曲线 64%…`。
3. **【P2-3】切换 Tab 卸载 `PracticeControls` 导致练习状态与复盘丢失**
   - **定位**：`src/App.tsx:571-574`
   - **现象**：用户刚唱完一条开声练习，临时切去「校准与音域」或「实时检测」看一眼再切回来，所选练习曲、升降调、BPM 与刚出炉的逐音诊断卡片全部清空。
   - **修复**：将选曲/调号/BPM 等配置提升至 `App` 或 `localStorage`，或在安全停止引导音的前提下保留最近一次练习复盘状态。
4. **【P2-4】`PianoSynth.stopGuide()` 切断共享 `masterGain`，波及节拍器与试音键**
   - **定位**：`src/audio/pianoSynth.ts:15-17, 29-35, 40, 79`
   - **现象**：`stopGuide()` 直接 `this.masterGain.disconnect()` 并重建，导致正在响的节拍器或手动试音瞬间被截断爆音。
   - **修复**：为示范引导音单独挂载子节点 `guideGain -> masterGain`，`stopGuide()` 仅淡出（5–15 ms 指数斜坡防咔哒声）并断开 `guideGain`。
5. **【P2-5】移动端触控规范与局部前端微性能打磨**
   - **触控高度不足**：`src/components/MonitorView.tsx:148-153` 的「重置音域」「专业模式」按钮仅有 `px-3` 而缺少纵向 `py-*`（建议 `py-2 min-h-[40px]`，靠近 44px 移动端触控标准）；`MonitorView.tsx:235` 门限偏移 `<select>` 同样缺少 `py-1`。
   - **存档页复盘性能微调**：
     - `ArchiveView.tsx:825`：`Math.max(...report.pitchBins.map((b) => b.total), 1)` 放在了 `.map()` 循环内部，应提到循环外部计算一次；
     - `ArchiveView.tsx` 按 `playheadSec` 查找当前高亮帧从线性 `.find()` 改为二分查找；
     - `PracticeControls.tsx` + `ExerciseChart.tsx` 演唱期 30fps `setTrace()` 会触发整个 SVG 全量重绘，建议将静态网格与目标音框 `React.memo` 隔离，或将动态演唱曲线抽成独立轻组件/Canvas 层。
6. **【P2-6】Android 工程配置一致性与实体真机必测清单**
   - **依赖版本对齐**：`package.json:17-18, 25` 中 `@capacitor/android` 为 `7.6.11`，而 `@capacitor/core` 与 `@capacitor/cli` 为 `^7.4.3`，建议统一对齐至同一 `7.6.x` 版本并重新同步锁文件。
   - **构建脚本去硬编码**：`scripts/build-android.ps1:27` 硬编码了 `$env:ANDROID_HOME\build-tools\34.0.0\apksigner.bat`，建议改为自动扫描 `$env:ANDROID_HOME\build-tools\*` 选取最新可用版本，找不到时再回退清晰报错。
   - **实体安卓真机专项核验（目前仅跑过 Android 15 x86_64 模拟器）**：
     1. **OEM WebView 麦克风预处理绕过**：部分国产安卓机型 WebView 的 `getUserMedia({ autoGainControl: false, noiseSuppression: false })` 会被系统底层强制走 `VOICE_COMMUNICATION` 通路，导致人声高次谐波被压扁、假声误判。务必在至少 2 台实体机（如华为/小米/OPPO/三星）对比“系统原生录音机录 WAV 导入复盘”与“App 内实时采集”的 `HER / HNR / CPP` 曲线；若差异显著，v1.6 值得增加一个极简 Capacitor 原生插件，直接调用 Android `AudioRecord(MediaRecorder.AudioSource.UNPROCESSED)`（不支持时回退 `VOICE_RECOGNITION`）向 JS 推 PCM。
     2. **防息屏（Wake Lock）**：练唱/录制 3 分钟不碰屏幕极易触发手机锁屏中断录音，建议在监听/录制/跟唱激活期间请求 `navigator.wakeLock?.request('screen')`（不支持时走 Capacitor KeepAwake）。
     3. **中断与外设鲁棒性**：验证来电/微信语音打断音频焦点后的恢复状态；验证连接蓝牙耳机进入免提 SCO 8/16 kHz 单声道时向用户弹出“蓝牙麦克风带宽受限，声区检测可能不准，建议改用有线耳麦或手机本体收音”提示。
     4. **正式发布签名与混淆**：当前仅产出 `debug` 包且 `android/app/build.gradle:21` `release.minifyEnabled` 为 `false`，对外分发前需补齐 Keystore 签名流程（秘钥绝不入库）与 Release 包实测。

---

## 三、推荐给 Codex 的分阶段执行路线图

| 阶段 | 目标版本 | 包含事项 | 预期收益 |
| :--- | :--- | :--- | :--- |
| **Phase 1（建议立即执行）** | **v1.4.1 热修版** | **P0-1**（Worker 串行锁 + UI 按钮保护）<br>**P0-2**（Canvas Ref 化 + 按需渲染 + 谐波示波器修帧 + 缩略条底图分离）<br>**P1-1**（剔除重复 14.85 MB WASM）<br>**P2-1 / P2-2 / P2-4 / 触控按钮 padding / Capacitor 版本对齐 / `build-android.ps1` 动态定位 `apksigner`** | 消除录播并发崩溃与播放 60fps 卡顿掉帧；APK 立减 **~4.5 MB**；修补所有已定位的交互毛刺，改动范围可控、低回归风险。 |
| **Phase 2（核心体验升级）** | **v1.5.0 声学与存储版** | **P1-2**（采样率不变 CPP + 混响/家用麦鲁棒性调优 + 个人校准远音区保底权重与 `upperMix` 放宽 + 连续采样削波判定）<br>**P1-3**（IndexedDB v2 元数据/帧/音频分表 + 重解析共享原声 + 存储配额与导出备份）<br>**P1-4**（延迟档位切换 + 倒计时轻拍提示） | 真实家用麦环境下显著降低无效 `待确认` 比例且不牺牲 CCMUSIC 精度；支持保存数十首长录音不卡顿、不爆空间；快速音阶跟唱更跟手。 |
| **Phase 3（真机产品化）** | **v1.6.0 真机与正式版** | **P2-3**（练习状态持久化）<br>**P2-5**（`ExerciseChart` 渲染隔离 + 二分查找）<br>**P2-6**（实体安卓机音频通路对比实测、必要时原生 `AudioRecord(UNPROCESSED)` 插件、WakeLock、蓝牙提示、Release 签名） | 补齐“模拟器通过 → 真实手机好用”的最后一公里，达到可长期日常练唱与分发的水准。 |

---

## 四、建议补充的自动化回归测试清单

在保留现有 33 条测试全部通过的前提下，建议 Codex 随各阶段补齐以下 6 组高价值自动化测试：

1. **Worker 并发安全测试（对应 P0-1）**：模拟实时 `realtime_chunk` 连续推送期间并发发起 `analyze_offline`，断言 `session.run()` 严格串行（最大并发计数 === 1）且双侧结果均完整无报错。
2. **声学特征采样率不变性测试（对应 P1-2.1）**：将同一段合成人声（含 10 阶谐波 + 典型共振峰）分别生成 `22050 Hz`、`44100 Hz`、`48000 Hz` 版本，断言 `cppDb`、`hnrDb`、`harmonicEnergyRatioDb`、`upperHarmonicRatioDb` 跨采样率偏差在预设容差内（如 `< 0.5 dB`）。
3. **声学抗噪/混响基准扩展（对应 P1-2.2 & 2.3）**：在 `scripts/benchmark-register.ts` 新增模拟家用房间（轻混响 + SNR 18–22 dB）的对照跑分，同时增加成对校准用户在距参考音 `±12` 半音处的测试断言（确保权重不跌破保底值）。
4. **削波判定防误触测试（对应 P1-2.4）**：构造 4096 点中仅有 1 个点 `= 1.0` 的信号，断言 `clipped === false`；构造连续 ≥ 3 个点 `= 1.0` 的真削波信号，断言 `clipped === true`。
5. **构建产物体积与去重断言（对应 P1-1）**：在 `scripts/` 或构建校验中检查 `dist/` 内匹配 `ort-wasm-*.wasm` 的文件数量必须严格等于 `1`。
6. **IndexedDB v1 → v2 迁移与共享音频引用计数测试（对应 P1-3）**：写入模拟 v1 旧记录后升级打开 v2，断言元数据/帧/音频完整保留；重解析后两份分析共享同一 `audioId`，删除其中一份时不删音频、删完最后一份时自动回收音频。

---

## 五、本机工程环境与协作交接备忘

- **项目与工具链路径（全部在 D 盘，勿往 C 盘装依赖/缓存）**：
  - 项目目录：`D:\code\project\vocal-scope`
  - Node 24：`D:\code\node24`（**不在系统 PATH**，命令行调用需先临时加入 `PATH` 或使用绝对路径 `D:\code\node24\node.exe` / `npm.cmd`）
  - Python 3.13：`D:\code\Python313`；Android 环境脚本：`D:\code\tools\android-env.ps1`；Gradle：`D:\code\tools\gradle-8.11.1`
- **网络与工具注意事项**：
  - PowerShell 下 `curl` 访问国际站点请加 `--ssl-no-revoke`；查找外部可执行文件请用 `where.exe` 或 `Get-Command -All`（勿用 `where`）。
  - 每次 `npm run build` 后若同步 Android，必须按顺序执行 `node.exe scripts/patch-android-manifest.mjs` → `cap sync android`，**切勿恢复自定义的匿名 `WebChromeClient`**，以免再次破坏安卓文件选择器。
- **开源许可红线**：
  - 保持项目依赖与模型处于 MIT / Apache-2.0 / BSD 许可范围（`SwiftF0` 为 MIT，`onnxruntime-web` 为 MIT），切勿引入 AGPL 等传染性许可组件。
