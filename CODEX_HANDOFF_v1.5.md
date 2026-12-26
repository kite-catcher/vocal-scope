# VocalScope（声域视界）v1.5.0 系统审计报告与 Codex 交接文档

> **审计对象**：`D:\code\project\vocal-scope`（`version: 1.5.0`，对比 `VocalScope-v1.4.0-source.zip` 共新增 4 个工程文件 + 1 份交接文档、修改 22 个文件、删除 0 文件）  
> **现场验证基线**：`npm test` 8 文件 **47 条用例全部通过**（1.24s）；`tsc --noEmit` 退出码 **0**；`releases/VocalScope-v1.5.0-debug.apk` 体积 **9.03 MB**（较 v1.4.0 的 13.67 MB 缩减 **34%**，仅含单份 `ort/ort-wasm-simd-threaded.wasm`）  
> **真声实录复测样本**：61.0 秒 48 kHz 真实家用麦男声清唱《愿与愁》+ 48 kHz 五度跟唱音频，以及 `VocalAcousticAnalyzer` 48 kHz vs 44.1 kHz 微基准测试  
> **文档说明**：本次为纯只读系统审计，未改动任何生产源码。本文档旨在向 Codex 准确反馈 v1.5.0 的亮点保护红线、实测暴露的回归缺陷（含精确文件行号与数据证据）及下一阶段优先执行清单。

---

## 一、v1.5.0 落地验收与保护红线（Must-Keep Invariants）

对比 v1.4 交接清单，Codex 在 v1.5.0 完成了大量高质量的架构级修复，并主动补齐了多个关键可靠性短板。以下成果已通过源码与实测核验，**后续迭代严禁回退**：

1. **Worker 并发竞态彻底根治（原 v1.4 P0-1）**：`src/audio/audioEngine.ts:340-430` 通过 `offlineQueue` 串行队列 + 独立临时离线 Worker（用完即 `terminate()`）彻底隔离实时流与离线推理，并配有 `hotfix.test.ts:24-62` 回归测试。
2. **APK 体积与单 WASM 校验闭环（原 v1.4 P1-1）**：`vite.config.ts:51-55` 利用 `worker.rollupOptions.output.assetFileNames` 将 ORT 内置资源与 `public/ort/` 归并为单份文件，配合 `scripts/check-wasm.mjs` 在 `npm run build` 强校验数量、路径与字节一致；APK 成功从 13.67 MB 压降至 **9.03 MB**。
3. **复盘渲染大幅降载（原 v1.4 P0-2 主体）**：`PitchRollCanvas.tsx:73-77, 541` 将 `playheadSec`/`loopRange`/`selectedFrame` 收入 `cursor` ref 并实现暂停后按需渲染，复盘谐波示波器改用 `frameAt()` 跟随播放头；`ArchiveView.tsx:148-214, 541-542` 缩略导览条底图与 CSS 播放头成功分离。
4. **跨采样率统一分析与防单点削波（原 v1.4 P1-2.1 / 2.4）**：`vocalAcoustics.ts:32-47, 89-108` 的 24-tap Blackman-sinc 分数延时滤波器统一到 48 kHz 频格，实测性能优秀（500 帧：`48 kHz = 0.182 ms/帧`，`44.1 kHz = 0.232 ms/帧`，仅增耗 28%）；连续 3 采样平顶才判削波；CCMUSIC 257 音原采样率与 48 kHz 不一致条目由 49 降至 17。
5. **高价值主动加固（超出 v1.4 建议，应继续保持）**：
   - IndexedDB `durability: 'strict'` 严格提交 + 首次保存失败后保留 `unsaved` 临时原声、`beforeunload` 拦截与一键重试/导出（`recordingStore.ts:175-180`、`App.tsx:70-76, 319-342, 520-544`）；
   - Android 原生 SAF 分块导出插件 `scripts/WavWriterPlugin.java` + `patch-android-manifest.mjs:55-71`；
   - 校准期间临时底噪门限 `calibrationFloorDb` 即时生效且退出自动恢复（`CalibrationView.tsx:143-147`、`pitchWorker.ts:593`）；
   - 录制前后 `realtimeProfile` 去重、保存进度条、`PianoSynth.stopGuide()` 独立 `guideGain`、`build-android.ps1` 动态扫描 `apksigner.bat`、`ArchiveView` 二分查帧 `frameAt()`。

