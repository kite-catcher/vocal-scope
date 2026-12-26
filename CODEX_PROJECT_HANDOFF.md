# 声域视界（VocalScope）完整项目交付与接续开发文档（面向 Codex 新会话）

> **文档定位**：本文件为 **零前置上下文（Cold-Start）总交付文档**。任何全新开启的 Codex 会话只需通读本文档，即可完整掌握本项目目标、当前 `v1.5.0` 代码架构、现场验证基线、必须保护的不变量、已定位的全部缺陷、本机开发环境与算法/产品中长期升级方向，直接衔接后续开发。  
> **项目根目录**：`D:\code\project\vocal-scope`（当前非 Git 仓库，尚无 `.git` 目录）  
> **当前版本**：`1.5.0`（2026-12-25）  
> **历史阶段审计档案**（保留备查，核心结论已全部整合入本文）：`CODEX_HANDOFF_v1.4.md`、`CODEX_HANDOFF_v1.5.md`；历史对照包与截图位于 `D:\Documents\Codex\2026-12-23\new-chat\outputs\`。

---

## 一、项目愿景与当前进展总览

### 1.1 产品定位
**声域视界（VocalScope，`com.vocalscope.app`）** 是一款**纯端侧、离线优先、零后端**的跨平台人声音高与声区检测练唱工具（对标“知唱音域音调仪”并强化声区可解释性与离线复盘），使用同一套 TypeScript / React 源码同时交付三种形态：
1. **PC 本地 Web 应用**（`npm run serve:pc` / `start-pc.bat`）
2. **手机局域网离线 PWA**（`npm run serve:lan` / `start-android-lan.bat`，HTTPS 自签名证书 + 终端二维码，安装到主屏幕后可完全离线运行）
3. **Android 原生 APK**（Capacitor 7 打包，`./scripts/build-android.ps1` 本地构建或 GitHub Actions 云端自动构建）

### 1.2 核心功能现状（截至 v1.5.0）
- **实时检测（Monitor）**：60fps 钢琴卷帘（支持音名/首调简谱切换、琴键试听、拖拽/捏合缩放、单帧点选查参数）、音分偏离表、简洁/专业双模式、实时谐波谱（H1–H8）示波器、长音稳定度/颤音检测、稳定音域统计（`StableRange` 连续 9 帧 / 128 ms 窗口）。
- **个人声区校准（Calibrate）**：支持**多音高同音成对校准**（底噪检测 → 同音同元音舒适真声 → 轻柔假声 → 可选个人混声 → 可选双次滑音换声区复核，接受上行+下行复核）、校准期临时底噪门限（`calibrationFloorDb`）、即时试唱与全局偏置微调（`registerBias`）。
- **开声练习（Practice）**：内置 6 套音阶模进练习，采用“先听钢琴示范（不计分）→ 3 拍倒计时 → 独唱评分 → 逐音诊断（命中/偏高偏低/漏唱/过轻/低八度）+ 单音重练”防串扰流程，另提供耳机同步伴奏模式与独立节拍器。
- **本地录制与存档复盘（Archive）**：录制按真实 WAV 采样点数计时、清屏/重置音域/切麦不丢原声；采用“IndexedDB `strict` 先落盘原声 → 独立临时离线 Worker 生成高清曲线”机制，首次落盘失败自动保留临时原声并弹出抢救横幅（重试保存 / 导出 WAV / 防关页提醒）；支持导入外部音频（`.wav/.mp3/.m4a/.ogg/.flac`）、倍速播放、AB 循环、5 ms 滑块重算、全曲声区分布报告、导出 WAV（Android 端走原生 SAF 插件）与 CSV。

### 1.3 版本演进与当前实测基线
- **v1.0 → v1.2**：搭建 `SwiftF0` ONNX + 物理声学特征 + 钢琴卷帘 + 校准/练习/存档基础闭环。
- **v1.3 → v1.4.0**：修复录播时间轴错位、开声钢琴串扰、Android WebView 文件选择器被覆盖问题；引入 CCMUSIC 257 音定量评测（直接命中 `46.3% → 68.1%`，48 kHz `71.6%`）、同音成对校准、重复滑音校验与 `uncertain` 待确认态。
- **v1.4.1 → v1.5.0（当前代码状态）**：
  - **测试基线**：`npm test` 8 个测试文件 **47 条用例全部通过**（1.24s）；`tsc --noEmit` 0 错误。
  - **包体基线**：`releases/VocalScope-v1.5.0-debug.apk` 体积 **9.03 MB**（较 v1.4.0 的 13.67 MB 瘦身 **34%**），构建脚本 `scripts/check-wasm.mjs` 强校验 `dist/` 仅存在单份 `ort/ort-wasm-simd-threaded.wasm`（14.16 MB 原始 / 4.30 MB 压缩）。
  - **并发与渲染**：离线分析改为排队 + 独立临时 Worker（彻底消除 ONNX `Session already started` 并发崩溃）；`PitchRollCanvas` 暂停后按需渲染、复盘谐波示波器跟随播放头、缩略条底图与 CSS 播放头分离。
  - **声学与存储**：24-tap Blackman-sinc 分数延时统一 48 kHz（44.1 kHz 实测 0.232 ms/帧，比 48 kHz 仅增耗 28%）、48–80 ms 低音自适应窗、8 kHz 限带 CPP + 宽带噪声补偿、3 采样连续平顶削波检测、多音高成对校准共存、IndexedDB `durability: 'strict'` + Android 原生 `WavWriterPlugin`。
  - **评测数据**：CCMUSIC 257 音原采样率 `175 → 197`（76.7%）、48 kHz `184 → 199`（77.4%），跨采样率不一致 `49 → 17`；合成 20 dB 白噪 `room` `100 → 168/256`。
  - **⚠️ 实测关键预警**：在真实 61 秒家用麦男声流行清唱《愿与愁》上，v1.5.0 出现了明显的**对 CCMUSIC 过拟合回归**（详见第四章 P0-1）。

---

## 二、完整技术栈与代码目录地图

### 2.1 七层技术栈明细

| 层级 | 核心技术与版本 | 说明与约束 |
| :--- | :--- | :--- |
| **前端 UI 与状态** | React `19.1.1` · TypeScript `5.9.2`（`strict` / `ES2022`）· Tailwind CSS `3.4.17` · `lucide-react` `0.542.0` | 无 Redux/Zustand/Router；高频音频帧走 `useRef`，UI 文本节流 ~18fps |
| **可视化** | 原生 HTML5 Canvas 2D · 轻量 SVG | 零外部图表库；`PitchRollCanvas` 独立渲染，`ExerciseChart` 用 SVG |
| **音频与线程** | Web Audio API（`AudioWorklet` + `ScriptProcessorNode` 降级）· ES Module Web Worker | 512 采样/块（~10.7ms）Transferable；实时常驻 Worker + 离线临时 Worker |
| **AI 推理与 DSP** | `SwiftF0`（135 KB ONNX）· `onnxruntime-web` `1.22.0`（纯 WASM 单线程 SIMD）· 零依赖自研 TS DSP | `numThreads = 1, proxy = false`（免 COOP/COEP 响应头，全端通用）；异常降级手写 `YIN` |
| **存储与原生桥接** | `localStorage` · IndexedDB（`idb` `8.0.3`，`strict`）· 自研 Android Java 插件 `WavWriterPlugin` | 录音 Blob + 帧存 IndexedDB；Android 用 SAF `ACTION_CREATE_DOCUMENT` 分块写文件 |
| **构建与跨端** | Vite `7.1.4` · `vite-plugin-pwa` `1.0.3` · Capacitor 7（`android 7.6.11` / `core,cli ^7.4.3`）· Gradle `8.11.1` / JDK 21 / SDK `23..35` | `dist/` 单 WASM 强校验；原生环境注销 PWA SW；内置 OpenSSL HTTPS 服务 |
| **测试与 CI** | Vitest `3.2.4` · `jsdom` `26.1.0` · GitHub Actions | 47 条单测 + CCMUSIC 离线基准脚本 + 云端自动打 Debug APK |

> **开源许可红线**：全部核心依赖与 `SwiftF0` 模型均为 **MIT 协议**（见 `THIRD_PARTY_LICENSES.md`）。后续严禁引入 AGPL（如 Ultralytics）或 GPL 传染性许可组件。

### 2.2 运行时数据流拓扑

```text
[麦克风] ──► AudioWorklet (512 采样/块, ~10.7ms, Transferable)
                 │
                 ▼
         主线程 VocalAudioEngine (src/audio/audioEngine.ts)
          ├─► 实时 PCM 录制缓冲 ──► 停录 encodeWavMono16 ──► IndexedDB (strict 先落盘)
          │                                                      │
          │                                                      ▼
          │                                            offlineQueue 串行队列
          │                                            独立临时 Worker (SwiftF0 批处理 + 48kHz 声学) ──► terminate()
          │
          └─► 常驻实时 Worker (src/audio/workers/pitchWorker.ts)
               ├─► 4阶 Butterworth 降采样 16kHz ──► ORT-Web WASM (SwiftF0 135KB) ──► F0 + 置信度
               └─► 原生采样率对齐窗 ──► 24-tap Sinc 48kHz ──► 4096 FFT/倒谱 ──► RegisterClassifier
                                                                                │
                                                                                ▼
                                                                 主线程 framesRef (绕过 React 渲染)
                                                                  ├─► PitchRollCanvas (Canvas 2D)
                                                                  └─► React HUD (~18fps 节流)
