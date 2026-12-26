# 声域视界 v1.5.1 接续开发文档

更新于 2026-12-26。项目目录为 `D:\code\project\vocal-scope`，包名为 `com.vocalscope.app`。本次完成基线建档、声学回归评测及 v1.5.1 热修。Web、PWA 与 Android 继续共用本地分析代码，未增加后端或更换模型。

## 1. 先看这几处

1. 先读同目录的 `VocalScope-v1.5.1-测试报告.md`，了解样本、验收口径、局限和安装方式。用户操作详见 `README.md`。
2. `CODEX_PROJECT_HANDOFF.md` 的历史部分保留 v1.5.0 架构、数据流、模块职责和当时的问题。下表覆盖旧问题的最新状态。`CODEX_HANDOFF_v1.4.md` 和 `CODEX_HANDOFF_v1.5.md` 保留作历史查阅。
3. 本机原来没有 Git。已把修改前源码记为 `v1.5.0`（`0e6a524`），保留在 `main`。本版工作分支为 `release/v1.5.1`，交付标签为 `v1.5.1`。未向远端推送。继续开发请从本版标签或分支起步，避免以旧版 main 为起点。源码 ZIP 不含 Git 历史。
4. 编译产物保存在 `dist` 和 `android`，本地归档放在 `releases`。测试音频、私有实录、密钥、证书、依赖目录和构建目录不放进源码包。调试签名只保存在本机原位置，后续覆盖安装请保留它。

## 2. 本次改动与保留行为

| 旧问题 | 本版处理 | 验证重点 |
|---|---|---|
| P0-1 中低音假声偏多 | `src/audio/dsp/registerClassifier.ts` 在 8 kHz 限带特征中结合高频滚降、谐噪比和可用谐波数，逐渐提高低阶谐波权重，调整过渡判定的滞回范围。女声补偿强度上限为男声的四分之一。弱证据降低置信度，削波、掩蔽、低有声置信度等仍保留待确认。 | 保持已有 CPP 量程和个人端点兼容性。不按文件名、曲目或固定音高直接指定真声。继续监测轻假声、女声与中高音。 |
| P0-2 复盘纵轴 | 保留现有实现。父组件切换录音后更新帧引用并递增 fitSignal，后续渲染触发贴合。交替切换高低音的实测未复现旧报告所述失效。 | `scripts/smoke-web.cjs` 同时检查标题、实际画布音名和范围。若某设备复现，先留存输入、视口及事件顺序。 |
| P1-1 Android 导出 | `src/storage/recordingStore.ts` 统一 WAV 和 CSV 写入，使用 192 KiB 分块。App、存档列表、复盘与抢救横幅共用导出状态。`scripts/WavWriterPlugin.java` 仅在打开文件遇到兼容异常时从 wt 退回 w，取消或异常会释放状态。同名 WAV 使用系统扩展名映射。 | 浏览器继续下载。Android 用系统文件选择器。不要重试已经写过的块。若写盘失败，目标可能有不完整文件，保留原始录音后重新导出。 |
| P1-2 气声提示 | 实时、校准、复盘与画布共用 `registerLabel`。能辨识气声时保留音色信息，声区仍待确认。 | 统计使用 `register.uncertain`，不要靠界面文字反推数量。 |
| P1-3 离线引擎 | `src/audio/audioEngine.ts` 把实时未就绪和已确认 SwiftF0 分开。未就绪时允许离线工作线程回退至 YIN 并提示。已确认 SwiftF0 时，离线模型失败仍显式报错。 | 原声先落盘、离线任务串行、每个任务独立 Worker、结束释放的约定不变。 |
| P2 触控与打包 | 实时页重置、模式切换与门限控件最小高度 44 像素。保存期间禁止新开麦，仍允许停止。Capacitor 三个声明统一为 7.6.11，沿用锁文件已有版本。补 favicon 并去重离线预缓存。 | `scripts/check-wasm.mjs` 检查实际 WASM 和离线清单。修改插件请编辑 scripts 下的模板，构建时写入 Android 工程。 |

