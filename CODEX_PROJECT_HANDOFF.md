# 声鸢 VocalKite 开发交接

2026-12-29 · R3 离线研究已冻结 · v1.6.0-alpha.8 开发中（基线 alpha.7 `9f4a74e`）

## 1. 进度与下一步

**继续开发请使用 `feature/v1.6-product`。** 当前已在 [alpha.7 基线 9f4a74e](https://github.com/kite-catcher/vocal-scope/commit/9f4a74e92d1d17cf9833d23922dc99d1552724c4) 之上完成 `alpha.8` 阶段开发与清理（尚未升级版本号或发版）：跨页校准并发修复（`5aca36d`）、P0 WebKit 备份恢复修复（`6c37d1b`）、P1 iPhone PWA 补齐（`16be43a`）、手机端音高画布高度及可视音域优化（`c8b6434`）与仓库卫生清理（`46cf37e`）。完整跨机接续指引、踩坑备忘与真机反馈表详见 [alpha.8 阶段交接文档](docs/alpha8-handoff.md)、[iPhone PWA 开发与验收计划](docs/superpowers/plans/2026-12-29-alpha8-apple-pwa.md) 和 [alpha.7 测试报告](VocalKite-v1.6.0-alpha.7-测试报告.md)。旧的默认分支属于另一条历史。

- **跨页校准（`5aca36d`）**：`profileStore.ts` 在 `vocalscope-profile-lock` 的 `writer` 表记录 SHA-256 摘要校验，`App.tsx` 按声部与控件保留失败草稿，修复双页并发覆盖、连续拖动重绘误判冲突及事务失败重试。原键名与备份格式不变。
- **WebKit 备份恢复 P0（`6c37d1b`）**：`recordingBackup.ts` 按 4 MiB 块用独立字节重建每条 `frames`/`audio` Blob 并在消费后逐块释放 `detached` 缓冲，解决 WebKit 重开读回整份备份载荷问题，拒绝 0 字节空原声块并补齐多原声、共享原声、跨 4 MiB、截断、同 ID 不同音频与写入中止单测。
- **iPhone PWA P1（`16be43a`）**：`recordingStore.ts` 区分导出结果 `saved`/`requested`/`canceled`，Web 端提示「已请求下载……请到「文件」确认保存」并明示浏览器与主屏幕入口数据独立；`audioEngine.ts` 细分不安全页面/接口不可用/拒权/设备占用提示；`captureStatus.ts` 与 `App.tsx` 补齐 `suspended`/`interrupted` 与切后台/锁屏停录保存保护（返回不悄悄续录）；补齐横屏左右安全区、大字体、浅色提示高对比度及离线未缓存/更新阻塞提示。
- **手机端音高曲线可视范围优化（`c8b6434`）**：`pianoKeys.ts` 调整小屏默认半音密度（14.5 → 11.2 px）默认一眼覆盖约 2.3–3+ 个八度；`PitchRollCanvas.tsx` 新增工具栏一键「大画布 / 还原」展开切换（`data-expanded`）、放宽小屏「音高-」上限至至少 36 半音并支持双指纵向捏合缩放音高；`glass.css` / `index.css` / `MonitorView.tsx` / `ArchiveView.tsx` 收回手机首屏非画布留白并移除专业模式折叠态 `calc(100dvh - 651px)` 挤压（实测 `390×844` 简洁 344 px、大画布 619 px、专业 473 px；`412×915` 简洁 415 px、大画布 690 px、专业 512 px，零底栏遮挡）。

下一步待真机验证：1）部署仅含 `dist/` 的独立 HTTPS 测试源，在真实 iPhone 完成 Safari 与主屏幕双入口实测（录音、锁屏/通话/断耳机中断、文件落盘、跨入口恢复重开、安全区与 VoiceOver）；2）在 Android 真机核对同签名覆盖升级与有线/USB/蓝牙耳机路由及延迟；3）真机反馈闭环后再评估重解析继承混合试听入口、升级版本号并正式收口 `alpha.8`。未实施三轨联调、外放消除、分句重唱或进步排名。不启动 R4，不追查 R3 的 20 次改判，不增加手写声区阈值。个人核听和同音真假声录制均不作为开发前置条件。

- `BackingPlayer` 用独立的 HTMLAudioElement 播放本机对象 URL。`BackingSession` 管理三拍倒数、采样确认、取消与保存，并用录音 ID 在内存关联起录锚点。更换或移除伴奏即清除关联。不要把伴奏传入实时分析、markGuide 或音频存储。
- `App.tsx` 统一处理切页、中断和录音入口。新启麦克风可以取消，取消后释放迟到的音轨。复盘混合由 `MixControls` 和 `followTake` 以人声为主时钟，正偏移延后伴奏。切换设备或启动录制先停两条试听轨，再恢复独听音量。复盘独听、混合与参考试听都需测试。
- `scripts/generate-icons.mjs` 生成 A1 网页与 Android 图标。字标只放在 `docs/assets/`。保留 `com.vocalscope.app`、原签名、访问来源、数据库、写锁、设置键及旧备份文件头。内部 npm 包名和环境变量不跟随显示名变化。
- `App.tsx` 直到首次原声提交完成才解除离开保护。`saveRecording` 返回已提交的元数据。补写曲线和保存微调用 `updateAnalysis`，在事务内核对原声 ID，保留最新备注。两项分析同时编辑仍按提交顺序生效。
- `melodyComparison.ts` 用完整有效参考帧审核时间映射。只有真实有声段间隔支持局部校正时才使用它。内部保留所有实际观测到的整数调差候选，产品仅提供 ±12 半音。原声 ID 相同的曲线只作分析对照，不作为进步证据。
- `loopRange.ts` 统一实唱和参考的有效播放区间。动画帧与媒体结束事件共用边界检查。后续修改须回归两轨各三轮、半速、末尾、平移、跳转和关闭循环。

- 产品分支 `feature/v1.6-product` 从本地整理后的 `d3895a6` 建立。稳定版为 v1.5.3，预览版基线为 `bbee518`，第二阶段工具 `b9e0e2e`，R1 `0bc5557`，R2 `3f0ff92`。R3 未发布 alpha.2、合并主干或更新应用默认规则。
- [R3 男声单音复核](docs/register-review.md) 把七场地的假→胸从 372 降至 280 次，胸→假从 990 降至 850 次，总命中 75.55% → 77.85%。代价是 20 次原本正确的判定变错，其中 19 次是胸声改为假声。不能用文件级结果替代帧级验证。
- [R2 手机与房间](docs/field-study.md) 的自然电平手机样本补回 507 帧，506 帧与同步参考相差不超过 50 音分。收益集中于同一歌手的 9 个通道录音。分段方案的主要额外收益来自人为制造的强弱交替。真机效果尚待验证。[R1 实验](docs/acoustic-study.md) 保留原始对比。
- 项目不含语料。R3 没用个人录音、训练权重或正式盲测集。早期工具和数据协议见 [alpha.1 评测](docs/alpha-evaluation.md)、[核听与数据接入](docs/phase2.md) 和 [核听指南](docs/listening-guide.md)。

## 2. 新会话开始时

先核对当前工作树、未提交修改和可用依赖。项目复用 Node 24、PowerShell 7、Python 3.13、NumPy 2.5.3，无新增运行时依赖。Windows 上使用项目已有环境。新机器缺少前端依赖时用 `npm.cmd ci`，避免更新锁文件。所有外部材料都要先确认来源和许可。

产品开发直接看第 4、5 节，按改动范围选择单测、构建与关键冒烟，无需外部语料。以下材料和第 3 节的命令仅供查阅历史实验。预计推断超过 2,000 条或运行超过 10 分钟时，须事先说明目标、耗时与收益并获得用户批准。

历史实验在仓库根目录启动，以下 PowerShell 块共享变量。`VOCALSCOPE_DATA` 为仓库外数据目录，`VOCALSCOPE_CCMUSIC` 为授权单音根目录，`VOCALSCOPE_PYTHON` 为可导入 NumPy 的解释器。

```powershell
git status -sb
git diff --stat
git diff --cached --stat
git log -6 --oneline
node.exe --version
$env:PYTHONUTF8 = '1'
$env:OPENBLAS_NUM_THREADS = '1'
$py = $env:VOCALSCOPE_PYTHON
$data = $env:VOCALSCOPE_DATA
$old = $env:VOCALSCOPE_CCMUSIC
if (!$py -or !$data -or !$old) { throw '请在当前终端设置三个外部路径' }
& $py -B -c "import numpy; print(numpy.__version__)"
if ($LASTEXITCODE) { throw 'Python 环境异常' }
$ref = Join-Path $data 'alpha2/field-final'
$root = Join-Path $data 'register-r3'
$summary = Join-Path $root 'final/summary.csv'
if (Test-Path -LiteralPath $summary) {
    Get-FileHash -LiteralPath $summary
    Import-Csv -LiteralPath $summary |
        Where-Object { $_.group -eq 'all' -and $_.arm -in @('base','both') } |
        Format-Table suite,arm,total,f2c,c2f,hits,fixed,broken
}
```

| 外部材料 | 预期内容 |
| --- | --- |
| `$old` | train、validation、test 三目录。文件按编号、预设和声区命名。按 validation、test、train 顺序，以采样率和解码后的 PCM 哈希去重。男声共 92、91、275 条。 |
| `$data/acoustics` | R1 的 verified-files.csv 和其中列出的文件。包含教室十点。 |
| `$data/acoustic-r2` | R2 的 verified.csv 及已核实的 QMUL、AIR、ESC50、Hannover、VocalSet。共 486 个 WAV。原始音频、索引和清单留在外部目录。 |
| `$ref` | R2 的 register.jsonl 和 additional.jsonl。重跑时逐条核对 16,030 个基线结果。无这两份时可先按下节重建。 |
| `$root/air-more` | AIR 子目录下放 OpenSLR 28 的六个原始文件，名称为 `air_type1_air_phone_{corridor,lecture,lecture1}_{hfrp,hhp}.wav` 的六种组合。每份为双声道 PCM16、16 kHz、48,000 个采样帧。核验归档 CRC 后在 air-more 下准备 UTF-8 verified.csv，列为 relative、sha256。相对路径以 AIR/ 开头，使用原始文件的 SHA-256。 |
| `$root/final`、`$root/replica` | R3 正式复跑的两份结果。confirm、repeat 为初版诊断，不含 reserve，不可混用。 |
| `$data/phone-inbox` | 采集后待核听的原始 WAV。按歌手分目录，不做降噪、归一化或网络转码。 |

## 3. R3 复现记录（已冻结）

参考数据已经存在时直接运行第二段。下列命令不读取个人原声。每轮用新批次，拒绝覆盖已有文件。协议、逐条特征与报告均写入数据根目录。

```powershell
# 仅当参考数据缺失时，生成新的 R2 对照并把 $ref 指向它
$referenceBatch = 'reference-' + (Get-Date -Format 'yyyyMMdd-HHmmssfff')
& $py -B scripts/evaluation/field_study.py "$data" "$old" $referenceBatch register additional
if ($LASTEXITCODE) { throw 'R2 对照未完成' }
$ref = Join-Path $data "alpha2/$referenceBatch"
```

```powershell
$batch = 'review-' + (Get-Date -Format 'yyyyMMdd-HHmmssfff')
$target = Join-Path $root $batch
foreach ($suite in 'grid','extra','channel','stress','reserve') {
    & $py -B scripts/evaluation/register_study.py "$data" "$old" $batch $suite
    if ($LASTEXITCODE) { throw "实验失败 $suite" }
}
& $py -B scripts/evaluation/register_summary.py "$target" "$ref"
if ($LASTEXITCODE) { throw '汇总失败' }
Get-FileHash "$target/summary.csv"
```

两次各 26,106 条，分别为 grid 10,534、extra 5,496、channel 3,664、stress 916、reserve 5,496。两轮五份协议、五份 JSONL、265 行 summary.csv 均逐字节一致。汇总 SHA-256 为 `6fb1da986e64b0f5f073fc851057c1fa927cf8e2527d14818c4f61d18783e7f7`。脚本、环境或材料更新后先解释差异。不要为追平哈希改动实验。

- `register_study.py` 通过 `field_study.py` 准备 PCM。真值、文件名、场地和分组保留在 Python 侧。`fieldStudy.ts` 的 note 分支使用原 Worker 和 −60 dB 门限。`noteReview.ts` 只返回独立单音的判定与依据，不写回 PitchFrame。
- `register_summary.py` 检查重复、缺项、来源跨分组、协议一致性及旧基线漂移。每个 suite 只使用自己的分母。grid 的 all 不含干声。outsidePilot 排除 validation，仍是探索材料。matchedPitch 限同一分组、采样率且相差不超过 25 音分。
- base 为应用，toChest 和 toFalsetto 各保留一个改判方向，both 为 R3 双向方案，protectChest 为追加的全票胸声保护对照。fixed 和 broken 分别计纠正、新引入的误判。affectedC 和 affectedF 是至少错一次的胸声、假声原声数量。变化区间按原声聚类，不能替代按歌手隔离。
- R2 其他套件可另用新批次执行 `field_study.py` 的 phone、noise、vowel。R2 原汇总器还要求 personal 输入，R3 不依赖该项。不要用空文件填充缺失数据。

## 4. 后续开发顺序

每阶段先与用户确认范围，验收后再进入下一阶段。沿用现有四页面和浅色样式。

1. **智能弱音补检（已接入）**。复盘「增强弱声」在旧门限基础上调用 `src/audio/weakRecovery.ts`。仅 SwiftF0 离线补检，保留已有音高和原始电平。可选 `analysis.recoveredFrames` 为相对原增强增加的帧数。用 `scripts/smoke-review.cjs` 验证复盘和原声完整性。
2. **参考旋律对照（已接入）**。用 `ReferencePanel` 选择清唱或其他存档，`melodyWorker.ts` 在本机调用 `melodyComparison.ts`。先对稳定有声帧估计起点、整体速度和 ±12 半音调差，再用受限的动态时间规整处理局部速度变化。保留绝对八度。只有一处长音吻合、旋律或调差不稳定时不自动移调和评分。`referenceMelody.ts` 的双向时间映射供导轨、试听定位、光标和评分共用。`ArchiveView` 保持原声互斥试听，`PitchRollCanvas` 只画可见区。设置和结果不写回存档。
   - 原调与当前调分别按 ±50 音分统计命中，分母均为全部有效参考帧。实唱低置信、缺唱或超出录音范围不计命中。有效重叠少于 50 帧或不足 45% 时不评分。偏差为可比帧的有符号中位数。匹配度只作提示。
   - 录音另存后，参考面板与卷帘必须使用不同的 React key，防止旧面板残留。窄屏自动匹配后收起调节区，保留评分与试听。
3. **后续练唱体验（待确认）**。耳机伴奏、三轨时间与调性、分句复测分阶段评估。硬件适配以真机反馈为依据。端侧声区模型待用户另行授权，按歌手隔离数据并核实语料许可。

## 5. 工程验证

```powershell
npm.cmd test
if ($LASTEXITCODE) { throw 'Vitest 失败' }
& $py -B -m unittest discover -s scripts/evaluation -p 'test_*.py'
if ($LASTEXITCODE) { throw 'Python 测试失败' }
npm.cmd run build
if ($LASTEXITCODE) { throw '构建失败' }
```

R3 历史记录中，28 个 Vitest 文件、159 项测试和 13 项 Python 测试通过。构建通过类型检查、单份 WASM 和 15 项预缓存检查。17 个 Web 资源和现有 alpha.1 APK 内对应资源一致。未重新安装或发布 APK。

浏览器验证使用 Edge，先将 `PLAYWRIGHT_MODULE` 指向已有 Playwright 安装，`PLAYWRIGHT_CHANNEL` 设为 `msedge`。在一个终端执行 `& $py -B -m http.server 5189 --bind 127.0.0.1 --directory dist`。另一终端运行下面命令。只提供 dist 目录，禁止把数据目录用作服务器根目录。

```powershell
node.exe scripts/smoke-capture.cjs 5189
if ($LASTEXITCODE) { throw '采集失败' }
node.exe scripts/smoke-web.cjs 5189
if ($LASTEXITCODE) { throw 'Web 失败' }
node.exe scripts/smoke-review.cjs 5189
if ($LASTEXITCODE) { throw '复盘对照失败' }
node.exe scripts/smoke-backing.cjs 5189
if ($LASTEXITCODE) { throw '耳机伴奏失败' }
node.exe scripts/smoke-profile.cjs 20
if ($LASTEXITCODE) { throw '跨页校准失败' }
node.exe scripts/smoke-apple-pwa.cjs
if ($LASTEXITCODE) { throw '桌面 PWA 预检失败' }
node.exe scripts/smoke-storage.cjs --stress
if ($LASTEXITCODE) { throw '存储失败' }
```

alpha.4 本地验证通过 31 个 Vitest 文件的 181 项测试、13 项 Python 测试、类型检查、构建与单份 WASM 检查。Edge 覆盖复盘、整站、采集与存储，另验证 20 条三分钟合成录音备份恢复。Android 15 临时模拟器从 alpha.3 覆盖升级，保留旧存档，复测弱声另存和低八度参考对照。合成信号验证功能，不代表真人清唱准确率。调试版与稳定版共用包名，先导出备份。不得为测试卸载、降级或清空存储。历史核听页测试仅适用于已授权的独立研究，不是产品发版前置条件。

alpha.5 通过 33 个 Vitest 文件的 205 项测试、13 项 Python 测试、交接包 18 项评分与 4 项浏览器严格检查，原有四组 Edge 冒烟及存储压力测试通过。Android 15 独立模拟器从 alpha.4 覆盖升级并复核导出。真机、真人和正式签名未验证。复测时保留原版构建和合成备份，复盘冒烟额外包含两轨循环，预计耗时超过普通单测。

alpha.6 通过 38 个 Vitest 文件的 228 项测试、13 项 Python 测试、交接包 18 项评分与 4 项浏览器严格检查，五组 Edge 冒烟（含新增耳机伴奏与 3 分钟 0 ms 渲染同步测量）及存储压力测试通过。Android 15 独立模拟器验证旧档备份往返、选曲三拍起录保存及混合试听。真机耳机硬件延迟、蓝牙路由与正式签名未验证。伴奏冒烟默认用合成音，可将 `VS_KIT` 指向交接包复测 A1。若 `VS_MEDIA_DIR` 指向含真实编码的 `test.mp3` 和 `test.m4a` 的临时目录，还会验证两种格式的播放。测试只读取合成输入，不使用个人音频。应用支持的格式由当前浏览器或 WebView 决定。

alpha.8 当前阶段（`c8b6434`，版本号仍停在 `1.6.0-alpha.7` 未发版）在最终提交上通过 38 个 Vitest 文件的 263 项测试、生产构建（16 项预缓存与单份 WASM 校验）、`smoke-apple-pwa.cjs`（Edge 159 与 Windows WebKit 27.2 均通过）、`smoke-web.cjs`、`smoke-review.cjs` 及手机 5 种视口画布高度与「大画布」展开实测；并在 `16be43a` 上通过 13 项 Python 测试与 `smoke-capture`（含 `interrupted` 与后台停录保护）、`smoke-backing`、`smoke-profile`、`smoke-storage` 回归。真实 iPhone（Safari 与主屏幕双入口、真实麦克风、锁屏/通话/断耳机中断、系统「文件」落盘、灵动岛安全区与 VoiceOver）及 Android 真机耳机延迟均尚未实测。

## 6. 发布与隐私

Step 0 核对时仓库为私有，远端默认分支 `feature/v1.6.0-alpha` 保留旧历史。后续开发显式选择 `feature/v1.6-product`。两条历史没有共同祖先，不合并旧历史，不擅自重写历史、强推或更改默认分支。只推送指定分支。按具体文件暂存，检查暂存差异、提交元数据、附件和历史。录音、个人片段统计、曲目、设备身份、路径、逐条标签与特征、备份、日志、密钥和本地接续说明均不入库。Git 忽略规则只防止一部分误操作。

## 7. 代码位置与改动边界

- `src/audio/audioEngine.ts` 管理采集，`src/audio/session.ts` 的 `fileGate` 负责文件门限。`src/audio/workers/pitchWorker.ts` 在离线模式先将输入转至 16 kHz 做 SwiftF0，再在原采样率分析声学特征。降低门限不会改变已经算出的模型置信度。实时和离线临时 Worker 保持隔离。
- `src/audio/dsp/vocalAcoustics.ts` 计算谐波、倒谱、谐噪比。`registerClassifier.ts` 处理倒谱与谐波证据、个人校准、平滑和待确认。`src/audio/types.ts` 定义声区类型与录音格式。修改公共类型前要考虑历史缓存、复盘、备份和导出。
- `scripts/evaluation/runner.ts` 将真实 Worker 接入本地串行评测，SwiftF0 初始化失败就停止。`acoustic_study.py` 在外侧处理样本、卷积和合成干扰，`acousticStudy.ts` 只接收 PCM、预设和实验控制，不接收标签、歌手或测点。`simulation.ts` 是从旧基准移出的相同反射和低通函数。`summarize_acoustics.py` 负责计分。`review-acoustics.ts` 为单文件入口。
- `scripts/evaluation/acousticCandidates.ts` 保留上轮候选逻辑。`reviewRoom` 复核 14 至 32 帧稳定发声段的假声票，检查高频谐波相对两侧间隙的突出度，改票置信最多 0.65。`gainForWeakFile` 对整段弱输入最多增加 24 dB，只改内存副本。`recoverWeak` 检查连续性、音高变化和谐波形状，只补原来未发声的帧。算法没有使用个人校准引用，返回简化统计对象，不能直接写入应用 PitchFrame。
- `src/storage/recordingStore.ts` 和 `recordingBackup.ts` 保持 IndexedDB v2 的 meta、frames、audio 三表，先以严格持久性保存原声，失败保留临时原声和防关页保护。保留 Web Locks 互斥、串行队列、4 MiB 分块备份和只恢复缺失 ID。不要破坏 Android SAF 的 InvalidBlob 修复或覆盖 BridgeWebChromeClient。原生导出改 `scripts/WavWriterPlugin.java` 模板。Android 注销 PWA SW。
- `src/components` 保留浅色界面、高对比琴键、只读复盘曲线、稳定 ResizeObserver。专业模式采音诊断在不高于 16 kHz 时提示。手机端改动顶栏/提示横幅或 `.roll-shell` / `.roll-stage` 样式时，须保持非存档页不常驻导出结果横幅、展开态（`data-expanded="true"`）使用 `display: block` 与 `flex: none` 避免被默认 `flex: 1` 压回首屏高度，并回归 `smoke-web.cjs` 核对底栏不覆盖画布。不要借算法试验改界面、误删用户校准或修改存档。
- 项目复用 React 19、TypeScript 5.9、Vite 7、Capacitor 7、ONNX Runtime Web 和 vite-node。精确安装版本查 `package-lock.json`。沿用项目许可限制，新增运行时依赖先核对 MIT、Apache-2.0 或 ISC 兼容性。构建必须通过 `scripts/check-wasm.mjs` 的单份 WASM 与预缓存检查。