```

### 2.3 代码目录与核心文件职责速查

```text
D:\code\project\vocal-scope\
├── package.json / vite.config.ts / tsconfig.json / tailwind.config.js / capacitor.config.ts
├── public/
│   ├── models/swiftf0.onnx                 # 135 KB MIT 基频模型
│   ├── ort/ort-wasm-simd-threaded.{wasm,mjs} # ORT-Web 纯 WASM 运行时（单份）
│   └── worklets/vocal-processor.js         # 512 点单声道 AudioWorklet 采集器
├── scripts/
│   ├── prepare-assets.mjs                  # 从 node_modules 复制最小 ORT WASM 集到 public/ort/
│   ├── check-wasm.mjs                      # npm run build 门禁：强校验 dist/ 仅含单份匹配 WASM
│   ├── patch-android-manifest.mjs          # 注入录音权限、同步版本号、Android 15 深色栏、注册 WavWriterPlugin
│   ├── WavWriterPlugin.java                # Android 原生 SAF 文件分块导出插件源码
│   ├── build-android.ps1                   # 本机全流程测试 + 构建 + 校验 APK 脚本
│   ├── serve.mjs                           # PC HTTP / 局域网 OpenSSL 自签名 HTTPS + 二维码服务
│   └── benchmark-register.ts               # CCMUSIC 单音离线评估脚手架（支持 48000 与 room 参数）
├── src/
│   ├── App.tsx                             # 顶层状态、Tab 切换、录播/保存/unsaved 抢救、快捷键
│   ├── audio/
│   │   ├── types.ts                        # 全量数据结构（PitchFrame/AcousticFeatures/CalibrationProfile 等）
│   │   ├── audioEngine.ts                  # 麦克风采集、录音、guide 屏蔽窗、独立离线 Worker 队列
│   │   ├── workers/pitchWorker.ts          # 实时流推理 + 离线批处理分析 Worker
│   │   ├── session.ts                      # nativeSample、captureGate/fileGate/reviewGate、archiveDuration、frameAt 二分查帧
│   │   ├── pianoSynth.ts                   # Web Audio 电钢琴（独立 guideGain）与节拍器合成
│   │   ├── practice.ts / musicTheory.ts    # 6 套开声曲目、目标导轨生成、音名/首调简谱换算
│   │   ├── wavEncoder.ts                   # 手写 16-bit PCM WAV 编码器
│   │   └── dsp/
│   │       ├── fft.ts                      # 零依赖基-2 Cooley-Tukey RealFFT + 实数倒谱 IFFT
│   │       ├── resampler.ts                # 4 阶 Butterworth 抗混叠流式/离线降采样（→ 16 kHz）
│   │       ├── vocalAcoustics.ts           # 48 kHz 分数延时统一、H1-H2/HER/UHR/Tilt/Alpha/HNR/8kHz CPP/削波
│   │       ├── registerClassifier.ts       # 多特征声区分类器、多音高个人参考投影、buildCalibrationFromSamples
│   │       ├── calibration.ts              # 连续稳态取样 calibrationRun、上下行滑音换声点检测 slideTransition
│   │       ├── stableRange.ts              # 9 帧 / 128 ms 稳定音域统计器
│   │       ├── scoreNote.ts                # 开声跟唱中间 60% 窗逐音评估（hit/miss/quiet/silent/unclear/missing）
│   │       ├── vibratoAnalyzer.ts          # 颤音速率/幅度与长音稳定度分析
│   │       └── yinFallback.ts              # SwiftF0 不可用时的纯 TS YIN 基频降级算法
│   ├── components/
│   │   ├── MonitorView.tsx                 # 实时检测页（简洁/专业模式切换、音分表、工具条）
│   │   ├── VocalDashboard.tsx              # 专业模式右侧仪表盘（胸头倾向条、闭合/气声、底层参数折叠卡）
│   │   ├── PitchRollCanvas.tsx             # 60fps/按需渲染钢琴卷帘 + 谐波示波器 + 手势交互
│   │   ├── CalibrationView.tsx             # 多音高分步校准向导 + 试唱微调 + 声学指纹面板
│   │   ├── PracticeControls.tsx / ExerciseChart.tsx / Metronome.tsx # 开声练习与节拍器
│   │   └── ArchiveView.tsx                 # 音频导入、列表、逐帧复盘、缩略导览条、5ms 精调与报告
│   ├── storage/
│   │   ├── profileStore.ts                 # localStorage 档案与设置读写
│   │   └── recordingStore.ts               # IndexedDB 存取（durability: strict）、报告统计、CSV/WAV 导出
│   └── audio/__tests__/ & storage/recordingStore.test.ts # 8 个测试文件（47 条单测）
├── releases/                               # 本机构建产出的 debug APK（建议加入 .gitignore）
└── .github/workflows/build-android-apk.yml # 云端自动构建 Debug APK 工作流
```

---

## 三、必须守护的架构红线（Must-Keep Invariants）

后续任何修改都**不得破坏**以下 8 条已验证契约：

1. **原声优先持久化与失败抢救**：`finishRecording()` → `persistTake()` 必须先用 `durability: 'strict'` 落盘原始 WAV，失败时保留 `unsaved` 临时原声供重试或导出，再从零离线分析曲线；清屏、重置音域、换麦不得丢失录制音频；录音时长以真实样本为准（`nativeSample` 累计取整无 44.1 kHz 漂移）。
2. **实时与离线推理物理隔离**：`analyzeAudioFile()` 走串行队列与独立临时 Worker（结束后 `terminate()`），严禁让实时流和离线批处理并发共享同一个 `ort.InferenceSession`。
3. **单份 WASM 强约束**：`npm run build` 必须维持 `scripts/check-wasm.mjs` 通过，确保 `dist/` 与 APK 内仅含 `ort/ort-wasm-simd-threaded.wasm` 一份。
4. **开声练习零串扰**：默认先听钢琴示范（不评分）→ 3 拍倒计时 → 独唱评分；示范期间的音频帧必须由 `vocalAudioEngine.inGuide()` 屏蔽，不得进入 `StableRange` 与评分窗。
5. **Android WebView 原生能力完整**：**严禁恢复覆盖 Capacitor `BridgeWebChromeClient` 的自定义匿名 `WebChromeClient`**（曾导致安卓 `<input type="file">` 音频导入彻底失效）；原生平台禁用 PWA Service Worker；重建 `android/` 后务必先执行 `scripts/patch-android-manifest.mjs` 再 `cap sync android`。
6. **稳定音域口径统一**：实时检测、存档摘要与高/低音定位帧三处必须共用 `StableRange`（连续 9 帧 / 128 ms 窗口）。
7. **校准质量与认识论诚实**：样本不足、差异过小、音高飘移或滑音不一致时绝不覆盖原档案；不在缺少个人参考时将过渡音色包装为“已确认混声”；不篡改既有音域边界。
8. **开源许可与磁盘洁净**：只使用 MIT/Apache-2.0/BSD 依赖；本机所有新增依赖、虚拟环境、工具与缓存一律放 `D:\code`，严禁写入 C 盘。

---

## 四、本机开发环境与 Windows/Android 防踩坑备忘

- **工具链路径（全在 D 盘）**：
  - Node 24：`D:\code\node24`（**不在系统 PATH**，每次 PowerShell 需先 `$env:PATH = "D:\code\node24;$env:PATH"`，调用 `node.exe` / `npm.cmd`）
  - Python 3.13：`D:\code\Python313`（本机另有已配好的 PyTorch `cu130` 环境与 **RTX 5070 Ti / Blackwell `sm_120`** GPU，适合训练轻量端侧声区模型；注意 CUDA ≤ 12.6 不支持 `sm_120`，必须用 `cu128+` / `cu130`）
  - Git / OpenSSL：`D:\code\Git`（`D:\code\Git\usr\bin\openssl.exe`）
  - Android 工具链：`D:\code\tools\android-env.ps1`（JDK 21、Android SDK 35、Gradle `D:\code\tools\gradle-8.11.1`）
  - PyPI 镜像：仅使用腾讯云 `https://mirrors.cloud.tencent.com/pypi/simple/`（清华源本机不可达，阿里云滞后）
