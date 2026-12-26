# 声域视界（VocalScope）系统审查与 Codex 接续开发总交付文档

> **当前进度 · 2026-12-27**　第二阶段本地工具已交付。应用仍为 `v1.6.0-alpha.1`，未发 alpha.2 安装包，未改识别算法。先看[第二阶段报告与复测](docs/phase2.md)、[核听说明](docs/listening-guide.md)。
>
> **接续顺序**　① 查看 `D:\code\datasets\vocal-scope\alpha1` 下是否已有用户的 `核听进度.json` 与最新 `segments-*.json`。如有，用 `attach-review` 核对后跑个人 dev。② 本机尚无 Vocadito、VocalSet 原包。材料可用后按 `roster → 人工复核 → import → check → seal → dev` 执行，不跑 holdout。③ 获得真实 F0 问题证据后再启动离线算法对照。
>
> **已完成**　清理已合并的旧存储分支。核听页与 21 段任务已在 alpha1 目录就绪，尚未替用户标注。已有 513 条历史样本回归与个人观察报告放在相邻 alpha2 目录。24 个文件 142 项单测、网页构建、核听页自动化通过。无正式盲测锁或实体手机结果。
>
> **审计记录**　下文保留 Gemini 2026-12-27 01:06 复核时的基线及建议，任务状态以上述交接为准。
> **文档定位**：本文件为 **零前置上下文（Cold-Start）唯一权威交接入口**。历史 `v1.5.2` / `v1.5.3` / `v1.6.0-alpha.1` 的未提交与审查待办均已全部闭环，新会话以页首接续顺序为准。
> **项目目录**：`D:\code\project\vocal-scope`（单工作树，Android 包名 `com.vocalscope.app`，未推送远端）
> **当前分支**：`feature/v1.6.0-alpha`（第二阶段开发基线 `bd96c40`，稳定主干 `main` = `v1.5.3` `6c85321`，暂不合并或打正式标签）
> **配套档案**：[README.md](README.md)、[VocalScope-v1.5.2-测试报告.md](VocalScope-v1.5.2-测试报告.md)、[VocalScope-v1.5.3-测试报告.md](VocalScope-v1.5.3-测试报告.md)、[VocalScope-v1.6.0-alpha.1-测试报告.md](VocalScope-v1.6.0-alpha.1-测试报告.md)、[docs/alpha-evaluation.md](docs/alpha-evaluation.md)；根目录未跟踪的 `VocalScope-声域视界-项目全景介绍.pdf` **严禁 `git add` 入库**。

---

## 一、最新审查基线（2026-12-27 01:05 现场复测全绿）

### 1.1 已完成里程碑
- **`v1.5.2`（`a9889be`）**：Apple HIG 全站浅色主题 + 统一蓝宝石 Logo + 高对比钢琴键盘（`pianoKeys.ts`）+ 专业模式方案 A 折叠卡片 + 多音高校准防误覆盖/单删撤销/报错保护 + 防工频自锁底噪检测 + 开声切页状态保留。
- **`v1.5.3`（`6c85321`，`main` 稳定版）**：IndexedDB v2 三表架构（`meta / frames / audio`）+ `.vsbackup` 4 MiB 分块校验与 Android SAF `InvalidBlob` 根因修复 + 同源 Web Locks 写互斥 + `PitchRollCanvas` 稳定 `ResizeObserver` / 离线只读 `frames` prop + 独立缓存复盘报告与 Apple 风格 `StoragePanel`。
- **`v1.6.0-alpha.1`（`bd96c40`，`feature/v1.6.0-alpha`）**：
  - 多源歌手隔离防泄露评测框架（`scripts/evaluation/*` + [docs/alpha-evaluation.md](docs/alpha-evaluation.md) 117 行完整协议 + 显式声明 `vite-node@3.2.4`）；
  - 采音诊断（桌面双栏底部全宽折叠摘要，正常 48 kHz 默认收起保证首屏画布 `≥220 px`，`≤16 kHz` 自动展开告警）+ 前台亮屏生命周期 + 断麦先保 WAV 再自清理；
  - Android 预发布版本码映射（`1.6.0-alpha.1 → 1060001`，正式版 `1.6.0 → 1060099`）；API 35 模拟器通过 `v1.5.3 → v1.6.0-alpha.1` 覆盖升级与原声哈希核对，临时模拟器已关闭；
  - 已归档 `releases/VocalScope-v1.6.0-alpha.1-debug.apk`（9,293,782 B）与 `source.zip`。