---

## 二、v1.5.0 系统审计发现清单（P0 → P1 → P2）

### 【P0-1 — 实测证实的严重声学回归】8 kHz 限带 CPP 权重过重且白噪补偿不适用于真实房间，导致真实流行清唱大面积误判为假声与 `待确认`

- **实测对照数据（同一段 61.0 秒 48 kHz 真实用户男声清唱《愿与愁》，默认男声预设 `gateDb = -54`）**：

| 指标（《愿与愁》48 kHz 实录，默认男声预设） | v1.4.0 | v1.5.0 | 实测变化 |
| :--- | ---: | ---: | :--- |
| 有声总帧数 | 2,566 | 2,567 | 持平 |
| 全曲 `待确认 (uncertain)` 占比 | 1,011 (**39.4%**) | 1,371 (**53.4%**) | **+14.0%（明显恶化）** |
| 低音区（`< Bb3`，2,091 帧，占全曲 81.5%）`待确认` 占比 | 986 (**47.2%**) | 1,313 (**62.8%**) | **+15.6%（恶化）** |
| 全曲 `falsetto` 帧数（占比） | 1,228 (**47.9%**) | 1,527 (**59.5%**) | **+11.6%（严重偏假声）** |
| 低音区（`< Bb3`，男声低中音真声主歌）`falsetto` / `chest` | 792 / 296 | **1,076 (51.5%) / 322 (15.4%)** | 低音真声半数以上被判假声 |
| 中音区（`Bb3–E4`，476 帧）判定分布 & `medChestR` | 436 假 / 38 气 / 2 混（0.27） | **451 假 / 25 气 / 0 真 / 0 混（0.19）** | 胸声倾向进一步坍缩，仅 12.2% 待确认（高自信错判） |
| 声学中位数 `medCPP` / `medHNR` / `medNoiseRatioDb` | 0.59 / 13.0 dB / — | **0.49** / 13.4 dB / **-46.9 dB** | `noiseImpact = 0.00` 完全未触发 |

- **精准定位**：
  - `src/audio/dsp/vocalAcoustics.ts:270-288`
  - `src/audio/dsp/registerClassifier.ts:311-313, 392-400, 448-452`
- **根因分析（对 CCMUSIC 专业干声棚 + 合成白噪声的过拟合）**：
  1. **8 kHz 限带截断压低了真实人声 CPP 幅度**：`vocalAcoustics.ts:272-273` 将 48 kHz 下 8–24 kHz（占 2/3 频点）清零后再做 4096 点 IFFT，倒谱峰高整体被压缩，真实家用麦流行唱法的 `medCPP` 仅 **0.45（低音）– 0.69（中音）**（即便纯正无噪合成的 `五度跟唱` 中位数 `medCPP` 也仅 `0.65`）。
  2. **`cppWeight` 过高 + 悬崖式 Sigmoid 碾压了四个谐波特征**：`registerClassifier.ts:395-398` 对男声设 `center = 1.2`、斜率 `* 7`、权重高达 `0.55`。在 CCMUSIC 专业声乐棚持续强共鸣元音上该参数将准确度推高至 `199/257`，但对真实流行清唱 `CPP = 0.49` 时，`sigmoid((0.49 - 1.2) * 7) = 0.0069`，以 55% 权重一票否决 `HER / H1-H2 / UHR / Tilt`，直接把 `Bb3–E4` 全部打成高置信假声、把 `< Bb3` 低音真声打成 51.5% 假声 + 62.8% `待确认`！
  3. **5–8 kHz 高频功率比（`noiseRatioDb`）无法识别真实房间混响与普通麦滚降**：合成 `room()` 往全频段注入了平坦白噪声，从而抬高了 5–8 kHz 能量使 `noiseImpact` 触发；但真实家用麦克风与人声在 5–8 kHz 存在自然滚降，实测《愿与愁》`medNoiseRatioDb = -46.9 dB`，`noiseImpact = clamp((-46.9 + 28)/7, 0, 1) = 0`，降权与中心下移完全失效。
  4. **`weakEvidence` 阈值过宽**：`registerClassifier.ts:448` 新增 `Math.abs(chestRatio - 0.5) < 0.14`（覆盖 `0.36..0.64` 整整 28% 区间）即标 `uncertain`，在《愿与愁》上单独额外贡献了 **431 帧** `待确认`。
