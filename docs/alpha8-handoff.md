# 声鸢 VocalKite · alpha.8 阶段交接与跨机接续文档

> - **更新时间**：2026-12-29 · **产品开发分支**：`feature/v1.6-product`
> **2026-12-30 更新**　已升版至 `1.6.0-alpha.8`（`1060008`），补充静音与系统中断叠加的修复。本文后续按 12 月 29 日的候选版记录保留。最新状态、用户试用反馈和未复测范围见 [alpha.8 测试报告](../VocalKite-v1.6.0-alpha.8-测试报告.md)。
> - **说明**：本文为跨电脑/多 AI 协作的完整接续文档（已去除单机绝对路径、账号 ID 与个人密钥信息）；仓库入口总览见 [CODEX_PROJECT_HANDOFF.md](../CODEX_PROJECT_HANDOFF.md)，iPhone PWA 详细验收项见 [2026-12-29-alpha8-apple-pwa.md](superpowers/plans/2026-12-29-alpha8-apple-pwa.md)。

---

## 一、给任意 AI / 新会话的冷启动指引

在新电脑拉取代码并开始接续前，请先确认：

```bash
git clone https://github.com/kite-catcher/vocalkite.git
cd vocalkite
git config user.name "kite-catcher"
git config user.email "83002910+kite-catcher@users.noreply.github.com"
npm ci
```

动手前请依次阅读：
1. [CODEX_PROJECT_HANDOFF.md](../CODEX_PROJECT_HANDOFF.md)（架构总览、R3 冻结说明、代码边界）
2. 本文 `docs/alpha8-handoff.md`（`alpha.7` 之后的完整变更、踩坑记录与下一步待办）
3. [docs/superpowers/plans/2026-12-29-alpha8-apple-pwa.md](superpowers/plans/2026-12-29-alpha8-apple-pwa.md)（iPhone PWA 验收矩阵）

仓库已更名为 `kite-catcher/vocalkite`，默认分支为 `feature/v1.6-product`。已有副本先执行 `git status -sb` 和 `git remote -v`。确认 origin 指向原项目后，可用 `git remote set-url origin https://github.com/kite-catcher/vocalkite.git` 更新 HTTPS 地址。旧研究分支保留独立历史，切换前先保护未提交的工作。

---

## 二、项目速览

- **产品定位**：离线优先的人声实时音高与声区（胸声 / 假声）监测、伴奏跟唱、存档复盘、参考旋律对照与本地备份工具，支持 Web PWA（桌面 / iPhone）与 Capacitor Android 客户端。
- **技术栈**：React 19 + TypeScript 5.9 + Vite 7 + Capacitor 7 + ONNX Runtime Web（`SwiftF0` 单份 WASM，离线运行）+ IndexedDB v2（`vocalscope-db`：`meta` / `frames` / `audio` 三表）+ `vite-plugin-pwa`。
- **核心代码目录**：
  - `src/App.tsx`：全局四页面编排（实时监测、复盘、练习存档、设置/校准）、录音生命周期、中断保护、离线与 PWA 更新控制。
  - `src/audio/`：`audioEngine.ts`（采音与权限错误分类）、`captureStatus.ts`（状态/中断判定）、`workers/pitchWorker.ts`（SwiftF0 + 声学特征）、`dsp/vocalAcoustics.ts` & `registerClassifier.ts`、`weakRecovery.ts`、`melodyComparison.ts`、`loopRange.ts`、`backingPlayer.ts` / `backingSession.ts`。
  - `src/storage/`：`recordingStore.ts`（IndexedDB 持久化与 WAV 导出）、`recordingBackup.ts`（`.vsbackup` 4 MiB 分块编码/解码与恢复）、`profileStore.ts`（个人校准与跨页并发锁）。
  - `src/components/`：`MonitorView.tsx`、`ArchiveView.tsx`、`PitchRollCanvas.tsx`（实时/复盘音高卷帘画布）、`pianoKeys.ts`（琴键密度与可见音域计算）、`StoragePanel.tsx`、`ReferencePanel.tsx`、`MixControls.tsx`。
  - `src/index.css` & `src/glass.css`：浅色液态玻璃样式、手机响应式与安全区规则。
  - `scripts/`：Playwright 冒烟测试脚本（`smoke-web.cjs` / `smoke-review.cjs` / `smoke-capture.cjs` / `smoke-backing.cjs` / `smoke-profile.cjs` / `smoke-apple-pwa.cjs` / `smoke-storage.cjs`）、Android 打包脚本 `build-android.ps1` 与 WASM/预缓存门禁 `check-wasm.mjs`。