- **常用验证命令（在 `D:\code\project\vocal-scope` 下执行）**：
  ```powershell
  $env:PATH = "D:\code\node24;$env:PATH"
  npm.cmd test                       # 运行全部 47 条单测
  npm.cmd run build                  # tsc --noEmit + vite build + check-wasm.mjs
  ./scripts/build-android.ps1        # 全量测试 + Web 构建 + Android 同步 + Debug APK + apksigner 校验
  # CCMUSIC 离线评估（如需复跑）：
  .\node_modules\.bin\vite-node.cmd scripts/benchmark-register.ts <样本目录> <新报告.json> 48000 room
  ```
- **Windows / Shell 注意事项**：
  - PowerShell 查找可执行文件用 `where.exe` 或 `Get-Command -All`（勿用 `where`）；
  - 访问国际站点的 `curl` 命令需加 `--ssl-no-revoke`；
  - 项目目录目前尚未初始化 `.git`，如后续建库提交前务必先在 `.gitignore` 中补充 `releases/`。

---

## 五、当前已定位问题全量清单（P0 → P1 → P2，附精确源码位置与实测数据）

### 【P0-1 — 严重声学回归（实测证实）】默认模式下真实流行清唱大面积误判为假声与 `待确认`

- **实测对照证据**：使用同一段 61.0 秒 48 kHz 真实家用麦男声清唱《愿与愁》（默认男声预设，`gateDb = -54`）分别跑 v1.4.0 与 v1.5.0：

