# 声域视界 VocalScope 新会话交接

2026-12-27 更新。这里是项目接续入口。VocalScope 是本地运行的清唱练习工具，支持 Web、PWA 和 Android。当前工作是验证手机弱音补检与男声假声误判。先做本地和模拟器验证。未授权在实体手机上覆盖安装，已授权本轮成果提交 GitHub。

## 1. 当前版本与下一件事

**下一件事是收四条真机 WAV，先核听新增帧。** 操作见 [真机配合指南](docs/phone-check.md)。本机已建 `D:\code\datasets\vocal-scope\phone-inbox`，交付时未收到本人的真机录音或 21 段核听导出。没有新录音时，先复查已有的 76 个无参照补帧和家庭场景的反向错误，不要重复拿旧样本充当盲测。

| 项目 | 当前状态 |
| --- | --- |
| 原始开发树 | `D:\code\project\vocal-scope`，本地 SHA-1 分支 `feature/v1.6.0-alpha`，本轮代码 `96414a8`，其后为本次交接文档提交。使用 `git log -5 --oneline` 查看最新提交。稳定分支 `main` 仍为 `6c85321`。未合并、未打新标签。 |
| GitHub | [kite-catcher/vocal-scope](https://github.com/kite-catcher/vocal-scope)，本轮提交分支 `feature/v1.6.0-alpha`。此仓库使用 SHA-256，实验代码对应 `47f6c8e`。本地 SHA-1 与 GitHub 提交号不同，见末节。 |
| 产品 | 稳定版 v1.5.3。预览版 1.6.0-alpha.1，应用代码基线 `bd96c40`。`ccc63d5` 增加核听页、导入器和元音统计，`0c53886` 是上轮离线实验 R1，`f22799d` 为当时交接。 |
| 本轮范围 | R2 离线实验、真机文件复核入口、数据与噪声对照、浏览器测试。应用默认算法、UI、模型、版本号、数据结构不变。未训练权重、未发 alpha.2 安装包。旧 APK 只能用来采音。 |
| 调试包 | `releases\VocalScope-v1.6.0-alpha.1-debug.apk`，本机保留，不入 Git。包名 `com.vocalscope.app`，版本码 1060001。SHA-256 为 `F51DDB57BF367BB5337FDC26BB9E6846A3E8B142DDFE200B8170BA6247625ECE`。 |
| 用户文件 | 根目录未跟踪的 `VocalScope-声域视界-项目全景介绍.pdf` 是用户原件，不改动、不添加到 Git。先看工作区状态，保留用户和 Gemini 新改动。 |

### 本轮结果与决策

| 评测 | 原应用离线基线 | 现有候选 | 需要保留的限定 |
| --- | ---: | ---: | --- |
| 260 条新增手机通道 | 20,614/22,431 有声帧 | 21,121/22,431 | 507 个新增帧中 506 个与参考麦相差不超过 50 音分。都来自同一位歌手的 Motorola 录音，iPhone 自然输入无新增 |
| 同样本人工设置强起音和弱尾音 | 7,302 帧 | 分段补检 17,036 帧 | 人工控制电平。整段 R1 仍为 7,302 帧 |
| 实录非目标声 60 个条件 | 225/18,720 触发 | 同左 | 没有新增误触发，原有触发仍存在。另有 399 个合成条件同样无新增 |
| 男声假→胸，七场地 | 372/5,016 | 保守复核 366/5,016 | R1 为 438。相对原应用仅少 6 次，受影响的不同原声从 52 增至 55 |
| 男声胸→假，同组 | 990/5,060 | 876/5,060 | R1 为 668。相比 R1 多 208 次，未通过本轮取舍条件 |
| 增补 12 点男声假→胸 | 194/2,736 | 183/2,736 | R1 为 230。与上组共享原声，没有独立歌手盲测 |

**保留为研究候选。** 弱输入先测用户自己的真实声源。男声不直接改默认值，尤其是新六个场地假→胸从 265 次变为 269 次。新接入的 VocalSet 有 20 个歌手目录、40 条长元音，不能按练习名称推导声区，原始录音多出的 76 帧缺独立参照。个人样本仍为 2,567 有声帧和 734 待确认帧。完整数据见 [本轮实测与算法说明](docs/field-study.md)。前一轮的 [房间与弱输入报告](docs/acoustic-study.md) 可用于解释 R1。

## 2. 新会话前五分钟

在 PowerShell 7 进入原仓库。使用下列变量可直接执行后续代码块。先查 `D:\code\ENVIRONMENT.md`，全部可配安装与缓存留在 D 盘。本轮复用现有环境，执行时 Node 24.21.0、Python 3.13、NumPy 2.5.3。无需 GPU。旧 Python 目录含 PyTorch，本实验没有调用它。

```powershell
Set-Location 'D:\code\project\vocal-scope'
$env:PATH = "D:\code\node24;$env:PATH"
$env:TEMP = 'D:\code\npm-cache'
$env:TMP = $env:TEMP
$env:PYTHONUTF8 = '1'
$env:OPENBLAS_NUM_THREADS = '1'
$py = 'D:\code\pytorch\.venv\Scripts\python.exe'
$data = 'D:\code\datasets\vocal-scope'
$old = 'D:\code\downloads\vocal-android'
$p = Join-Path $data 'alpha1'
$r = Join-Path $data 'alpha2'
$run = Join-Path $r 'acoustic-r1'
$field = Join-Path $r 'field-final'
git status -sb
git log -5 --oneline
git diff --stat
git diff --cached --stat
node.exe --version
& $py -B -c "import numpy; print(numpy.__version__)"
Get-ChildItem -LiteralPath $p -Name
Get-ChildItem -LiteralPath $field -Name
Get-FileHash "$field\field-summary.csv"
Import-Csv "$field\field-summary.csv" |
    Where-Object { $_.condition -in @('allRooms','allPhones','both') } |
    Format-Table study,group,condition,arm,hits,c2f,f2c,voiced,addedNear,new
```

- 若工作树已变化，先比对 `git diff 96414a8 -- src scripts/evaluation`。不要自动切分支、重置或覆盖文档。若依赖缺失，先核对现有环境和锁文件，再在项目根目录使用 `npm.cmd ci --cache D:\code\npm-cache`。正常无需安装。
- 当前根目录是项目，Codex 对话的工作目录只保存交付副本。换电脑仅解压源码无法还原私有材料。原机可复用以下目录，缺样本就明确记录缺项，不要运行外部下载脚本代替。
- 先看 `alpha1` 里是否出现新标注，再确认有没有获准使用的新设备录音。如暂时没有，最有价值的本地下一步是用下面的单文件命令核查新样本，或将真实背景声与弱音的录入和评分接入现有开发集。不要继续针对这两批历史材料反复调阈值。

## 3. 本轮复跑与验收

沿用第 2 节变量。Python 读取本地材料，不联网，不写衍生音频。`$data\acoustic-r2\verified.csv` 是本轮 486 个 WAV 的相对路径和 SHA-256，Hannover 410、VocalSet 40、ESC50 12、QMUL 16、AIR 8。原始 ZIP 的部分字节只能用于核查，复跑只使用验证过的 WAV。`$data\acoustics` 和 `$old` 仍然必需。来源、许可、抽样与去重见本轮报告。不能把外部原音、逐条结果、索引或个人文件放入公开仓库。

```powershell
$batch = 'field-' + (Get-Date -Format 'yyyyMMdd-HHmmssfff')
$target = Join-Path $r $batch
& $py -B scripts/evaluation/field_study.py "$data" "$old" $batch phone noise vowel register additional personal
if ($LASTEXITCODE) { throw '实验未完成，不要消费残缺结果' }
& $py -B scripts/evaluation/field_summary.py "$target"
if ($LASTEXITCODE) { throw '汇总失败' }
Get-FileHash "$target\field-summary.csv"
Get-FileHash "$field\field-summary.csv"
```

- 每次使用新目录。可在同一新批次分组执行，无需并发。各组成功后才运行汇总。预期 `phone 994`、`noise 459`、`vowel 440`、`register 10534`、`additional 5496`、`personal 1`。六组共 17,924 个输入条件。`field-final` 和 `field-repeat` 两轮的逐条文件、协议和 478 行汇总均逐字节一致。汇总 SHA-256 为 `A31DDA1FC3AFDB3A3CE2C5550764B2D6B926539A621B366D70E48BCEB0387677`。`field-r2` 属于中途诊断，请勿混用。以后有意改算法时核查差异，不要求旧摘要强行保持。
- `scripts/evaluation/field_study.py` 管输入与标签，`fieldStudy.ts` 调用原 SwiftF0 离线 Worker，`fieldCandidates.ts` 是候选，`field_summary.py` 计分，`review-phone.ts` 单独复核本人原声。原 `acousticCandidates.ts` 保留为 R1。`base` 是原应用，`safe` 是整段增益，`segment` 是整段未触发时进一步检查局部弱音。`r1` 为旧房间规则，`r2` 为直接男声复核，`guard` 为较保守的复核。补帧与改票分开运行。
- `new` 是新增音高帧。`addedNear`、`addedFar`、`addedOnly` 分别为参照相符、超过 50 音分、没有参照。`f2c/falsetto` 为假声误判率，`c2f/chest` 为胸声误判率。`affected` 为至少有一次假→胸的不同原声数。`pooled` 与子集有交叉，不重复求和。`train` 只是 CCMUSIC 原文件夹名，本轮没有训练。
- 个人录音请按 [真机配合指南](docs/phone-check.md) 的命令走 `review-phone.ts`。例如下段可用已有个人文件检查新入口。它默认采用自动文件门限，历史固定 −54 dB 的复现看 R1 小节。

```powershell
$name = Join-Path $r ('phone-' + (Get-Date -Format 'yyyyMMdd-HHmmssfff') + '.json')
node.exe node_modules/vite-node/vite-node.mjs scripts/evaluation/review-phone.ts "$data" 'alpha1/核听原声.wav' male "$name"
if ($LASTEXITCODE) { throw '单条复核失败' }
(Get-Content "$name" -Raw | ConvertFrom-Json).changes | Select-Object -First 20
```

### R1 材料和本轮共用目录

| 位置 | 应有内容和使用范围 |
| --- | --- |
| `$old\validation`、`$old\test` | 原有 CCMUSIC 单音，256 和 257 个 WAV。历史干声保留重复项，`test 0623` 与 `validation 0624` 为同一 PCM，房间和弱化压力测试去重。未使用 train。标签仅到文件级。 |
| `$data\acoustics\QMUL-Classroom\Omni` | 十份 96 kHz 单声道 PCM24 响应，同一间教室。上级目录含 LICENSE。 |
| `$data\acoustics\Hannover-14276415` | Behringer、MotorolaOne 两通道共 64 个 PCM16 WAV。32 次同源发声，四人，各四次 Curbing / oo、四次 Edge / ee。不可由 CVT 名称生成真假声标签。 |
| `$data\acoustics` | `verified-files.csv` 核验 74 个 WAV 及许可文件，`本地复核说明.md`、`readme.txt` 给出来源和抽取规则。`*.part` 仅含局部字节，不参与复跑。旧 `room.json`、`cv.json`、`arms.json`、`level.json` 供基线核对。 |
| `$p` | `核听原声.wav`、`个人开发清单.json`、`个人核听清单.csv`、`高音核听.html`、`核听任务.json`。交付时未见 `核听进度.json` 或 `segments-*.json`，21 段仍待用户核听。 |
| `$r` | 既有 `history.json`、`history-distribution.json`、`personal-dev.json`。上轮复跑目录用 `acoustic-r1` 和 `acoustic-r1-repeat`。`pilot`、`check2`、`diagnostic`、`features.json` 等为早期探索，不能拿来替换最终结果。 |
| `$run` | `protocol.json` 记录研究脚本、校验清单摘要和 NumPy 版本。六个 JSONL 是逐条数据，只有 `summary.csv` 是条件汇总。`legacy-suite.json` 为另跑的旧基准。 |

按 [CCMUSIC](https://huggingface.co/datasets/ccmusic-database/chest_falsetto) CC BY-NC-ND 4.0、[汉诺威大学](https://zenodo.org/records/14276415) CC BY-NC 4.0 和 [QMUL Centre for Digital Music](https://isophonics.net/content/room-impulse-response-data-set) CC BY-NC-SA 4.0 管理，署名见实验报告。仅限本机非商业研究性评测，新增扰动仅在内存中生成。原声、切片、逐条标签、特征、清单、盲测锁、备份和 JSONL 不放源码、APK、公开网页或交付包。商业使用和模型训练须先重新核实权利。个人原声不外传、不训练。

## 4. R1 历史单条工具，仅用于对比

已有获准使用的 PCM16 WAV 时，只需 Node 和现有依赖，无需 Python 或整套公开集。以下用已在数据目录的个人原声自检。`-54` 用于复刻这条旧记录的男声门限。新录音按实际预设选择 `male` 或 `female`，去掉末尾数值即可使用自动 `fileGate`。输入为相对数据目录的路径，使用正斜杠，报告名为新的英文、数字、横线或下划线加 `.json`。

```powershell
$name = 'review-' + (Get-Date -Format 'yyyyMMdd-HHmmssfff') + '.json'
node.exe node_modules/vite-node/vite-node.mjs scripts/evaluation/review-acoustics.ts "$data" 'alpha1/核听原声.wav' male $name -54
if ($LASTEXITCODE) { throw '单文件复核失败' }
$review = Get-Content (Join-Path $data $name) -Raw | ConvertFrom-Json
$review | Select-Object preset,gate,gain,base,room,weak
$review.changes | Select-Object -First 20
```

输出的 `base`、`room`、`weak` 是三条分开的结果。`changes` 按时间列出 `addedHz` 或 `original → room` 的差异，时间单位为秒。不会修改音频、WebView 或录音库，不会把补帧再次送进房间规则。已实测个人原声零改动，一段全漏手机录音补回 91 帧。不要把现场报告放入网页服务根目录。

## 5. 从 WAV 重建上轮 R1 对照

下面的脚本只从本地读档。需在仓库根目录运行，保持上面的变量。命令一次处理一份音频，每组独立启动 Node 进程。每次换新目录，失败后保留日志并排查首个错误，不要往失败批次混入新版本结果。六组跑齐才能生成汇总。按需可只重跑某一组并查看 JSONL。

```powershell
$batch = 'replica-' + (Get-Date -Format 'yyyyMMdd-HHmmssfff')
$target = Join-Path $r $batch
& $py -B scripts/evaluation/acoustic_study.py "$data" "$old" $batch devices personal negative attenuated validation test
if ($LASTEXITCODE) { throw '离线对照失败' }
& $py -B scripts/evaluation/summarize_acoustics.py "$target"
if ($LASTEXITCODE) { throw '汇总失败' }
Get-FileHash "$target\summary.csv"
Get-FileHash "$run\summary.csv"
node.exe node_modules/vite-node/vite-node.mjs scripts/benchmark-register.ts "$old" "$target\legacy-suite.json" suite "$p\核听原声.wav"
if ($LASTEXITCODE) { throw '旧基准回归失败' }
```

预期 `devices 64`、`personal 1`、`negative 399`、`attenuated 576`、`validation 4285`、`test 3585`。总计 8,910 个输入条件，包含原音、同源扰动和合成干扰。两次完整复跑交换了组次序，去掉 `rawMs`、`extraMs` 后所有行一致。汇总 264 行，SHA-256 均为 `CBBA32658C6801D9C5B649B2D637BB4FE059CA814B5BC513C57E67F4741C1575`。时间不参与摘要。改过算法后摘要变化理应重新检查，禁止用旧数字覆盖。

`summary.csv` 中 `study` 是材料，`condition` 是子集，`arm` 是算法。房间看 `rir` 的 `base / cpp / harmonic`，同时查 `rir-male`、`rir-female`、`rir-last3`。胸→假除以 `chest`，假→胸除以 `falsetto`，`hits` 除以 `files`，高置信错误除以 `strong`，待确认除以 `voiced`。手机看 `motorolaone / missed` 的 `base / lower / fixed / boost / safe`。`refVoiced`、`overlap`、`near` 分别对应参考检出、共同检出、共同检出且音高差不超过 50 音分。噪声看 `negative / all` 的 `newFrames` 和 `lostFrames`，不能只对比总帧数。子组相互重叠，禁止把所有行相加。

## 6. 代码位置与改动边界

- `src/audio/audioEngine.ts` 管理采集，`src/audio/session.ts` 的 `fileGate` 负责文件门限。`src/audio/workers/pitchWorker.ts` 在离线模式先将输入转至 16 kHz 做 SwiftF0，再在原采样率分析声学特征。降低门限不会改变已经算出的模型置信度。实时和离线临时 Worker 保持隔离。
- `src/audio/dsp/vocalAcoustics.ts` 计算谐波、倒谱、谐噪比。`registerClassifier.ts` 处理倒谱与谐波证据、个人校准、平滑和待确认。`src/audio/types.ts` 定义声区类型与录音格式。修改公共类型前要考虑历史缓存、复盘、备份和导出。
- `scripts/evaluation/runner.ts` 将真实 Worker 接入本地串行评测，SwiftF0 初始化失败就停止。`acoustic_study.py` 在外侧处理样本、卷积和合成干扰，`acousticStudy.ts` 只接收 PCM、预设和实验控制，不接收标签、歌手或测点。`simulation.ts` 是从旧基准移出的相同反射和低通函数。`summarize_acoustics.py` 负责计分。`review-acoustics.ts` 为单文件入口。
- `scripts/evaluation/acousticCandidates.ts` 保留上轮候选逻辑。`reviewRoom` 复核 14 至 32 帧稳定发声段的假声票，检查高频谐波相对两侧间隙的突出度，改票置信最多 0.65。`gainForWeakFile` 对整段弱输入最多增加 24 dB，只改内存副本。`recoverWeak` 检查连续性、音高变化和谐波形状，只补原来未发声的帧。算法没有使用个人校准引用，返回简化统计对象，不能直接写入应用 PitchFrame。
- `src/storage/recordingStore.ts` 和 `recordingBackup.ts` 保持 IndexedDB v2 的 meta、frames、audio 三表，先以严格持久性保存原声，失败保留临时原声和防关页保护。保留 Web Locks 互斥、串行队列、4 MiB 分块备份和只恢复缺失 ID。不要破坏 Android SAF 的 InvalidBlob 修复或覆盖 BridgeWebChromeClient。原生导出改 `scripts/WavWriterPlugin.java` 模板。Android 注销 PWA SW。
- `src/components` 保留浅色界面、高对比琴键、只读复盘曲线、稳定 ResizeObserver。专业模式采音诊断在不高于 16 kHz 时提示。不要借算法试验改界面、误删用户校准或修改存档。
- 项目复用 React 19、TypeScript 5.9、Vite 7、Capacitor 7、ONNX Runtime Web 和 vite-node。精确安装版本查 `package-lock.json`。沿用项目许可限制，新增运行时依赖先核对 MIT、Apache-2.0 或 ISC 兼容性。构建必须通过 `scripts/check-wasm.mjs` 的单份 WASM 与预缓存检查。

## 7. 工程回归与设备状态

```powershell
npm.cmd test
if ($LASTEXITCODE) { throw 'Vitest 失败' }
& $py -B -m unittest discover -s scripts/evaluation -p 'test_*.py'
if ($LASTEXITCODE) { throw 'Python 对照测试失败' }
npm.cmd run build
if ($LASTEXITCODE) { throw '构建失败' }
$env:PLAYWRIGHT_MODULE = 'D:\code\tools\playwright-mcp\node_modules\playwright'
$env:PLAYWRIGHT_CHANNEL = 'msedge'
node.exe scripts/smoke-listen.cjs "$p\核听任务.json"
if ($LASTEXITCODE) { throw '核听页失败' }
$server = Start-Process -FilePath 'D:\code\Python313\python.exe' -ArgumentList @('-B','-m','http.server','5189','--bind','127.0.0.1','--directory','dist') -WorkingDirectory $pwd -WindowStyle Hidden -PassThru
try {
    node.exe scripts/smoke-capture.cjs 5189
    if ($LASTEXITCODE) { throw '采集回归失败' }
    node.exe scripts/smoke-web.cjs 5189
    if ($LASTEXITCODE) { throw 'Web 回归失败' }
    node.exe scripts/smoke-storage.cjs --stress
    if ($LASTEXITCODE) { throw '存储回归失败' }
} finally {
    if (!$server.HasExited) { Stop-Process -Id $server.Id }
}
```

本轮实测 26 个 Vitest 文件 154 项通过，Python 8 项通过。类型检查、Vite、单份 WASM、15 项预缓存和四项 Edge 自动化均通过。采集测试明确核对本地 WAV 预取取消后的同 URL 206 续传、字节范围与完整播放。压力恢复 20 条各 180 秒合成录音，共 225,000 帧、345,600,880 字节原声。旧基准 14 个合成音的八度错帧为 0。17 个 dist 文件均与既有 alpha.1 APK 对应文件哈希一致。没有重新发包或把离线候选当成手机实测。

既往 API 35 模拟器通过 v1.5.3 覆盖至 alpha.1、回放、导出原声哈希一致与亮屏测试。本轮未重复 Android 安装。后续若改应用再运行 `.\scripts\build-android.ps1`，脚本会载入 `D:\code\tools\android-env.ps1`，使用 JDK 21、SDK 35。切回 main 前核对未入 Git 的 `android/app/build.gradle`，稳定版版本码 10503 低于预览版。不要以卸载或清数据解决降级。真机操作前须有明确授权和应用外的 `.vsbackup`。

## 8. 下一会话按材料选择工作

1. **有新弱音和真实背景声时先做弱输入复核。** 同一位置和距离采集正常音、轻声长音、弱起音、短音、强弱相间的乐句，以及空房、风扇、旁人说话等干扰。记录手机型号、输入设备、系统、WebView、采样率和处理开关。系统录音机和 App 的对照用 `npm.cmd run evaluate -- pair "$data\system.wav" "$data\app.wav" "$r\pair-new.json"`。该命令不对齐时间，只看信号差异。不同次发声不能逐帧算准确率。逐条跑第 3 节的新入口，人工复核新增和遗漏区间。优先核验强弱交替时的分段补检、过稳弱音和输入本来就误触发的问题。
2. **房间复核需要新歌手和新房间。** 同音高、同元音分别唱胸声和假声，保留相同发声的近讲参考和远场录音，覆盖男女、低音和换声区。验证反向误判、待确认、错帧和改票置信度。优先追踪男声反向错误。先登记分组和条件，按歌手与原发声隔离，不拿同一段原声的多个测点充当独立证据。
3. **若已有个人核听结果则先接入。** 见 [核听操作](docs/listening-guide.md) 和 [第二阶段工具](docs/phase2.md)。用户打开 `$p\高音核听.html` 选择 alpha1 目录，核听 21 段共 167 帧，14 段不超过 80 ms。只标有把握的属性，保留跳过，不替用户判断。已导出且两个文件都存在才执行下段。当前 `dev` 使用基线，不能将该份结果称为候选验证。

```powershell
$latest = Get-ChildItem -LiteralPath $p -Filter 'segments-*.json' | Sort-Object Name -Descending | Select-Object -First 1
if (!$latest -or !(Test-Path "$p\核听进度.json")) { throw '尚无完整核听导出' }
$stamp = Get-Date -Format 'yyyyMMdd-HHmmssfff'
$manifest = "$p\reviewed-$stamp.json"
npm.cmd run evaluate -- attach-review "$p" "$p\个人开发清单.json" "$($latest.FullName)" "$manifest"
if ($LASTEXITCODE) { throw '核听结果不完整或不匹配' }
npm.cmd run evaluate -- dev "$p" "$manifest" "$r\personal-$stamp.json"
```

4. **获准使用的外部集到位后再封存。** 本机已有 VocalSet 的 40 条 /u/ 长音，不满足五元音完整对照。尚无可用 Vocadito 或 VocalSet 整包，现有导入器可用。按 [第二阶段工具](docs/phase2.md) 和 [评测协议](docs/alpha-evaluation.md) 走 `roster → 人工核对许可、歌手别名和分组 → import → check → seal → dev`。正式锁尚未生成。不要让同人、同次发声、同曲切片或扰动版本跨集。VocalSet 的元音与唱法仅作条件，缺少标签留空。Vocadito 用于 F0，不能自动提供声区真值。
5. **决定是否进应用。** 弱音补检应先考虑用户可选的文件重分析，始终保存原声、原门限和原版结果，验证新旧存档、耗时和回滚，再评估实时模式。房间方案须复测反向误判后再讨论。候选冻结、独立歌手材料和权限核实后才允许一次正式 holdout，不能用它回调参数。暂缓 Viterbi、防八度规则、LPC、原生 AudioRecord 和训练模型，分别等待真实 F0、元音、设备和授权证据。

历史说明参见 [README](README.md)、[v1.5.2](VocalScope-v1.5.2-测试报告.md)、[v1.5.3](VocalScope-v1.5.3-测试报告.md)、[alpha.1](VocalScope-v1.6.0-alpha.1-测试报告.md)。本文件记录后续状态，旧报告中的未完成事项以本轮核实结果为准。

## 9. GitHub 接续和发布副本

连接的 GitHub 仓库为公开仓库，本轮仅提交开发分支，不另发 Release。原开发仓库使用 SHA-1，不能直接向该 SHA-256 远端推送。本机保留 `D:\code\project\vocal-scope-github-sha256.git` 作为裸发布副本。两者的提交标题、先后顺序、文件路径和文件字节相同，哈希不同。发布前检查远端分支状态，禁止强推或覆盖他人新提交。

新会话可继续在原开发树工作。若从 GitHub 克隆新工作树，则用其自己的 SHA-256 提交历史，不能按上文 SHA-1 短号直接切换，也不要混用两个工作树。当前批次的本地交付目录含提交号映射。以下命令仅查看现状。后续推送需当次任务授权。

```powershell
$pub = 'D:\code\project\vocal-scope-github-sha256.git'
git rev-parse --show-object-format
git -C $pub rev-parse --show-object-format
git -C $pub log -5 --oneline
git -C $pub ls-remote origin refs/heads/feature/v1.6.0-alpha
```

使用原开发树接续时，先确认本地开发分支仍以发布时的提交为祖先，以及远端和发布副本一致。需要增量同步时可以在新的临时 SHA-256 裸库中将本地开发分支经 `git fast-export` 和 `git fast-import` 做完整转换，验证旧远端提交为新提交祖先、逐文件核验一致后再做普通快进推送。签名、标签、分叉或独立的远端更改需要专门核查。本轮没有改动原工作树的对象格式或覆盖稳定分支。