---

## 三、自 `alpha.7`（`9f4a74e`）以来的完整变更记录

所有以下提交均已推送至 `origin/feature/v1.6-product`（统一使用匿名作者身份）：

| 顺序 | 提交 SHA | 主题 | 核心改动与涉及文件 |
|---|---|---|---|
| 1 | `5aca36d` | 跨页校准并发修复 | `src/storage/profileStore.ts` 在 `vocalscope-profile-lock` 的 `writer` 表记录 SHA-256 摘要校验；`src/App.tsx` 按声部与控件保留失败草稿；新增 `scripts/smoke-profile.cjs` 与 `src/storage/profileStore.test.ts` 用例，修复双页并发覆盖、连续拖动重绘误判冲突与事务失败重试。原键名与备份格式不变。 |
| 2 | `6c37d1b` | **P0 WebKit 备份恢复修复** | `src/storage/recordingBackup.ts` 的 `decodeBackup` 按 4 MiB 块读取独立 `ArrayBuffer` 重建每条 `frames` / `audio` Blob，并在单块消费完毕后释放 `detached` 缓冲避免双倍内存峰值，拒绝 0 字节空原声块。补齐 `recordingBackup.test.ts`、`recordingStore.test.ts` 边界单测（多原声、共享原声、跨 4 MiB、空块/截断、重复恢复、同 ID 不同音频、写入中止）及 `scripts/smoke-apple-pwa.cjs`（修复前在 Windows WebKit 27.2 复现 `192044 B` 被误读为整份载荷 `322166 B`，修复后 Edge 159 与 WebKit 27.2 双绿）。 |
| 3 | `16be43a` | **P1 iPhone PWA 补齐** | ① `src/storage/recordingStore.ts` 区分导出结果 `ExportOutcome = 'saved' \| 'requested' \| 'canceled'`，`StoragePanel.tsx` / `ArchiveView.tsx` 区分原生已落盘与 Web 端「已请求下载……请到系统「文件」确认保存」，补充存储受限告警、备份边界及浏览器与主屏幕入口数据独立提醒，新增 `export.test.ts`。<br>② `src/audio/audioEngine.ts` 新增 `describeMicError` 细分不安全上下文、接口缺失、拒权、设备占用；`captureStatus.ts` 增加 `contextState`，`src/App.tsx` 补齐 `AudioContext` `interrupted` / `suspended` 与 `visibilitychange hidden` 切后台/锁屏停录保存保护（返回不悄悄续录），补齐 `captureStatus.test.ts` 与 `smoke-capture.cjs`。<br>③ `App.tsx` / `index.css` / `glass.css` 补齐横屏左右安全区、矮横屏、20 px 大字体、浅色提示条高对比度、44 px 触控区、焦点可达及离线未缓存/更新阻塞提示；清理切页残留导出提示横幅防压迫画布。<br>④ 新增 `docs/superpowers/plans/2026-12-29-alpha8-apple-pwa.md` 并扩展 `smoke-apple-pwa.cjs`。 |
| 4 | `f0b82bc` | 交接文档同步 | 同步 `CODEX_PROJECT_HANDOFF.md` 阶段记录。 |
| 5 | `c8b6434` | **手机端音高曲线高度与可视音域优化** | ① `src/components/pianoKeys.ts` & `pianoKeys.test.ts`：降低小屏 `fitLiveKeyboard` 默认密度 `14.5 → 11.2 px/半音`（桌面 `11 px`），默认一眼可见约 24–37 个半音（约 2.3–3+ 个八度）。<br>② `src/components/PitchRollCanvas.tsx`：工具栏新增一键「大画布 / 还原」按钮（`Maximize2`/`Minimize2`，控制 `.roll-shell[data-expanded]`）；小屏「音高-」最大跨度下限提升至 `Math.max(36, height / 6.5)`（至少 3 个八度）；新增双指纵向捏合缩放音高跨度（横向或斜向仍缩放时间轴）。<br>③ `MonitorView.tsx` & `ArchiveView.tsx`：小屏默认画布高度类名提升至 `clamp(420px,56dvh,560px)` / `clamp(420px,56dvh,580px)`。<br>④ `index.css` & `glass.css`：收紧手机顶栏/读数/工具条留白，移除专业模式折叠态 `calc(100dvh - 651px)` 挤压规则；展开态切为 `display: block` + `.roll-stage { flex: none; height: clamp(480px, calc(100dvh - 225px - safe), 840px) }` 且读数单行展示，全视口零底栏遮挡。 |
| 6 | `42026dc` | 交接文档同步 | 同步 `c8b6434` 进展、实测数据与手机布局避坑约束至 `CODEX_PROJECT_HANDOFF.md`。 |
| 7 | `46cf37e` | 仓库卫生清理 | 删除 3 份旧交接文档（`CODEX_HANDOFF_v1.4/1.5/1.5.1.md`）并清理 `README.md` 失效链接；将 `scripts/build-android.ps1` 的本地硬编码路径改为可选环境变量 `VOCALSCOPE_ANDROID_ENV` 与 `VOCALSCOPE_GRADLE_BIN`；删除远端一次性临时分支 `origin/build/v1.6.0-alpha.7`。 |