| 指标（《愿与愁》48 kHz 实录，默认男声预设） | v1.4.0 | v1.5.0 | 变化 |
| :--- | ---: | ---: | :--- |
| 有声总帧数 | 2,566 | 2,567 | 持平 |
| 全曲 `待确认 (uncertain)` 占比 | 1,011 (**39.4%**) | 1,371 (**53.4%**) | **+14.0%（明显恶化）** |
| 低音区（`< Bb3`，2,091 帧，占全曲 81.5%）`待确认` 占比 | 986 (**47.2%**) | 1,313 (**62.8%**) | **+15.6%（恶化）** |
| 全曲 `falsetto` 帧数（占比） | 1,228 (**47.9%**) | 1,527 (**59.5%**) | **+11.6%（严重偏假声）** |
| 低音区（`< Bb3` 男声主歌真声段）`falsetto` / `chest` | 792 / 296 | **1,076 (51.5%) / 322 (15.4%)** | 低音真声半数以上错判为假声 |
| 中音区（`Bb3–E4`，476 帧）分布 & `medChestR` | 436 假 / 38 气 / 2 混（0.27） | **451 假 / 25 气 / 0 真 / 0 混（0.19）** | 胸声倾向坍缩，仅 12.2% 待确认（高自信错判） |
| 实测声学中位数 `medCPP` / `medHNR` / `medNoiseRatioDb` | 0.59 / 13.0 dB / — | **0.49** / 13.4 dB / **-46.9 dB** | `noiseImpact = 0.00` 完全未触发 |