- **建议修复方案**：
  1. **回调默认 `cppWeight` 与斜率，恢复多维度均衡投票**：将限带模式下的 `cppWeight` 上限从 `0.55` 降至 `0.28–0.35`，斜率从 `* 7` 放缓至 `* 3.5–4.5`，并重新校准未校准男/女声的 `center`（避免以专业美声/民族干声棚强共鸣均值作为流行日常清唱的分界线）。
  2. **修正 8 kHz 限带倒谱能量缩放，并改进房间混响/弱周期感知**：
     - 8 kHz 限带时可对有效频带（0–8 kHz）计算固定点数倒谱或按有效带宽比例补偿 `cppDb` 尺度；
     - 不能仅依赖 5–8 kHz 白噪声比决定 `cppWeight`：当房间存在早期反射/轻混响但高频已滚降时（典型表现为 `noiseRatioDb < -35 dB` 但 `hnrDb` 落在 `8–16 dB`），同样应平滑下调 `cppWeight` 而非盲目给 55% 权重。
  3. **取消用 `weakEvidence` 粗暴吞并主标签**：保留 `intermediate`（`±0.055`）表示过渡区；对于 `0.36..0.445` 与 `0.555..0.64`，通过降低 `confidence` 数值表达“把握偏低”，不要直接覆盖主徽章为 `待确认`。
  4. **在 `benchmark-register.ts` 中加入防过拟合守护**：除 CCMUSIC 原声与白噪 `room` 外，新增**无平坦白噪的真实房间反射 + 高频自然滚降（LPF ~4.5–6 kHz）**场景，并把普通流行低中音真声（`< Bb3`）的误判假声率纳入回归门槛。

---

### 【P0-2 — React 生命周期时序 Bug】`ArchiveView` 首次打开或切换录音时，`PitchRollCanvas` 自动贴合音域读取的是陈旧 `framesRef.current`

- **精准定位**：
  - `src/components/ArchiveView.tsx:100-143`
  - `src/components/PitchRollCanvas.tsx:73-77, 97-113`
- **根因与触发路径**：
  - React 的 `useEffect` 按**子组件先于父组件**执行。
  - 用户从存档列表打开一条录音（或切换录音）时，`ArchiveView` 在 render 阶段算出新的 `previewFrames`，并触发 `fitSignal` 递增；但 `framesRef.current = previewFrames` 放在 `ArchiveView` 的 `useEffect`（第 141 行）中。
  - 提交阶段先执行子组件 `PitchRollCanvas` 第 97 行的 `useEffect([fitSignal, framesRef])`，此时 `framesRef.current` **仍是 `[]`（首次打开）或上一首录音的旧帧（切换录音）**！导致自动纵轴贴合本曲音域（`midiMin/midiMax`）彻底失效或错贴到上一首歌的音域。
- **建议修复方案**：
  - 在 `ArchiveView.tsx` 中将 `framesRef.current = previewFrames` 提前至渲染期同步更新（紧接 `previewFrames` 的 `useMemo` 之后），或为 `PitchRollCanvas` 增加离线只读帧 prop（或 `framesVersion` 信号），保证 `fitSignal` 执行时读到的一定是新录音的帧数据。
- **验收标准**：
  - 分别打开一首低音区录音和一首高音区（如 `C5–G5`）录音，验证首次打开及互切时纵轴均准确贴合当前录音实际音域。

---

### 【P1-1 — Android 导出缺口 + SAF 兼容与防连点】Android 端「导出 CSV」仍失效，`WavWriterPlugin` 存在 `"wt"` 兼容风险

- **精准定位**：
  - `src/storage/recordingStore.ts:187-266`
  - `scripts/WavWriterPlugin.java:21-75`
  - `src/components/ArchiveView.tsx:582, 1032`