### 非代码侧已完成状态
- **iPhone PWA HTTPS 预览部署**：已通过 Cloudflare Pages Direct Upload 建立独立静态测试站 `vocalkite-preview`（仅上传 `dist/` 产物与 `THIRD_PARTY_LICENSES.md`，未接入仓库源码），并已将 `c8b6434` 构建部署上线（确认显示 `声鸢 VocalKite`、`SwiftF0 AI` 状态与新版 `大画布` 按钮）。
- **Android 开发版试装包**：已基于 `c8b6434` 用既有本机调试签名构建并验签开发版 APK（`com.vocalscope.app`、`versionCode=1060007`、`versionName=1.6.0-alpha.7`，与 `alpha.6` / `alpha.7` 签名一致，可供 Android 真机原地覆盖升级）。

---

## 四、本轮踩坑与避坑备忘（防止后续重复踩坑）

1. **WebKit IndexedDB `Blob.slice()` 读错载荷**：
   - 在 Windows WebKit 27.2 中，直接把 `.vsbackup` 的 `Blob.slice(...)` 写入 IndexedDB 后，`Blob.size` 虽显示切片长度（`192044 B`），但调用 `arrayBuffer()` 会读回整份备份载荷（`322166 B`）。
   - **严禁回退** `src/storage/recordingBackup.ts` 中的 4 MiB 独立 `ArrayBuffer` 重建逻辑及单块消费后释放 `detached` 缓冲的代码。
2. **导出提示横幅压迫手机底栏（触发 `smoke-web.cjs` 失败）**：
   - 复盘页导出 WAV 会设置 `fileResult`；若切回实时监测页时仍渲染独立顶部 `fileResult` 横幅，会顶出约 48 px 导致 `390×844` 下 `.roll-stage` 底部（818 px）压到 `.bottom-tabs` 顶部（770 px）。
   - 当前在 `App.tsx` 的 `changePage` 中（当 `!fileBusy.current`）清空 `fileResult`，非存档页不常驻顶部 `fileResult` 横幅（仅在 `unsaved` 抢救卡内显示）。后续修改任何顶部提示条必须跑 `smoke-web.cjs`。
3. **手机端 `.roll-shell[data-expanded=true]` 被 `flex: 1` 锁死高度**：
   - `@media (max-width: 540px)` 默认 `.roll-shell` 为 `display: flex; flex-direction: column; height: 100%`，`.roll-stage` 为 `flex: 1`（`flex-basis: 0%`），会压过显式 CSS `height`。
   - 展开态必须保持 `.roll-shell[data-expanded=true] { display: block !important; height: auto !important; }` 与 `.roll-stage { flex: none !important; height: ... !important; }`。
4. **iOS Safari 禁止自签名证书注册 Service Worker**：
   - 局域网自签名 HTTPS（`start-android-lan.bat`）无法在 iPhone 上验证 PWA 离线缓存与主屏幕重开，iPhone 实测必须使用受信任 CA 签发的 HTTPS 源（如 Cloudflare Pages 静态部署）。
   - 打包静态上传 ZIP 时，`index.html` 必须在压缩包根目录（不要多包一层 `dist/` 目录），且单文件小于 25 MiB（当前 `ort-wasm-simd-threaded.wasm` 约 14.85 MB）。
5. **多标签页下 PWA 更新提示观察项**：
   - 部署新版后在已有旧 Service Worker 缓存的主域名打开页面，会正常弹出 `声鸢 VocalKite 有新版本可用` / `立即更新`；但在同时打开另一个旧版同源标签页的情况下，点击 `立即更新` 会停留在 `正在更新…` 直到所有受旧 SW 控制的标签页关闭或重载。后续如真机反馈卡更新，可核查 `src/App.tsx` 与 `vite.config.ts` 中 `updateServiceWorker` / `controllerchange` 多标签切换逻辑。