- **源码定位**：`src/audio/dsp/vocalAcoustics.ts:270-288`、`src/audio/dsp/registerClassifier.ts:311-313, 392-400, 448-452`。
- **根因机制**：
  1. `vocalAcoustics.ts:272-273` 将 48 kHz 下 8–24 kHz（2/3 频点）清零后再做 IFFT，压低了真实人声 `cppDb` 尺度（流行清唱中位数仅 `0.45–0.69`）；
  2. `registerClassifier.ts:395-398` 对男声设了 `center = 1.2`、斜率 `* 7`、权重高达 **`0.55`**（向 CCMUSIC 专业干声棚过拟合）。当真实流行唱法 `CPP = 0.49` 时，`sigmoid((0.49 - 1.2) * 7) = 0.0069`，以 55% 权重碾压了 `HER/H1-H2/UHR/Tilt` 四个谐波特征；
  3. `noiseRatioDb`（5–8 kHz 功率比）只对合成 `room()` 的平坦白噪声生效；真实家用麦和人声存在自然高频滚降（实测 `-46.9 dB`），导致 `noiseImpact = 0`，降权与中心下移完全不触发；
  4. 新增 `weakEvidence = limited && weight < 0.3 && |chestRatio - 0.5| < 0.14` 覆盖了整整 28% 的中间区间，在《愿与愁》上单独额外贡献 431 帧 `待确认`。
- **修复建议**：
  1. 回调限带 `cppWeight` 上限至 `0.28–0.35`、斜率放缓至 `* 3.5–4.5`，修正 8 kHz 限带倒谱有效带宽缩放，避免单一倒谱一票否决谐波组特征；
  2. 不再仅靠 5–8 kHz 白噪声检测房间影响——当高频滚降（`noiseRatioDb < -35 dB`）且 `hnrDb` 落入轻混响区间（`8–16 dB`）时同步平滑降权 `cppWeight`；
  3. 取消用 `weakEvidence` 覆盖主徽章为 `待确认`（改为下调 `confidence` 数值）；
  4. 在 `scripts/benchmark-register.ts` 新增**无平坦白噪的真实房间反射 + 高频滚降（~5 kHz LPF）**回归场景及低音流行真声防坍缩单测。

### 【P0-2 — React 生命周期时序 Bug】`ArchiveView` 打开/切换录音时 `fitSignal` 读取陈旧 `framesRef.current`
- **源码定位**：`src/components/ArchiveView.tsx:100-143`、`src/components/PitchRollCanvas.tsx:73-77, 97-113`。
- **根因**：React 先执行子组件 `useEffect` 再执行父组件 `useEffect`。打开或切换录音时，`PitchRollCanvas` 的 `useEffect([fitSignal, framesRef])` 先于 `ArchiveView` 的 `framesRef.current = previewFrames` 运行，读到的是空数组 `[]` 或上一首录音的旧帧，导致纵轴自动贴合本曲音域失效。
- **修复建议**：在 `ArchiveView.tsx` 中紧接 `previewFrames` 的 `useMemo` 之后同步赋值 `framesRef.current = previewFrames`（或为离线模式透传只读帧 prop / `framesVersion`）。

### 【P1-1 — Android 导出不完整与 SAF 兼容隐患】
- **源码定位**：`src/storage/recordingStore.ts:187-266`、`scripts/WavWriterPlugin.java:21-91`、`src/components/ArchiveView.tsx:582, 1032`。
- **问题**：
  1. Android 端 `exportRecordingCsv()`（第 238 行）仍走 WebView 无效的 `blob:` 下载，APK 内点击「导出 CSV」静默无反应；
  2. `WavWriterPlugin.java:50` 写死 `openOutputStream(uri, "wt")`，部分 OEM/云盘 SAF Provider 仅支持 `"w"` 会抛异常；
  3. `ArchiveView` 导出按钮缺防连点禁用态，双击会触发插件报错 `请先完成当前导出`；`WavWriterPlugin.handleOnDestroy()` 未重置 `choosing = false`。
