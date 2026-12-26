# VocalScope 1.6.0-alpha.1 本地评测指南

本版固定 SwiftF0、A4 = 440 Hz、置信门槛 0.5 和既有声区判定。评测脚本复用离线 Worker，串行运行。把历史复现、合成自检、开发集和独立盲测分开报告。没有独立歌手和经核实的标签时，保留缺项。

第二阶段的核听、标注接入、歌手审核和分条件报告见[本地工作流程](phase2.md)。

## 环境和命令

在项目根目录用 PowerShell 7 和 Node 24 运行。以下根目录变量指向本机已有的历史数据，以及自行准备的授权样本。先创建输出目录，所有输出均须使用新文件名。重复运行时另取名称，保留原报告。原声、逐条标签、清单、锁和含身份信息的记录仅存本机，不入库或打包。

```powershell
Set-Location D:\code\project\vocal-scope
$env:Path = "D:\code\node24;$env:Path"
$history = 'D:\code\downloads\vocal-android'
$data = 'D:\code\datasets\vocal-scope\alpha1'
$root = Join-Path $data 'authorized'
$list = Join-Path $root 'samples.json'
$lock = Join-Path $data 'baseline.lock.json'
```

### 复现历史基线

已有 `history.json` 时直接从第二条执行。`index-history` 在 `test` 和 `validation` 下按文件名生成清单，如 `0623_m_chest.wav`。请核对识别出的条数、来源和许可记录。

```powershell
npm.cmd run evaluate -- index-history "$history" "$data\history.json"
npm.cmd run evaluate -- check "$history" "$data\history.json"
npm.cmd run evaluate -- history "$history" "$data\history.json" "$data\history-run2.json"
```

历史复现使用 −60 dB 门限，每个文件按有声帧最多的原始类别投票。只用 `filesCorrect / filesWithLabel` 计算文件命中率。历史内相同 PCM 保留并报告 `retainedHistoryDuplicates`，以便复现旧分母。未知歌手不计入宏平均。严禁把该结果当成跨歌手盲测成绩。

### 准备新样本

清单为 UTF-8 JSON 数组。下例只说明字段格式，编号、授权凭据及区间均需换成实际核验值。单独一条开发记录无法封存盲测。

```json
[
  {
    "id": "take-001",
    "source": "personal",
    "permission": "本地评测授权记录编号（示例）",
    "split": "dev",
    "singer": "singer-01",
    "device": "phone-01-internal",
    "audio": "audio/001.wav",
    "preset": "male",
    "condition": "quiet-room",
    "f0": "labels/001.csv",
    "segments": [
      {"start": 0.20, "end": 0.72, "register": "falsetto", "breathy": true},
      {"start": 0.72, "end": 0.96, "breathy": false}
    ]
  }
]
```

- 必填 `id`、`source`、`permission`、`split`、`singer`、`device`、`audio`、`preset`。编号唯一，字符串去除首尾空白，设备用代号。`male` 和 `female` 指评测预设。`condition` 可记录环境、设备路线或唱法。每条至少提供一种标注或观察条件。
- `audio`、`f0` 相对同一个数据根目录，用 `/` 分隔，禁止绝对路径、`..` 和越界链接。音频限完整的 RIFF PCM16 WAV，8–192 kHz，单声道或双声道，双声道按左右均值合并。
- `f0` 为两列无表头 CSV，每行如 `0.016,196.0`。秒数从非负值严格递增，Hz 为非负数。0 Hz 明确表示无声，未知时刻不填。确认参考和音频起点一致。
- `segments` 按秒排列，含起点、不含终点，不能重叠或越过文件末尾，每段须有输出帧。可填 `register`（`chest`、`falsetto`、`mix`）及独立的 `breathy` 布尔值，至少一项。无把握的属性留空，不把未知气声写为 `false`。区间交叠时在所有边界处切分。