- **具体缺陷**：
  1. **Android 端 CSV 导出不可用**：`recordingStore.ts:245` 仅对 `exportRecordingWav` 接入了原生 `WavWriterPlugin`，而 `exportRecordingCsv`（第 238 行）仍走 WebView 不接管的 `blob:` `<a download>`，导致安卓 APK 内点击「导出 CSV」静默无反应。
  2. **`openOutputStream(uri, "wt")` 兼容性隐患**：`WavWriterPlugin.java:50` 写死 `"wt"` 模式；在部分 Android OEM 文档提供器或云盘 SAF Provider 中 `"wt"` 会抛出 `UnsupportedOperationException` / `IllegalArgumentException`。建议先尝试 `"wt"`，失败时降级 `"w"`。
  3. **连点报错与销毁状态清理**：
     - `ArchiveView.tsx:582, 1032` 的「导出 WAV」按钮未加导出中禁用态，连点两次会直接撞上 `WavWriterPlugin.java:22` 的 `请先完成当前导出` 报错弹窗；
     - `WavWriterPlugin.java:81-91` 的 `handleOnDestroy()` 关闭了 `output` 但未将 `choosing` 重置为 `false`。
- **建议修复方案**：
  - 给 `WavWriterPlugin.choose` 增加可选参数 `mimeType`（默认 `"audio/wav"`），并在 `exportRecordingCsv` 中于 Android 平台复用同一原生分块导出通路（传 `"text/csv"`），一举打通 WAV 与 CSV 双格式原生导出；
  - `openOutputStream` 增加 `"wt"` → `"w"` 降级，`handleOnDestroy` 同步重置 `choosing = false`，`ArchiveView` 导出按钮补充 `exporting` 防连点状态。

---

### 【P1-2 — UI 徽章逻辑吞没与死代码】`breathy` 被并入 `uncertain` 导致「气声」在主界面永远显示为「待确认」

- **精准定位**：
  - `src/audio/dsp/registerClassifier.ts:450`（`const uncertain = masked || !!acoustics.clipped || voicedConfidence<.65 || breathy || ...`）
  - `src/components/MonitorView.tsx:127-130`
  - `src/components/ArchiveView.tsx:683`
  - `src/components/CalibrationView.tsx:522`
- **现象与影响**：
  - 三处界面主标签均优先判断 `register.uncertain ? '待确认' : ...`。由于 `breathy` 无条件令 `uncertain = true`，用户唱出典型气声时主徽章永远被覆盖为「待确认」，`MonitorView.tsx:129` 中的 `breathy: '气声倾向'`、`strong_mix: '过渡'`、`light_mix: '过渡'` 全部成为不可达死代码。
- **建议修复方案**：
  - 将主徽章文案优先级调整为：`削波 / 背景声掩盖 / 音高不稳 → 待确认`，`register === 'breathy' → 气声倾向`（副标保留 `声区待确认`），`personalMix → 接近个人混声`，`其他 uncertain → 待确认（或简洁模式明确展示过渡线索）`，并清理 `MonitorView.tsx:129` 的死分支。

---

### 【P1-3 — 离线 Worker 初始化竞态误杀 YIN 降级】`audioEngine.ts` 默认 `engineName = 'swiftf0'` 导致降级设备离线导入直接报错

- **精准定位**：
  - `src/audio/audioEngine.ts:60, 390-393`
  - `src/audio/workers/pitchWorker.ts:336, 437`
- **根因**：
  - `VocalAudioEngine` 初始值 `private engineName: PitchEngineName = 'swiftf0'`（第 60 行）。
  - 若运行环境不支持 WASM（实时 Worker 需要数百毫秒后才回报 `ready: yin`），而用户一打开应用便切到存档页导入音频，此时离线 Worker 触发 `ready` 降级 YIN 并带 `data.error` 时，第 390 行 `if (data.error && this.engineName === 'swiftf0')` 会错误地直接 `reject` 导致导入完全失败，而非像实时模式那样优雅降级到 YIN。
  - 同时 `pitchWorker.ts` 内部本身未对 `handleOfflineAnalysis` 加串行锁（虽当前由 `audioEngine.ts` 独立 Worker 规避，但在 Worker 内部补一把轻锁可防止未来误复用）。