### 1.2 全量门禁复测结果
| 检查项 | 实测结果（2026-12-27 01:03） |
| :--- | :--- |
| `npm.cmd test` | **22 个测试文件 / 134 条用例全部通过**（1.49s） |
| `npm.cmd run build` | 退出码 **0**（`tsc --noEmit` + `vite build` + `check-wasm.mjs`，单份 14.85 MB WASM，PWA 15 项零重复） |
| `scripts/smoke-capture.cjs` | **PASS**（16 kHz 自动展开、48 kHz 自动收起、亮屏、静音恢复、断麦保 WAV、桌面画布高度 ≥220px、360/390/1440 零溢出） |
| `scripts/smoke-web.cjs` | **PASS**（稳定观察器、共享原声、离线备份恢复、低空间预警、原声抢救与防关页拦截、206 续播） |
| `scripts/smoke-storage.cjs` | **PASS**（同页串行写、错误恢复、双标签页 Web Locks 互斥、v1 迁移与损坏回滚） |

### 1.3 核心瓶颈诊断与轻量清理项
- **当前唯一战略瓶颈**：工程基建已远超「真实数据与真机实测」进度。`D:\code\datasets\vocal-scope\alpha1\` 当前仅有 CCMUSIC 历史复现、1 个合成 G3 自检音和 0/21 已标注的 `个人核听清单.csv`，**尚未接入 Vocadito / VocalSet 等真实公开集，也未做过实体 Android 手机实测**。**在真实多源基线落地前，严禁直接修改线上 `v1.5.1` 声学分类器参数。**
- **清理状态**　已验证 `dfccf42` 在 `main` 历史中，已删除 `feature/storage153`。`tailwind.config.js:24-33` 暗色反色映射表继续留作远期技术债。

---

## 二、不可回退的架构红线与开发规范

1. **开源许可红线**：核心运行时依赖仅限 **MIT / Apache-2.0 / ISC**（React `19.3.1`、TS `5.9.3`、ORT Web `1.31.1`、Vite `7.3.8`、PWA `1.3.0`、Capacitor `7.6.11`、Vitest `3.2.7`、`vite-node` `3.2.4`、`idb` `8.0.4`、`lucide-react` `0.542.0`）。严禁引入 AGPL/GPL 或强耦合 LGPL（`PESTO` 为 LGPL-3.0，暂不采用）；每个外部数据集均须人工核实许可条款与商用/训练边界。
2. **数据隔离与防过拟合红线**：原始音频、逐条标签、清单、盲测锁与核听切片全部存放在 **`D:\code\datasets\vocal-scope\`**（严禁写入 C 盘、严禁入 Git 或打包进 APK）；必须先在 `dev` 调参实验，冻结候选后再一次性运行 `holdout`，严禁看 `holdout` 反调参数。
3. **存储与恢复红线**：原声先以 `durability: 'strict'` 落盘、失败保留临时原声与防关页拦截，再补写曲线；保留 `recordingBackup.ts` 4 MiB 分块复制（防 Android SAF `InvalidBlob`）与 Web Locks + 串行队列；恢复仅增量添加缺失 ID。
4. **推理隔离与单 WASM**：实时流与离线临时 Worker 物理隔离；每次 `npm.cmd run build` 必须通过 `scripts/check-wasm.mjs`。
5. **Android 原生保护**：绝不覆盖 Capacitor `BridgeWebChromeClient`；原生端注销 PWA SW；改原生导出插件必须改 `scripts/WavWriterPlugin.java` 模板；若从 `feature/v1.6.0-alpha`（`1060001`）切回 `main`（`10503`）打热修包，须先核对/还原 `android/app/build.gradle`。

---

## 三、立即执行：阶段 2（`v1.6.0-alpha.2` — 真实公开集基线 + 核听提效工具 + 首批离线实验）

> 基于 `feature/v1.6.0-alpha`（`bd96c40`）继续推进，**本阶段暂不修改线上主分类器参数**，重点打通真实数据标尺与人工核听效率。

### 任务 1　分支微清理（已完成）

### 任务 2　Vocadito 真实清唱 F0 基线（已实现导入，待本地材料）
- **数据源**：[Vocadito](https://zenodo.org/records/5578807)（Zenodo `5578807`，**CC BY 4.0**，40 段多设备含手机清唱 + 专家帧级 F0 标注），取得获准使用的本地材料后解包至 `D:\code\datasets\vocal-scope\vocadito\`（勿入 Git）。
- **实现**：编写可复现的导入脚本（如 `scripts/evaluation/importers/vocadito.ts` + 对应单测），校验许可与选用 F0 参考版本，按歌手严格隔离划分 `dev` 与 `holdout`（同一歌手禁止跨集），生成标准清单。
- **验证与产出**：运行 `npm.cmd run evaluate -- check` → `seal`（妥善单独保存盲测锁）→ **仅运行 `dev`** 输出 VocalScope 史上第一份真实清唱 F0 准确率（`pitchAccuracy`）、±1 八度误差（`octaveError`）、漏检率（`missedRate`）与误报率（`falseAlarm`）基线报告；**保留 `holdout` 锁不动**，待候选算法冻结后统一验证。

### 任务 3　VocalSet 闭元音与唱法统计（已实现，待本地材料）
- **数据源**：[VocalSet](https://zenodo.org/records/1442513)（Zenodo `1442513`，20 歌手、5 元音 `a/e/i/o/u`、17 种唱法），存至 `D:\code\datasets\vocal-scope\vocalset\`。
- **严格遵守边界**：仅通过 `condition`（元音/唱法）做分条件统计观察，**禁止由唱法名推导逐帧真假声真值**。
- **产出**：编写导入脚本并跑出当前 `v1.5.1` 分类器在 5 个元音及典型唱法下的输出分布与待确认率基线，**量化闭元音（`i/u`）偏移到底有多严重**，作为后续 LPC 共振峰补偿立项的客观依据。
- （可选延展）如网络与磁盘充裕，预研 **GTSinger** 中文子集（严守 `CC BY-NC-SA 4.0` 非商用条款，将 `mix / falsetto / breathy` 拆开映射，严禁把未标假声当真声）。

### 任务 4　纯离线「21 段高音快速核听标注工具」（已交付）
- **痛点**：`D:\code\datasets\vocal-scope\alpha1\个人核听清单.csv` 现有 21 段待核听区间（167 帧），手工拖进度条定位极耗时。
- **实现**：编写极简本地辅助脚本 + 纯离线单页 HTML 核听工具（输出切片与结果均保存在 `D:\code\datasets\vocal-scope\alpha1\`，不入 Git）：
  - 自动按每段区间前后各留 `0.8s` 上下文播放（高亮目标核心区间秒段）；
  - 单键点选「声区（胸声 / 混声 / 假声 / 跳过）」「是否气声（是 / 否 / 不确定）」「把握程度」；
  - 一键导出回写标准 `segments` JSON（兼容 `scripts/evaluation/manifest.ts` 格式），仅导出高把握且明确的属性。14 段不超过 80 毫秒，允许跳过，不设五分钟完成要求。

### 任务 5　离线 Viterbi 防八度跳变（待真实基线，暂未启动）
- **前提**：在任务 2 拿到 Vocadito `dev` 真实 F0 基线后开展（若 Vocadito `dev` 暴露明显八度跳变或抖动）。
- **实验要求**：在独立实验脚本中对比「现行 3 帧中值滤波」vs「离线 Viterbi 防八度跳变」，必须同步报告 5 项指标：
  1. ±1 八度误差（`octaveError`）是否下降；
  2. 漏检率（`missedRate`）是否上升；
  3. 真实八度大跳是否被错误抹平；
  4. 滑音/颤音自然度与起音位置偏移；
  5. 额外 CPU 耗时。
- **原则**：只输出实验对照数据与取舍建议，**不跳过 `holdout` 盲测直接改线上算法**。

### 并行（由用户配合提供）
1. 用任务 4 的核听工具完成 21 段个人高音标注；
2. 在实体 Android 手机安装 `releases/VocalScope-v1.6.0-alpha.1-debug.apk`，按 [docs/alpha-evaluation.md](docs/alpha-evaluation.md) 完成「系统录音机干声 vs App 实时录音」多轮对照（跑 `npm.cmd run evaluate -- pair`）、蓝牙 vs 内置麦诊断观察、端到端延迟与大文件/云盘 SAF 实测。

---

## 四、后续阶段路线图（待阶段 2 基线齐全后推进）

- **阶段 3（`v1.6.0` 数据驱动的识别准确率升级，盲测门禁制）**：
  1. 若离线 Viterbi 在 `dev` 证明净收益，再验证并评估接入离线复盘 / 实时模式；
  2. 基于 VocalSet 5 元音数据开展 **LPC 共振峰补偿** A/B/C 实验（原分类器 vs +LPC vs +LPC+时序平滑，含 CPU 实测）；
  3. **声区与气声正交解耦**（将 `breathy` 从互斥 `VocalRegister` 枚举拆为独立维度）+ 基于标注男女中高音实录与真机频谱结果调优补偿系数；
  4. `smoothedNoiseDb` 三方案对照（非对称 / 对称指数 / 短窗中位数+指数）及基于真机延迟决定是否开放低延迟档位；全部候选冻结后一次性跑 `holdout` 终验。
- **阶段 4（`v2.0.0` 端侧轻量智能声区 & 正式产品化）**：
  1. 在数据许可合规前提下，利用本机 **RTX 5070 Ti（PyTorch `cu130` / `sm_120`）** 训练轻量端侧 ONNX 声区模型 + 个人声学特征适配，复用现有 `onnxruntime-web`；
  2. 仅当实体真机多轮受控频谱对比证明 OEM 底层扭曲 WebView 麦克风时，再立项开发原生 Android `AudioRecord(UNPROCESSED)` 插件；
  3. Release Keystore 正式签名发版。

---

## 五、本机环境速查与新会话启动命令

- **全部环境、缓存与数据集统一位于 D 盘（严禁写入 C 盘）**：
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