6. **测试环境注意事项**：
   - Windows 上跑 Playwright WebKit 冒烟时，建议把 `TEMP` / `TMP` 设为短路径（避免 WebKit Cache API 因临时目录路径过长报错）。
   - Vitest jsdom 环境中默认无 `URL.createObjectURL`，单测 mock 应直接赋值并在 `finally` 还原，不要用 `vi.spyOn(URL, 'createObjectURL')`。

---

## 五、已验证基线与复测命令

### 5.1 自动化回归结果（严格按提交记录）

| 验证项 | 验证提交 | 结果 | 关键指标 |
|---|---|---|---|
| `npm test` | `c8b6434`（最新运行时代码） | **38 文件 / 263 项通过** | 含跨页校准、WebKit 备份边界、导出状态、权限中断、琴键密度 |
| `npm run build` | `c8b6434` | **通过** | `tsc --noEmit` + Vite 构建 + `check-wasm.mjs`；16 项预缓存（`15,508.99 KiB`）；单份 WASM |
| `scripts/smoke-apple-pwa.cjs` | `c8b6434` | **Edge 159 + Windows WebKit 27.2 全绿** | 离线重开、320/390/844 及 20 px 大字体无溢出、跨引擎恢复曲线（128,972 B）与原声（192,044 B）字节及哈希一致、导出 WAV 一致 |
| `scripts/smoke-web.cjs` / `smoke-review.cjs` | `c8b6434` | **全部通过** | 含 `390×844` / `360×688` 底栏不遮挡画布断言、弱声补检、参考对照、AB 循环 |
| 手机 5 视口画布高度实测 | `c8b6434` | **全通过，零溢出零遮挡** | 见下表 5.2 |
| Python 评测单测（`scripts/evaluation/test_*.py`） | `16be43a`（后续无相关改动） | **13 / 13 通过** | 需含 NumPy 的 Python 3 解释器 |
| `smoke-capture` / `backing` / `profile` / `storage` | `16be43a`（后续无相关改动） | **全部通过** | 含 `interrupted` + `visibilitychange hidden` 停录保存且返回不续录、伴奏混听、20 轮双页并发、存储迁移回滚 |

### 5.2 手机端音高画布实测像素表（`c8b6434`）

| 视口 | 简洁模式默认高度 | 一键「大画布」展开高度 | 专业模式高度 | 溢出 / 底栏遮挡 |
|---|---|---|---|---|
| `320 × 568` | `218 px` | `480 px` | `420 px` | 无 / 无 |
| `360 × 688` | `218 px`（底 608 ≤ 底栏 614） | `480 px` | `420 px` | 无 / 无 |
| `360 × 800` | `318 px`（底 711 ≤ 底栏 726） | `575 px` | `448 px` | 无 / 无 |
| `390 × 844` | `344 px`（底 755 ≤ 底栏 770） | `619 px` | `473 px` | 无 / 无 |
| `412 × 915` | `415 px`（底 826 ≤ 底栏 841） | `690 px` | `512 px` | 无 / 无 |

### 5.3 跨平台常用验证命令

```bash
# 1. 基础单测与生产构建（仅需 Node 20+/24）
npm test
npm run build

# 2. Python 评测单测（需装有 numpy 的 python）
python -B -m unittest discover -s scripts/evaluation -p "test_*.py"

# 3. 浏览器冒烟（需 Playwright + Chromium/Edge，WebKit 冒烟需 Playwright WebKit）
#    先设环境变量 PLAYWRIGHT_MODULE（若非项目内安装）与 PLAYWRIGHT_CHANNEL=msedge
node scripts/smoke-apple-pwa.cjs
node scripts/smoke-storage.cjs
node scripts/smoke-profile.cjs 20

# 4. 起本地 5189 静态服务（仅服务 dist/ 目录）后依次执行：
#    python -B -m http.server 5189 --bind 127.0.0.1 --directory dist
node scripts/smoke-capture.cjs 5189
node scripts/smoke-web.cjs 5189
node scripts/smoke-review.cjs 5189
node scripts/smoke-backing.cjs 5189
```

Android 调试包构建（Windows PowerShell 7）：按需设置 `$env:VOCALSCOPE_ANDROID_ENV` 与 `$env:VOCALSCOPE_GRADLE_BIN`（或确保 JDK 21、Android SDK 35、Build Tools 在当前环境可见），在仓库根目录执行 `.\scripts\build-android.ps1`。**跨电脑构建若需原地覆盖既有手机上的旧版应用，必须复用原有 `debug.keystore` 调试签名（切勿提交到 Git）。**

---

## 六、升版前的验收清单与可选改进