- **建议修复方案**：
  - 新增 `private realtimeReadyEngine: PitchEngineName | null = null`，仅在 `realtimeReadyEngine === 'swiftf0'` 时将离线 Worker 的 WASM 初始化失败判为异常；未确认时允许离线 Worker 正常降级至 YIN 并在 UI 提示降级横幅。

---

### 【P1-4 — 多音高校准 UI 信息错位、单点删除缺失与偏吵房间 Step 1 自锁】

- **精准定位**：
  - `src/components/CalibrationView.tsx:161, 314-327, 582-625`
  - `src/audio/dsp/registerClassifier.ts:403-419`
- **具体问题**：
  1. **右侧「个人声学参考」只显示最后一次校准的音高**：用户先校 `C4`（含混声）再补校 `G4`（无混声），之后在左侧点击已校准的 `C4` 标签，右侧面板仍停在 `G4` 并提示「无个人混声参考」，造成用户误以为旧参考丢失。
  2. **缺少单个校准音高删除入口**：多点校准中某一个音唱坏了无法单独删掉，只能点「恢复预设」把所有已校准音高一锅端。
  3. **偏吵房间 Step 1 底噪检测可能自锁**：`CalibrationView.tsx:161` 只要任意 1 帧 `f.voiced` 即中止第 1 步。若房间空调/电脑风扇存在持续工频嗡声（如 100/120 Hz，电平 `-46 dB`，高于预设门限 `-50 dB`），SwiftF0 可能判定其有周期音高，导致用户陷入“必须测底噪才能抬高门限，但没抬门限又测不了底噪”的死循环。
  4. **单点校准用户远音区仍归零**：超过参考音 `±12` 半音时权重仍直接降为 0，若用户仅校准了 1 个音且歌曲跨 2 个八度，首尾两极会骤然跳回未校准默认模型（加上当前 P0-1 的默认偏假声问题，落差感更明显）。
- **建议修复方案**：
  - 右侧「个人声学参考」随左侧当前选中 `target` 展示对应的已保存参考组（并列明 `已保存 N 组参考音`），为每个已存参考音提供独立的「删除此音」按钮；
  - Step 1 底噪检测改用连续有效人声判定（例如连续 ≥ 8 帧 `voiced && loudnessDb > -38 && frequencyHz >= 110` 才报错中断），容忍偶发 1–2 帧工频/环境周期杂波；
  - 当距离最近校准点 > 12 半音时，对音高弱相关的 `HER / UHR` 偏置保留平滑保底或引导用户补采第二个舒适音。

---

### 【P1-5 — IndexedDB 仍为 v1 全量载入架构，多录音与多次「重解析」存在内存/空间隐患（沿自 v1.4 P1-3）】

- **精准定位**：
  - `src/storage/recordingStore.ts:167-172`
  - `src/components/ArchiveView.tsx:273-309`
- **现状**：
  - `listRecordings()` 仍一次性把所有历史录音的 `audioBlob` 与完整 `frames[]` 读入内存并对全部条目重跑 `summarizeFrames()`；
  - 结合 v1.5 新增的「用当前校准重解析」高频操作，用户每次点击「重解析并另存」都会再克隆一份完整的 WAV Blob（3 分钟 48 kHz 单声道 ≈ 17.3 MB），反复对比几次即迅速耗尽移动端存储配额。
- **建议修复方案**：
  - 升级 IndexedDB Schema v2：拆分为 `recordings_meta`、`recordings_frames`、`recordings_audio` 三表；列表仅读 meta，点开复盘再惰性加载帧与 WAV；「重解析并另存」与原录音共享 `audioId`（删除时按引用计数回收孤儿音频），并补齐 v1 → v2 自动迁移测试与存储空间用量显示。

---

### 【P2 — 渲染微性能、交互体验与工程构建卫生清单】