- **修复建议**：给 `WavWriterPlugin.choose` 增加可选 `mimeType` 参数（默认 `"audio/wav"`，CSV 传 `"text/csv"`）统一支持 WAV & CSV 双格式原生导出；`openOutputStream` 增加 `"wt"` → `"w"` 降级；补齐 `choosing = false` 清理与前端 `exporting` 状态。

### 【P1-2 — 主界面徽章逻辑吞没与死代码】
- **源码定位**：`src/audio/dsp/registerClassifier.ts:450`、`src/components/MonitorView.tsx:127-130`、`src/components/ArchiveView.tsx:683`、`src/components/CalibrationView.tsx:522`。
- **问题**：v1.5.0 将 `breathy` 并入 `uncertain`，而三处 UI 均优先判断 `register.uncertain ? '待确认' : ...`，导致「气声」永远显示为「待确认」，`MonitorView.tsx:129` 的 `breathy`/`strong_mix`/`light_mix` 映射变为不可达死代码。
- **修复建议**：区分“硬不可信（削波/背景掩盖/低置信度 → 待确认）”与“可辨识的气声倾向（主标签显示 `气声倾向`，副标保留 `声区待确认`）”，并清理不可达分支。

### 【P1-3 — 离线 Worker 初始化竞态误杀 YIN 降级】
- **源码定位**：`src/audio/audioEngine.ts:60, 390-393`、`src/audio/workers/pitchWorker.ts:336, 437`。
- **问题**：`engineName` 初始值硬编码为 `'swiftf0'`；若不支持 WASM 的环境在实时 Worker 回报 `ready: yin` 前发起离线导入，第 390 行 `if (data.error && this.engineName === 'swiftf0')` 会误杀离线 YIN 降级直接报错。同时建议在 `pitchWorker.ts` 内部补一把轻锁做纵深防御。
- **修复建议**：记录 `realtimeReadyEngine: PitchEngineName | null = null`，仅当实时引擎已确认处于 `'swiftf0'` 时才把离线降级视为异常。

### 【P1-4 — 多音高校准 UI 错位、缺单点删除与偏吵房间 Step 1 自锁】
- **源码定位**：`src/components/CalibrationView.tsx:161, 314-327, 582-625`、`src/audio/dsp/registerClassifier.ts:403-419`。
- **问题**：
  1. 右侧「个人声学参考」只显示最后一次校准的音高，点击左侧其他已校准音高 chip 时右侧不切换，易让用户误以为旧参考丢失；
  2. 缺少单独删除某个已校准音高的按钮（只能点「恢复预设」全部清空）；
  3. 第 1 步底噪检测（第 161 行）只要任意 1 帧 `voiced` 即中止，风扇/空调 100/120 Hz 嗡声在未抬高门限前易触发自锁；
  4. 单点校准用户唱超过参考音 `±12` 半音时权重直接归零，落回未校准默认模型。
- **修复建议**：右侧参考卡片随当前选中 `target` 展示对应参考组并支持单音删除；Step 1 改为仅在连续 ≥ 8 帧明显人声（`voiced && loudnessDb > -38 && frequencyHz >= 110`）时中断；远音区保留与音高弱相关的低权重保底或提示补校第二参考音。

### 【P1-5 — IndexedDB 仍为 v1 全量载入架构与重解析 WAV 冗余拷贝】
- **源码定位**：`src/storage/recordingStore.ts:167-172`、`src/components/ArchiveView.tsx:273-309`。
- **问题**：`listRecordings()` 每次全量反序列化全部录音的 `audioBlob`（5.76 MB/分钟）与完整 `frames[]` 并全部重跑 `summarizeFrames()`；每次「重解析并另存」完整克隆整份 WAV Blob，高频使用「用当前校准重解析」会迅速耗尽移动端配额。
- **修复建议**：升级 IndexedDB Schema v2，拆分为 `recordings_meta`、`recordings_frames`、`recordings_audio` 三表（列表仅读 meta，复盘惰性加载，重解析按 `audioId` 引用计数共享 WAV，附 v1→v2 无损自动迁移与空间用量显示）。

### 【P2 — 前端微性能、移动端触控与构建卫生尾项】
1. **`PitchRollCanvas` 与 `ArchiveView` 微性能**：`PitchRollCanvas.tsx:557` 仍把 `profile` 放在主 `useEffect` 依赖数组，拖动复盘滑块每步重建 `ResizeObserver`（应将 `profile/keyRoot/useSolfege/showHarmonics` 全部移入 `renderPropsRef`）；`ArchiveView.tsx:216-232, 825` 播放期 60fps 触发整页 1063 行重渲染且 `maxTotal` 在 `.map()` 内重复计算（应把报告区抽为 `React.memo` 并将 `maxTotal` 移出循环）。
2. **`MonitorView.tsx` 移动端触控高度**：第 148–153 行「重置音域」「专业模式」缺纵向 padding（补 `py-2 min-h-[40px]`），第 235 行门限 `<select>` 补 `py-1`。
3. **顶栏保护与练习体验**：`App.tsx:476`「开始检测」补 `disabled={starting || saving}`；`App.tsx:571-574` 切 Tab 卸载 `PracticeControls` 会丢练习选曲/调号/复盘结果；可增配实时延迟档位（3 帧 / 48 ms vs 6 帧 / 96 ms）与倒计时可选轻拍提示音。
4. **工程卫生**：
   - 对齐 `package.json` 中 `@capacitor/android`（`7.6.11`）与 `@capacitor/core`/`@capacitor/cli`（`^7.4.3`）；
   - 去重 `vite.config.ts:11, 38` 中 `includeAssets` 与 `workbox.globPatterns` 重叠导致的 `dist/sw.js` 重复预缓存条目；
   - `.gitignore` 追加 `releases/`（防止约 18 MB APK 二进制包误入库）；
   - 补齐 `public/favicon.ico` 消除 Playwright 日志中的 `/favicon.ico 404`。