1. **真机实测与缺陷闭环（最高优先级）**：
   - **iPhone 真机 PWA**：在 Safari 普通页与「添加到主屏幕」双入口完成离线重开、麦克风拒权恢复、两段不同长度清唱、锁屏/切应用/来电/拔耳机中断停录与再录、导出 WAV / `.vsbackup` 落盘到「文件」、跨入口恢复后杀后台重开复盘、灵动岛安全区、VoiceOver 与新版「大画布」/ 纵向捏合缩放验证。凡出现原声丢失、错配、不可播或中断无法再录，优先复现补测再修复。
   - **Android 真机**：覆盖安装验证旧存档与校准保留、验收新版音高画布默认可视音域 / 「大画布」/ 纵向捏合缩放，以及有线 / USB / 蓝牙耳机路由、伴奏同步延迟与断连恢复。
2. **可选评估项（真机闭环并经用户确认后）**：
   - 多标签页 PWA 更新提示卡在 `正在更新…` 的交互优化；
   - 重解析另存继承当前会话混合试听入口（仅同非空 `audioId`、同伴奏对象、同时间原点）；
   - 低端机液态玻璃动效性能评估（无掉帧证据前不降级）；
   - iOS `navigator.share({ files })` 评估（仅直接用户手势内调用，不将已分享当作已落盘）。
3. **`1.6.0-alpha.8` 正式发版收口**：
   - 升级 `package.json` 至 `1.6.0-alpha.8`（Android `versionCode=1060008`、`versionName="1.6.0-alpha.8"`）；
   - 跑通全部单测、构建与冒烟测试，构建同签名 `alpha.8` 调试 APK 并验签；
   - 编写公开版 `VocalKite-v1.6.0-alpha.8-测试报告.md`，更新 `CODEX_PROJECT_HANDOFF.md`，推送 `feature/v1.6-product` 并同步更新静态预览站。

---

## 七、不可破坏红线

1. **历史兼容标识不可改动**：保留 `com.vocalscope.app`、原调试签名、`vocalscope-db` v2 三表、`vocalscope-recording-writer`、`vocalscope-profile-lock`、`vocalscope_profiles_v1`、`vocalscope_settings_v1`、`.vsbackup` 扩展名与 `'VocalScope/1\n'` 文件头。
2. **阶段边界不可跨越**：未经用户明确确认，不实施 Phase 7–8（三轨联调、独立变速变调、分句重唱评分、外放回声消除、进步排名）、不建原生 iOS / TestFlight 工程、不启动 R4、不追查 R3 的 20 次改判、不改动手写声区阈值。
3. **Git 与隐私红线**：
   - 始终在 `feature/v1.6-product` 开发并快进推送，不合并旧默认分支 `feature/v1.6.0-alpha`，不强推或改写已推历史。
   - 提交统一使用匿名身份 `kite-catcher <83002910+kite-catcher@users.noreply.github.com>`。
   - 严禁提交 `.apk` / `.zip` / `.vsbackup` / `debug.keystore` / 个人音频 / 本机绝对路径 / 个人邮箱 / 云平台账号 ID / 设备序列号。
4. **真机安全红线**：不擅自通过 `adb install` 覆盖安装用户实体手机，不卸载或清空旧版应用数据。
5. **验证纪律**：每次改动均须以真实命令重新跑通对应测试与构建再宣称完成；凡修改顶栏、提示横幅或画布容器样式，必须回归 `smoke-web.cjs`。

---

## 八、真机测试反馈记录表（测完直接贴给 AI）

| 检查项 | iPhone（Safari 普通页） | iPhone（主屏幕网页 App） | Android 真机 |
|---|---|---|---|
| 机型 / 系统版本 | | | |
| 首次联网 & 飞行模式断网重开 | | | 不适用（原生 APK） |
| 音高曲线默认高度、可视音域、「大画布」展开与纵向捏合缩放 | | | |
| 麦克风授权 / 拒权恢复 / 两条不同长度清唱 | | | |
| 锁屏 / 切应用 / 来电 / 拔耳机中断自动停录保存 & 再录 | | | |
| 导出 WAV 与 `.vsbackup`（系统「文件」可见与可播） | | | |
| 跨入口恢复（Safari ↔ 主屏幕）、重复跳过、杀后台重开复盘 | | | |
| 有线 / USB / 蓝牙耳机跟唱同步延迟与断连表现 | | | |
| 灵动岛/刘海、横竖屏安全区、大字体与 VoiceOver | | | |
| 同签名覆盖升级与旧存档 / 校准保留 | 不适用 | 不适用 | |
| 异常记录（最短复现步骤、发生次数/总轮次、原声是否保留） | | | |