1. **【P2-1】复盘滑块拖动重建 `ResizeObserver` + 播放期间 `ArchiveView` 60fps 整页重渲染**
   - **定位**：`src/components/PitchRollCanvas.tsx:557`（`profile` 仍在主 `useEffect` 依赖数组，拖动微调滑块每步重建 `ResizeObserver`）、`src/components/ArchiveView.tsx:216-232, 825-865`（播放期 60fps `setPlayheadSec` 触发整个 1063 行组件重渲染，`maxTotal` 在 `.map()` 内每帧重复计算）。
   - **修复**：将 `profile / keyRoot / useSolfege / showHarmonics` 一并收入 `PitchRollCanvas` 的 `renderPropsRef`（挂载期仅建一次 `ResizeObserver`）；将底部 `RecordingReport` 柱状图区抽成 `React.memo` 子组件并把 `maxTotal` 提到循环外。
2. **【P2-2】`MonitorView.tsx` 移动端触控高度仍偏窄（沿自 v1.4 P2-5，v1.5 未改动该文件）**
   - **定位**：`src/components/MonitorView.tsx:148-153, 235`
   - **修复**：「重置音域」「专业模式」补 `py-2 min-h-[40px]`，门限偏移 `<select>` 补 `py-1`。
3. **【P2-3】顶栏保存期按钮保护、切 Tab 练习状态保留与延迟/倒计时体验项**
   - `src/App.tsx:476`：「开始检测」按钮建议改为 `disabled={starting || saving}`，防止保存分析期间触发额外音频初始化竞争；
   - `src/App.tsx:571-574`：切换 Tab 卸载 `PracticeControls` 仍会丢失当前选曲、升降调、BPM 与刚唱完的复盘结果；
   - `src/audio/workers/pitchWorker.ts:26` 与 `PracticeControls.tsx`：可按需补充实时前瞻延迟档位（`低延迟 3 帧 / 48 ms` vs `稳健 6 帧 / 96 ms`）与 3 拍倒计时可选轻拍提示音。
4. **【P2-4】构建配置与仓库卫生细节**
   - **依赖版本对齐**：`package.json:17-18, 25` 中 `@capacitor/android` (`7.6.11`) 与 `@capacitor/core` / `@capacitor/cli` (`^7.4.3`) 仍未对齐，建议统一至 `7.6.x`。
   - **PWA 预缓存清单去重**：`vite.config.ts:11, 38` 的 `includeAssets` 与 `workbox.globPatterns` 重叠，导致产物 `dist/sw.js` 的 `precacheAndRoute` 中 `ort/ort-wasm-simd-threaded.wasm`、`models/swiftf0.onnx`、`icons/*`、`worklets/vocal-processor.js` 均被重复列出两次，建议精简 `includeAssets`（保留非 `globPatterns` 覆盖项或设为 `[]`）。
   - **`.gitignore` 遗漏 `releases/`**：项目根目录现存放 `VocalScope-v1.4.1-debug.apk` 与 `VocalScope-v1.5.0-debug.apk`（共 ~18 MB），建议在 `.gitignore` 追加 `releases/` 防止大二进制包误入 Git。
   - **控制台 `/favicon.ico` 404**：Playwright 12/25 日志连续出现 `404 /favicon.ico`，建议在 `public/` 放一个轻量 `favicon.ico` 或确保图标引用无 404 噪音。
5. **【P2-5】实体安卓真机专项核验（仍待真机实测）**
   - 在真实手机上实测 `WavWriterPlugin` 导出 3 分钟（~17 MB）WAV 与 CSV 的耗时、内存峰值及不同系统文件管理器兼容性；
   - 实体机对比“系统原生录音机干声导入”与“App 内 WebView 实时采音”的频谱差异（验证 OEM 底层是否无视 `autoGainControl: false`；若被强行压扁泛音，v1.6 值得引入极简 Capacitor 原生 `AudioRecord(UNPROCESSED)` 采集插件）；
   - 补齐练唱/录制期防息屏（Screen Wake Lock）、来电音频焦点恢复、蓝牙免提 SCO 降采样提醒以及 Release Keystore 签名构建流程。

---

## 三、建议给 Codex 的下一阶段优先执行顺序（v1.5.1 → v1.6.0）

