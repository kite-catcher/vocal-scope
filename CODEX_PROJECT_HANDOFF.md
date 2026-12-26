# VocalScope 开发交接（历史技术摘录）

此版本仅保留技术说明。安装入口和使用方法见 [README](README.md)。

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

---