---

## 六、中长期核心算法与硬件升级方向（提升准确率的实质路径）

### 6.1 音高识别（F0）升级方向
当前 `SwiftF0`（135 KB，MIT，公开基准 F1=0.781 第一梯队，CPU ~180× 实时）已是清唱端侧最优主引擎，**无需推翻替换**，提准应聚焦于：
1. **Viterbi / HMM 音高轨迹解码（高 ROI，纯 TS）**：替代当前的 3 帧中值滤波，对 ±12 半音八度突跳施加状态转移惩罚并结合置信度/能量连续性，离线可做全局 Viterbi、实时做 3–5 帧小窗波束解码，能显著消除起音/低音/气声的假八度尖峰。
2. **极速低延迟档位 / `PESTO` 备选**：除开放 `LOOKAHEAD_REALTIME` 3 帧（48 ms）档位外，可评估 `SonyCSLParis/pesto`（MIT，~130k 参数，< 10 ms 延迟）作为快音阶跟唱的极速可选引擎。
3. **带伴奏场景扩展（远期）**：`SwiftF0` 面向清唱；未来若支持带伴奏 KTV 录音导入，可在离线模式引入 `RMVPE`（U-Net，抗伴奏极强）或端侧人声分离。

### 6.2 真假声 / 混声 / 气声识别的三阶跃升路线

> **本质瓶颈**：人声频谱 = 声带声门振动源（决定真/假/混/气）× 声道共振峰（决定唱“啊/衣/呜”）。手工静态阈值天然面临“闭元音 `/i/, /u/` 串扰”与“跨麦克风/跨房间漂移”两大物理限制。

1. **路线 A（纯 DSP 物理升级，v1.6 即可落地，0 包体增长）**：
   - **LPC 共振峰补偿（`H1*-H2*`）或迭代自适应声门逆滤波（IAIF）**：在 `vocalAcoustics.ts` 中实现 10–14 阶 Levinson-Durbin LPC（纯 TS 几十行，< 0.1 ms/帧）估计当前声道共振峰 `F1, F2` 及其带宽，从谐波中扣除声道滤波增益，还原真实声门源指标 `H1*-H2*` 与 `NAQ` 代理量，从物理根源解决唱“衣/呜”把真声误判成假声的问题。
   - **HMM / Viterbi 声区时序解码**：用状态转移矩阵替代一阶指数平滑，杜绝长音内 32 ms 级别的声区闪烁抽搐。
2. **路线 B（端侧轻量神经网络声区模型 + 个人小样本适配 —— 最推荐的质变方案）**：
   - **直接复用现有 `onnxruntime-web` WASM 引擎，零新增运行时体积**！
   - **开源数据基础**：联合 **GTSinger**（NeurIPS 开源，`AaronZ345/GTSinger`，>80 小时、含大量中文流行歌声，音素级标注真声/混声/假声/气声/颤音）+ **VocalSet**（20 位歌手 17 唱法）+ **CCMUSIC `chest_falsetto`**。
   - **模型设计**：输入 ±150–250 ms 的 F0 对齐谐波谱 + Log-Mel 局部频谱块；轻量 2D Depthwise-Separable CNN + 轻量 TCN/GRU（**50k–200k 参数，INT8 量化 ONNX 仅 150–400 KB**，单次推理 < 2 ms）。
   - **关键防过拟合设计**：
     - 严格**按歌手划分训练/验证/测试集**（Singer-Disjoint Split）；
     - 训练期重度数据增强：**真实房间脉冲响应（RIR）混响卷积 + 消费级麦克风随机 EQ 高低频滚降 + 音量/轻噪扰动**；
     - 可利用本机 **RTX 5070 Ti（PyTorch `cu130`）**先基于冻结 `WavLM` / `Whisper` 编码器（参考 `verstar/STARS`、`suvimh/vocalset_vtc_benchmarking`）训练高准教师模型，再通过**知识蒸馏**压缩进 300 KB 端侧 ONNX 模型；
     - **Embedding 级个人校准**：模型倒数第二层输出 16–32 维声区表征向量，结合用户在校准页录制的同音参考样本做小样本原型（Prototype）适配，兼顾“开箱即准 + 校准更准”。
