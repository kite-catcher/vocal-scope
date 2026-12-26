# 第二阶段本地评测与接续

2026-12-27，基于 `feature/v1.6.0-alpha` 上的 `bd96c40`。当前是 alpha.2 的工具开发进度。应用仍为 1.6.0-alpha.1，未改声学算法、Android 版本、模型、页面或录音库。未发布 alpha.2 安装包。

## 已验证范围

| 项目 | 结果 |
| --- | --- |
| 单测与构建 | 24 个文件 142 项测试通过。TypeScript、Vite、单份 WASM、15 项 PWA 预缓存检查通过。17 个构建资源与已验收 alpha.1 APK 中的文件逐一核对一致。 |
| 离线核听 | 48 kHz 原声复算与 CSV 及原窗口记录逐项一致。21 个窗口，167 帧。核心共 2.672 秒，含上下文共 36.272 秒。使用前见[核听说明](listening-guide.md)。 |
| 浏览器 | Edge 文件页可打开。自动测试用 Playwright 提供同一份 HTML，模拟选目录，读写临时浏览器私有目录。已覆盖播放与聚焦、键盘、保存恢复、跳过和中等把握排除、导出、并发冲突、无外部请求，以及 360、375、390、768、1024、1440 px 宽度。未替用户操作系统授权弹窗或评价耳听结果。 |
| 既有历史集 | 513 条的全部旧统计与 alpha.1 报告一致。test 命中 196/257，validation 命中 198/256。按旧分母保留一对相同录音，不能视为独立盲测。合计有声 14,826 帧，待确认 4,136 帧（27.90%）。 |
| 个人开发样本 | 本机参考录音 2,567 个有声帧中 734 帧待确认（28.59%）。截至工具交付尚未收到人工判断。没有 F0 或声区真值时相应精度留空。 |
| 公开资料 | 已核对版本、公开索引及字段，未取得本机可用的两套原始录音。导入测试用目录和表头样例，不能据此推断实测成绩。未生成正式锁，未执行 holdout。 |

## 复测与个人标注接入

在项目根目录运行。输出使用新文件名，已有文件不会被覆盖。原音、逐条清单和标注只放在数据目录。

```powershell
Set-Location D:\code\project\vocal-scope
$env:Path = "D:\code\node24;$env:Path"
$base = 'D:\code\datasets\vocal-scope'
$p = Join-Path $base 'alpha1'
$r = Join-Path $base 'alpha2'
npm.cmd test
npm.cmd run build
$env:PLAYWRIGHT_MODULE = 'D:\code\tools\playwright-mcp\node_modules\playwright'
$env:PLAYWRIGHT_CHANNEL = 'msedge'
node.exe scripts/smoke-listen.cjs "$p\核听任务.json"
```