数据库仍为 v1。旧曲线不会随升级自动改写，重解析另存仍会多占空间。保持原有声部、门限和弱声设置才能比较算法变化。CSV 维持原 17 列，列中的 confidence 是音高有声置信度，高置信声区统计另取 `register.confidence`。

## 3. 本机复现

PowerShell 7、Node 24、JDK 21、SDK 35、Gradle 8.11.1。当前依赖已安装。如从源码 ZIP 恢复，请先按本机环境约定检查 `D:\code\ENVIRONMENT.md` 和 npm 缓存，再在单独解压的项目内执行 `npm.cmd ci`。调试时复用现有 node_modules。

```powershell
Set-Location D:\code\project\vocal-scope
$env:Path = "D:\code\node24;$env:Path"
git status -sb
git diff --stat v1.5.0 v1.5.1
npm.cmd test
npm.cmd run build
```

Android 使用 `./scripts/build-android.ps1`。脚本会重复执行测试和 Web 构建，必要时创建平台，打补丁、同步资源、构建及校验签名。结果位于 `android/app/build/outputs/apk/debug/app-debug.apk`。请勿用新签名覆盖旧安装。CI 工作流保留，本次仅在本机运行。

本次 Web 回归使用本机已有 Playwright 和 Edge，无须为项目增加运行依赖。先在项目根目录开一个终端启动服务，再在另一个终端运行测试。确认使用的是测试端口，结束后关闭临时服务。

```powershell
D:\code\Python313\python.exe -B -m http.server 5189 --bind 127.0.0.1 --directory dist
```

```powershell
$env:PLAYWRIGHT_MODULE = 'D:\code\tools\playwright-mcp\node_modules\playwright'
$env:PLAYWRIGHT_CHANNEL = 'msedge'
D:\code\node24\node.exe scripts/smoke-web.cjs 5189
```

## 4. 重新运行对照评测

交付的评测压缩包中有 `baseline.json` 和 `final.json`。它们只含合成音结果、分组计数及进程开销，可直接复核。请将下例的 `$reports` 设为解压目录。

```powershell
node.exe scripts/compare-benchmarks.mjs "$reports\baseline.json" "$reports\final.json"
```

用本机已获许可的样本重跑时，根目录应包含 test 和 validation 两个目录。脚本接受 44 字节标准头的单声道 PCM16 WAV，文件名以 `_m_chest.wav`、`_f_falsetto.wav` 等结尾。每次指定不存在的输出文件。两版比较必须使用同一组输入和本版评测脚本。旧版汇总来自修改分类器之前运行的同一套评测。

```powershell
$data = 'D:\code\downloads\vocal-android'
.\node_modules\.bin\vite-node.cmd scripts/benchmark-register.ts $data "$reports\new.json" suite
.\node_modules\.bin\vite-node.cmd scripts/benchmark-register.ts "$data\validation" "$reports\reverb.json" 48000 reverb
```

要复现个人样本项目，在 suite 后附同一份约 61 秒授权参考 WAV 的路径，或通过参数 `-` 从标准输入读入二进制。缺少参考文件时只做公共样本检查，比较时两份报告都应省略实录。脚本会检查采样率、时长及门限，仍需操作者确认是同一段录音。30% 与 50% 的两项门限只适用于约定参考清唱。单目录模式会输出逐文件信息，应留在本地。

## 5. 下一步

1. 先在真实手机上检查录制、导出取消、同名另存、云盘提供器、锁屏与蓝牙，再记录长文件耗时和内存。当前调试包已在 Android 15 模拟器上完成覆盖安装和三分钟合成文件往返。
2. 补充来自不同设备、歌手和元音的人工标注片段，优先审听 B♭3 及以上待确认增加的部分和两组各少命中的单音。把独立留出集与开发集分开。
3. 后续版本再处理 IndexedDB 元数据和音频分离、旧库迁移与回滚、多音高校准单点管理及底噪步骤。先做旧档测试，再改数据结构。