3. **路线 C（安卓真机硬件通路破壁）**：
   - 目前安卓端仅在 Android 15 x86_64 模拟器跑过，尚未在国产 OEM 实体机验证。部分手机 WebView 的 `getUserMedia({ autoGainControl: false })` 会被系统底层强制走 `VOICE_COMMUNICATION` 通路压扁高频泛音。
   - 建议先在至少 2 台实体机对比“原生录音机 WAV 导入”与“App 实时采集”的频谱；若确有失真，新增极简 Capacitor 原生 Java 插件调用 **`AudioRecord(MediaRecorder.AudioSource.UNPROCESSED)`**（不支持时回退 `VOICE_RECOGNITION`），并补齐 **Screen Wake Lock 防息屏**、**来电音频焦点恢复**、**蓝牙免提 SCO 8/16 kHz 带宽受限弹窗提醒** 与 **Release Keystore 正式签名**。

---

## 七、分阶段执行路线图与回归验收标准

| 阶段 | 目标版本 | 核心交付项 | 量化验收标准 |
| :--- | :--- | :--- | :--- |
| **Phase 1（立即执行）** | **v1.5.1 热修版** | 修 **P0-1**（调平限带 CPP 权重/房间无白噪降权/去 `weakEvidence` 吞标签）、**P0-2**（`ArchiveView` `fitSignal` 时序）、**P1-1**（原生 CSV+WAV 导出、`"wt"`→`"w"` 降级、防连点）、**P1-2**（恢复「气声倾向」主标签）、**P1-3**（修离线 YIN 降级误杀）、**P2-2 & P2-4**（按钮 padding、Capacitor 对齐、`sw.js` 去重、`.gitignore`、`favicon.ico`） | 1. CCMUSIC 257 音保持 ≥ 75% 且跨采样率稳定；<br>2. 真实男声《愿与愁》`< Bb3` 假声误判大幅下降，全曲 `待确认` 从 53.4% 降至 ≤ 25%–30%；<br>3. Android 端 WAV & CSV 均可导出；<br>4. 全部既有 47 条 + 新增单测 100% 通过，`check-wasm.mjs` 通过。 |
| **Phase 2（算法与架构升级）** | **v1.6.0 稳健升级版** | **路线 A DSP**（LPC `H1*-H2*` 共振峰补偿 + Viterbi 防八度跳变与声区平滑）+ **P1-5**（IndexedDB v2 元数据/帧/共享音频分表 + 迁移单测）+ **P1-4**（多音高右侧切换、单音删除、Step 1 工频防自锁）+ **P2-1 & P2-3**（Canvas 全 ref 化、`ArchiveView` `React.memo`、切 Tab 保练习态、延迟档位） | 闭元音 `/i/, /u/` 真声误判显著降低；重复「重解析」磁盘零倍增；20 首长录音启动 < 50 ms；复盘拖滑块 0 次 `ResizeObserver` 重建。 |
| **Phase 3（AI 质变与真机版）** | **v2.0.0 真机与 AI 声区版** | **路线 B**（本机 RTX 5070 Ti 基于 GTSinger+VocalSet+CCMUSIC + RIR/EQ 增强训练 ~300 KB 端侧声区 ONNX + Embedding 个人适配）+ **路线 C**（实体机音频对比、必要时 `AudioRecord(UNPROCESSED)` 插件、WakeLock、蓝牙 SCO 提醒、Release 签名） | 歌手独立验证集上真/混/假/气跨房间准确率显著超越手工特征，手机实时帧耗时 < 4 ms；实体安卓真机连续练唱 3 分钟稳定不失真。 |

---

## 八、新会话前 5 分钟快速启动清单（供 Codex 直接执行）

1. **确认环境与基线**（PowerShell 7，工作目录 `D:\code\project\vocal-scope`）：
   ```powershell
   $env:PATH = "D:\code\node24;$env:PATH"
   npm.cmd test
   npm.cmd run build
   ```
2. **优先精读与 Phase 1 直接相关的 6 个文件**：
   - `src/audio/dsp/vocalAcoustics.ts`、`src/audio/dsp/registerClassifier.ts`（P0-1 / P1-2）
   - `src/components/ArchiveView.tsx`、`src/components/PitchRollCanvas.tsx`（P0-2 / P2-1）
   - `src/storage/recordingStore.ts`、`scripts/WavWriterPlugin.java`（P1-1）
3. **补齐关键回归测试后再动手改算法**：
   - 先新增“流行低中音真声防假声坍缩”单测与“无白噪房间反射 + 高频滚降”基准场景，确保修改 P0-1 时不再出现“CCMUSIC 涨分、真实流行清唱崩盘”的跷跷板效应。
4. **发版前门禁**：任何涉及 Web/Android 改动，均需依次通过 `npm.cmd test` → `npm.cmd run build`（含 `tsc --noEmit` 与 `check-wasm.mjs`）→ `./scripts/build-android.ps1`（如触及安卓端）。