本机任务已经生成，无需重新切片。`scripts/evaluation/listen.html` 是离线页源码，和本机 `高音核听.html` 内容一致。它通过浏览器的文件夹选择功能读取 `核听任务.json`，保存 `核听进度.json` 与时间戳命名的导出文件。核听任务内含可播放的 PCM 原声片段，不要入库、外传或用网页服务器托管。参考了 [wavesurfer.js 的区间显示方式](https://github.com/katspaugh/wavesurfer.js)，实际用 Canvas 和 Web Audio 实现，没有增加依赖。

以下为重建与接入示例，按需单独执行。重建命令仅用于核对，使用新的输出名。接入前先核对用户已经导出。`attach-review` 只接受单份个人开发样本，会用原声复算窗口与任务标识，校验进度和导出一致性，拒绝空、错配或过期结果。任何不明属性都不要填默认值。

```powershell
npm.cmd run evaluate -- review-kit "$p\核听原声.wav" "$p\review-pitch-factor.json" "$p\核听任务-复核.json"
$latest = Get-ChildItem -LiteralPath $p -Filter 'segments-*.json' | Sort-Object Name -Descending | Select-Object -First 1
if (!$latest) { throw '尚未导出核听标注' }
npm.cmd run evaluate -- attach-review "$p" "$p\个人开发清单.json" "$($latest.FullName)" "$p\个人标注清单.json"
if ($LASTEXITCODE) { throw '核听标注未通过校验' }
npm.cmd run evaluate -- dev "$p" "$p\个人标注清单.json" "$r\personal-reviewed-dev.json"
```

这些片段是按既有算法的音高因子筛选的，来自同一位歌手，部分区间非常短且上下文重叠。只用于定位问题，不能当作独立测试或汇报总体准确率。

## 公开集的本地准备

只读取已有的、获准用于项目评测的本地材料。没有材料时应停在准备阶段。两条入口可以分别使用，若计划联合盲测，应在审核与封存前合并到同一根目录。

- [Vocadito v3](https://zenodo.org/records/5578807) 的发布记录标注 CC BY 4.0。依据 [mirdata 的字段定义](https://mirdata.readthedocs.io/en/stable/_modules/mirdata/datasets/vocadito.html) 和 [文件索引](https://zenodo.org/records/14024397)，核对了 40 对 WAV 与 F0 路径。`vocadito/vocadito_metadata.csv` 需有 `track_id,singer_id`，编号 1 至 40。`vocadito/Audio/vocadito_1.wav` 对应 `vocadito/Annotations/F0/vocadito_1_f0.csv`。只取人工 F0，不把 Notes A1/A2 当作两套帧级参考。
- [VocalSet 1.2](https://zenodo.org/records/1442513) 的发布记录标注 CC BY 4.0。只读取 `vocalset/FULL/歌手/练习/唱法/*.wav`，避免另外两套组织形式重复计数。仅接受 scales、arpeggios 和 long_tones 中以 `_a/e/i/o/u` 单一元音结尾的文件。歌手目录和文件名前缀冲突时暂停核对。无元音的片段及其他非目标项记入 `excluded`。只统计条件，绝不自动生成声区或气声真值。
- 以上许可信息用于定位原始记录。逐条核对录音、曲目与标注的使用范围，以及歌手跨来源别名。未核实身份和授权的样本不得用于本阶段盲测。尚未对真实原包执行全量解码、去重和人工审核。

```powershell
npm.cmd run evaluate -- roster "$base" "$r\roster.json"
# 人工复核完毕后，另存为 roster-reviewed.json
npm.cmd run evaluate -- import "$base" "$r\roster-reviewed.json" "$r\samples.json"
npm.cmd run evaluate -- check "$base" "$r\samples.json"
# 仅在确认数据完整、身份独立且许可已核实后封存，锁单独保管
npm.cmd run evaluate -- seal "$base" "$r\samples.json" "$base\phase2-baseline.lock.json"
npm.cmd run evaluate -- dev "$base" "$r\samples.json" "$r\dev.json"
```

审核表的 `key` 是来源编号，`singer` 为跨集统一代号，`split` 为建议分组。每个来源按歌手编号摘要排序，预留约 20% 给盲测。别名须手动统一，确保同一人只进一个集合。检查每个来源是否都有足够的独立歌手。预设用于保持处理一致，Vocadito 的 `male` 是固定初始预设，不代表对歌手性别的推断。VocalSet 按目录建议预设。请在看结果前审核并固定。确认版本、用途、重复和分组后，审核副本才可设 `reviewed: true`。若任一步失败，停止并核实，不继续消费旧报告。

## 报告解释与实验条件

`distribution` 提供输出计数及有声帧类别占比。`vocalSet.byVowel` 和 `byTechnique` 是分条件描述。`versusA.i/u.uncertainDelta` 先在同一歌手、预设、练习和唱法中，分别将 i 或 u 的待确认率减去 a 的待确认率，再在歌手内和歌手之间等权平均。乘 100 得百分点。同时报告配对数、歌手数，无配对时为 `null`。元音构成和音高仍可能不同，不能从差值直接推断识别错误或共振峰补偿的收益。

F0 分母和 ±1 八度口径见[原评测协议](alpha-evaluation.md)。尚无独立真实 F0 结果，暂不启动 Viterbi 实验。后续只有开发集显示明显八度问题才做离线对照，同步测漏检、真实八度跳进、滑音与颤音、起音偏移和 CPU 时间。冻结全部候选再使用留出集。真机双录、蓝牙、端到端延迟与大文件或云盘验证仍需单独完成。