| 来源 | 本版允许的用途 |
| --- | --- |
| [CCMUSIC](https://huggingface.co/datasets/ccmusic-database/chest_falsetto) `ccmusic` | 仅 `history`。由历史索引填写 `fileLabel`（`chest` 或 `falsetto`），不接受区间或 F0。现有材料记录为 CC-BY-NC-ND-4.0。 |
| [Vocadito](https://mirdata.readthedocs.io/en/stable/_modules/mirdata/datasets/vocadito.html) `vocadito` | 只评 F0，需明确选用的参考版本，禁填声区区间。 |
| `vocalset` | 必填 `condition`，只观察不同条件下的输出分布，不由唱法名推导逐帧真值。 |
| [GTSinger](https://github.com/AaronZ345/GTSinger/blob/main/docs/data-format.md) `gtsinger`、`personal` | 逐项复核后使用 F0、区间或观察条件。核对 [GTSinger 数据许可](https://github.com/AaronZ345/GTSinger/blob/main/dataset_license.md) 和自有录音的授权范围。 |
| `synthetic` | 仅 `dev`，用于检查计算和读写，不计入歌手宏平均。合成帧仍会进入总计，应单独建清单。 |

`permission` 填已核实的条款或可追溯的本地授权编号。程序只做格式检查，会拒绝空值、`unknown`、`pending`、`待核实`。入选前另行核对录音、曲目、标注及处理用途的许可。不能从清单通过推断可用于训练、商用或再分发。

### 锁定名单，分开运行

1. 人工统一跨来源的歌手别名和录音谱系，用同一份清单分配 `dev`、`holdout`。程序按 NFKC 归一化、去首尾空白并转小写。未知歌手只允许出现在历史集。开发集与留出集均须有真实歌手，身份不能交叉。
2. `check` 检查整份清单和文件。相同下混 PCM 会被拒绝，唯一例外是历史内部复现。程序无法识别不同转码、重采样、裁切和错误编号，也不会自动跨独立清单核对。人工排除历史样本、同源变体及曾用于调参的歌手。
3. `seal` 记录整份清单的指纹及歌手数。指纹包含记录顺序、元数据、相对路径、解码采样摘要、采样率、长度、F0 文件摘要和区间。锁只用于核对输入一致性，不能阻止查看标注。分开保管锁与盲测资料。
4. `dev` 不读取锁，核对报告指纹与锁一致。只在开发集调参。冻结候选代码、模型摘要、参数和判据后再运行 `holdout`。该命令会先核验旧锁。若输入改变，追查原因并记录新版清单，勿用重新封锁绕过差异。
5. 保留 Git 提交号、指纹、模型摘要和原报告。在同一分组、同一口径比较基线和候选。看过留出集结果后若据此调参，后续确认需另设独立盲测集。

```powershell
npm.cmd run evaluate -- check "$root" "$list"
npm.cmd run evaluate -- seal "$root" "$list" "$lock"
npm.cmd run evaluate -- dev "$root" "$list" "$data\dev.json"
# 仅在候选方案冻结后运行下一条
npm.cmd run evaluate -- holdout "$root" "$list" "$data\holdout.json" "$lock"
```

## 怎么读指标

新数据使用应用的 `fileGate`。`overall.counts` 是原始计数，`rates` 是汇总比率。`groups` 按来源、条件、预设分组。`macro` 先在歌手内汇总，再对有分母的歌手等权平均，同时给出人数。分母为零时输出 `null`，不代表零错误。

F0 的评测单位是参考时刻。取 8 ms 内最近的一个 16 ms 输出帧，等距取前者，不插值。缺帧、未发声或预测频率非正视为未检出。按音分比较的思路可参考 [mir_eval 的旋律指标](https://mir-eval.readthedocs.io/latest/api/melody.html)，本工具的对齐和边界以以下定义为准。

| 指标 | 分子和分母 |
| --- | --- |
| `pitchAccuracy`、`missedRate` | 绝对误差小于 50 音分的命中数、漏检数，分别除以有声参考点数。 |
| `octaveError` | 仅统计偏高或偏低 **一个八度** 且离 1200 音分不足 50 音分的点，除以有声参考点数。两八度偏差不会计入此项。 |
| `falseAlarm` | 预测有声的无声参考点数除以无声参考点数。 |
| `voicedFraction`、`uncertainRate` | 有声帧占全部输出帧的比例、待确认帧占有声帧的比例。 |
| `registerAccuracy` | 声区命中帧占全部声区标注帧的比例。无声也保留在分母，待确认按预测类别比较，强混和弱混合并为 `mix`。 |
| `highConfidenceError` | 在带声区标注、有声、非待确认且置信度 ≥ 0.8 的帧中，预测错误的比例。结合高置信帧数一起看。 |
| `breathRecall`、`breathFalseAlarm` | 有声且 `breathinessScore ≥ 72` 算检出。在明确气声、明确非气声的两组帧内分别计算检出比例。此阈值仅用于观测。 |

**声区和气声可以同时标注。** 当前分类器仍把 `breathy` 与声区放在同一枚举中。若标注为 `{"register":"falsetto","breathy":true}`，预测为 `breathy`，声区计一次未命中，气声按独立分数判定。该类输出为待确认时不计入 `wrongStrong`。不能仅凭高置信错误率下降推断总准确率提升。

## 个人核听与真机双录

```powershell
npm.cmd run evaluate -- review "$root\personal.wav" "$data\review-new.json"
npm.cmd run evaluate -- pair "$root\system.wav" "$root\app.wav" "$data\pair-01.json"
```

`review` 也可用 `-` 从标准输入读 WAV。沿用男声预设和 −54 dB 门限，在 B♭3 至 E4（MIDI 58–64）有声帧中取 `7 < 2200 / 频率Hz < 8.5` 的连续区间。窗口只供定位。先听带上下文的原声，分别记录声区、是否气声和把握程度。未核实的窗口不得转成真值。

1. 真机先导出 `.vsbackup`。记录设备、系统及 WebView 版本、麦克风路由、距离、朝向和环境。保持增益、姿势、片段边界一致，系统录音机选无增强 PCM16 WAV，App 选原始人声模式。记录诊断面板的系统报告值，未知项保持未知。
2. 同句交替录制多轮，能使用同一固定声源时优先使用。内置麦和蓝牙分开测。避免削波，用一致的规则截取相同有效区间。若只能导出有损编码，标明限制，避免把编码差异归因于麦克风。
3. `pair` 的顺序是系统在前、App 在后。它不做时间对齐。差值为 App 减系统，单位 dB。比较整段 RMS 和 2–4、4–8 kHz 两段分别相对 80 Hz–8 kHz 的功率占比。采样率低于 16 kHz、有效频带总能量为零或窗口不足时，频带项为 `null`。同时查看时长、采样率和削波占比。
4. 反复出现的差异只作为排查线索。两次演唱、应用增益和编码都能改变频谱。用受控声源和多次对照另查自动增益与降噪。端到端延迟需同步记录已知声音起点和屏幕反应，单独报告。大文件及云盘文件选择、导出、恢复也要在真实设备上复测。