| 优先级 | 建议版本 | 核心任务 | 验收量化目标 |
| :--- | :--- | :--- | :--- |
| **第一优先（立即修复）** | **v1.5.1 热修版** | 1. **P0-1**：回调限带 `cppWeight` / 斜率、修正房间无白噪场景下的 CPP 压制与过宽 `weakEvidence`<br>2. **P0-2**：修复 `ArchiveView` `fitSignal` 读取旧 `framesRef` 时序 Bug<br>3. **P1-1**：扩展 `WavWriterPlugin` 支持 Android CSV 导出、`"wt"`→`"w"` 降级、导出按钮防连点<br>4. **P1-2**：修复「气声倾向」被 `待确认` 吞没并清理 `MonitorView` 死分支<br>5. **P1-3 & P2-2 / P2-4**：修复离线 YIN 降级误杀、补按钮 padding、去重 `sw.js`、`.gitignore` 加 `releases/` | 1. CCMUSIC 257 音保持 ≥ 75% 且跨采样率稳定；<br>2. 真实流行男声实录《愿与愁》`< Bb3` 低音区不再 > 50% 误判假声，全曲 `待确认` 从 53.4% 显著压降至 ≤ 25%–30%；<br>3. Android 端 WAV & CSV 均可原生导出；<br>4. 现有 47 条 + 新增回归测试 100% 通过。 |
| **第二优先（存储与校准完善）** | **v1.5.2 / v1.6.0-alpha** | 1. **P1-5**：IndexedDB v2 元数据/帧/共享音频分表 + 迁移单测 + 空间统计<br>2. **P1-4**：多音高校准右侧参考随选中音高切换、支持单音高删除、放宽 Step 1 工频防自锁<br>3. **P2-1 & P2-3**：`PitchRollCanvas` 全 props ref 化、`ArchiveView` 报告区 `React.memo`、切 Tab 保留练习态 | 多次「重解析并另存」存储零倍增；20 条长录音冷启动 < 50 ms；复盘拖动滑块 0 次 `ResizeObserver` 重建。 |
| **第三优先（实体真机产品化）** | **v1.6.0 正式版** | **P2-5**：实体安卓真机音频通路实测（必要时原生 `AudioRecord(UNPROCESSED)`）、WakeLock、蓝牙 SCO 提示、Release 签名构建 | 真机连续练唱/录制 3 分钟不息屏、不丢原声、高次谐波无 OEM AGC 失真。 |

---

## 四、建议新增的自动化回归测试

1. **真实风格低中音真声防假声坍缩测试（对应 P0-1）**：构造典型流行清唱特征（中等 `HER = -2 dB`、`H1-H2 = 5 dB`、`HNR = 13 dB`、低 `CPP = 0.50`、无高频白噪 `noiseRatioDb = -46 dB`，音高 `E3/G3`），断言默认男声预设下不得将其判为高置信 `falsetto`。
2. **房间混响（无白噪）+ 高频滚降基准（对应 P0-1）**：在 `scripts/benchmark-register.ts` 新增 `reverb` 场景（早期反射 + 5 kHz 柔和低通，无平坦白噪），避免分类器仅靠 `noiseRatioDb` 过拟合合成白噪。
3. **气声主标签可见性测试（对应 P1-2）**：断言高气声度 + 低闭合帧在 UI 状态映射中显示「气声倾向」而非被「待确认」吞没。
4. **`ArchiveView` 打开/切换录音自动贴合音域测试（对应 P0-2）**：验证切换到高音区录音后 `fitSignal` 读到的已是新录音的 `frames`，而非空数组或上一首的旧帧。
5. **离线 Worker 降级 YIN 时序测试（对应 P1-3）**：在实时 Worker 尚未完成 `ready` 前发起 `analyzeAudioFile` 并模拟离线 Worker 降级返回 `ready: yin + error`，断言离线分析优雅降级完成而非直接 `reject`。
6. **IndexedDB v1 → v2 迁移与共享音频引用计数测试（对应 P1-5）**：验证旧数据零丢失迁移、重解析共享 `audioId`、删完最后一条引用才回收音频 Blob。
