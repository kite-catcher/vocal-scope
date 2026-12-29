# 声鸢 VocalKite alpha.8 · iPhone PWA 开发与验收计划

> 按 Superpowers 的 `executing-plans` 逐项实施。先保留失败证据，每项用同一操作复测。下列勾选仅表示对应环境已检查。

**目标**　让 iPhone 用户从 Safari 添加到主屏幕，在本机检测、录音、复盘，并能将录音备份带到另一个入口。首批试用前，必须证明恢复的原声在关闭重开后仍能播放和导出。

**架构**　沿用 React 19、TypeScript 5.9、Vite 7、vite-plugin-pwa、Web Audio、SwiftF0 和 IndexedDB。Web 端继续按提示更新，Android 保留 Capacitor 7 的原生文件写入及更新逻辑。实现依据是 [产品交接](../../../CODEX_PROJECT_HANDOFF.md) 和 alpha.8 已确定的 PWA 范围。

**范围**　主测 iPhone 主屏幕网页 App，Safari 普通标签页独立验收，iPad 先检查布局。暂不创建原生工程或安排 TestFlight。沿用四页、备份 v1、录音库和已获准的校准校验记录。不开云同步，不上传音频，不承诺后台持续录音。版本下限等待真机覆盖后再定。

## 1　P0　恢复后重开，曲线与原声仍须可用

- [x] 为 `scripts/smoke-apple-pwa.cjs` 建立独立用例。全新普通配置、回环地址、合成音频。Edge 在断网状态导入 2 秒 WAV 并导出备份。WebKit 在空库恢复，重复导入，离开后断网重开。比较曲线和原声的实际长度、摘要、复盘和导出内容。
- [x] 在 alpha.7 基线 `9f4a74e` 加本地跨页校准修复的构建复现。Windows WebKit 27.2 首次恢复报告新增 1 条，重复导入跳过 1 条。重开时两个 Blob 的 `size` 仍正确，`arrayBuffer()` 却都返回了以 `VocalScope/1` 开头的备份载荷，曲线 JSON 解析失败。Edge 159 对照通过。
- [x] 在隔离构建验证方向。复用 `src/storage/recordingBackup.ts` 的 `chunkBytes`，解码每段时先按字节范围读取独立缓冲区，核对长度再组成新的 Blob。相同测试通过。候选未写入产品代码，尚无真机结论。

| 2 秒合成数据 | 首次恢复实际字节 | 当前代码重开后 | 隔离候选重开后 |
|---|---:|---:|---:|
| 曲线 | 128,972 | 322,166 | 128,972 |
| WAV | 192,044 | 322,166 | 192,044 |

- [x] 将相同候选应用到隔离源码副本，类型检查及 38 个文件的 255 项 Vitest 通过。另将合成音频扩展到 46 秒，跨 4 MiB 分块。Edge 两次 WAV 预加载中断均验证了相同资源的后续 206 范围响应并播放至末尾。Windows WebKit 重开后读回 3,012,296 字节曲线和 4,416,044 字节 WAV，导出原声与输入逐字节相同。仓库脚本默认执行 2 秒用例。
- [x] 在 `src/storage/recordingBackup.test.ts`、`src/storage/recordingStore.test.ts` 增加两个不同长度原声、多条记录共享同一原声、跨 4 MiB 边界、空块或截断、重复恢复、同 ID 不同音频及写入中止用例。保留浏览器回归，内存模拟库无法覆盖重开后的读取行为。
- [x] 把候选落实到 `decodeBackup` 的内部 `read`，只在解码、完整性校验阶段准备独立曲线和音频，并在消费过每个 4 MiB 块后立即释放 `detached` 缓冲，避免大备份双倍峰值内存。`recordingStore.ts` 保留原子写入、按原声去重和只补缺项逻辑。校验失败或空间不足不能留下部分记录。
- [ ] 核对大备份峰值内存和低空间失败路径（已落地按块释放与 `QuotaExceededError` 回滚单测；真机低内存实测与已有坏档无损恢复策略待另行评估）。不能仅根据大小或恢复条数判定成功。对可疑旧记录保留外部备份及库内原件，不自动删除或覆盖。相同 ID 会被跳过，重复导入不保证修复已有坏档。
- [ ] 运行文末命令，再在 iPhone 的两个入口做跨入口往返。正常重开后曲线可读、备注正确、人声可从头播放到尾、两条导出 WAV 分别与各自原件相同。任何错配或不可恢复都暂停试用。

## 2　P1　让用户知道录音保存在何处

- [x] 检查 `src/storage/recordingStore.ts` 的 `exportBlob`、`triggerDownload` 和 `src/App.tsx` 的 `backup` / `exportTake`。Web 分支返回 `requested` 而不冒充落盘成功，Android 原生返回 `saved` / `canceled`。已在 `src/storage/export.test.ts` 和 `smoke-apple-pwa.cjs` 覆盖发起、取消、失败与再次尝试。
- [x] 在 `src/components/StoragePanel.tsx`、`src/components/ArchiveView.tsx` 和 `src/App.tsx` 区分“已请求下载，请到浏览器下载或「文件」中确认保存”和原生写入结果，并明示 `.vsbackup` 不含伴奏、全局偏好或独立校准档案且未加密，以及浏览器与主屏幕数据独立。保留普通下载；iPhone 真机“文件”App 确认与分享文件另待真机评估。
- [ ] 在空测试库模拟拒写。已在界面补齐存储受限/隐私浏览告警提示，指引保留当前页面、优先导出临时 WAV 或重试、切勿清除网站数据；真机禁用存储与隐私浏览实测待补。
- [ ] 首次使用建议先装主屏幕再录音。Safari 已有录音时保留原入口，先备份，再从图标进入导入，复核后再处理原件。[WebKit 说明](https://webkit.org/blog/14787/webkit-features-in-safari-17-2/)明确添加主屏幕不会复制本地数据库。[网站存储策略](https://webkit.org/blog/14403/updates-to-storage-policy/)也不保证本地数据永久保留。同一入口的两页仍须验证校准合并和冲突保护。

## 3　P1　麦克风、录音中断和四页操作

- [x] 在 `src/audio/audioEngine.ts` 与 `src/audio/__tests__/captureStatus.test.ts` 区分不安全页面（非 HTTPS/localhost）、接口不可用（引导 Safari/Chrome/Edge 与主屏幕）、拒绝授权、设备占用与重新授权恢复提示，去除统一引导安卓安装的文案；真机 HTTPS 顶层页面另测。参见 [麦克风访问条件](https://developer.mozilla.org/en-US/docs/Web/API/MediaDevices/getUserMedia)。
- [x] 在 `src/audio/captureStatus.ts`、`src/audio/audioEngine.ts`、`src/App.tsx`、`src/audio/__tests__/captureStatus.test.ts` 与 `scripts/smoke-capture.cjs` 覆盖 `suspended`、`interrupted`、静音、音轨结束及切入后台/返回前台。音频会话中断或切后台时停播伴奏和试听、保存已录原声并停止采集，返回前台不悄悄续录。
- [ ] 两个入口各测内置麦连续录两条不同长度的清唱，锁屏、切应用、来电、拔耳机或断蓝牙逐项单测。若中断，伴奏和试听应停，已采集部分可保存或导出，返回后能再次录制，旧档不受损。记录实际输入与输出，未测的耳机类型明确标注。
- [ ] 复查 `index.html`、`src/index.css`、`src/glass.css` 的安全区和底部导航（已补齐横屏左右安全区、矮屏适配、提示横幅高对比度与大字体/焦点桌面预检）。刘海或灵动岛、横竖屏、软键盘、大字体、VoiceOver 真机实测待补。

## 4　P1　安装、离线与更新

- [x] 检查 `index.html`、`vite.config.ts`、`src/App.tsx`。已有 Apple 图标、独立窗口、相对启动路径、提示更新和预缓存（16 项），已补齐首次离线未缓存提示，并将伴奏跟唱、启动、校准草稿、导出与保存均纳入更新阻塞条件。桌面两个引擎断网重开均加载 SwiftF0，核对模型、WASM、加载模块和采音脚本长度。320 × 568、390 × 844、844 × 390 及放大字体下四个导航入口、主控可见性与键盘焦点通过检查。
- [ ] 在普通 Safari 打开体验地址，按 [Apple 指引](https://support.apple.com/zh-cn/guide/iphone/iphea86e5236/ios)选择共享、添加到主屏幕，若有“作为网页 App 打开”则开启。从图标首次联网启动，等缓存完整，再开飞行模式关掉页面重开，复测检测、录制、旧档与新档。首次断网或缓存不全时应有明确提示。
- [ ] 在同一测试来源做旧版到候选及回退演练。录制、保存、临时原声、导出或校准草稿存在时不强刷，空闲时用户确认再更新。核对图标入口、缓存版本、模型和 WASM 一致，校准和旧档保留。不通过删库或换域名回滚。
- [ ] 在预览服务器复核首次加载的请求。曾在 Edge 本地冷启动出现 `ERR_CACHE_WRITE_FAILURE`，WASM 重新加载后成功。保留失败请求和控制台检查，检查并发请求、响应类型和缓存头，不把一次重试当作通过。

## 5　试用与放行

- [ ] 本地 P0 通过后，经授权再部署到固定的独立 HTTPS 测试来源。只发布审查过的静态构建和必要许可，排除源码仓库、调试材料、个人文件、私钥、证书和真实录音。核对无音频上传、无意外外连，留存上一个可回退构建。当前没有对外体验链接。
- [ ] 先在一台真实 iPhone 走完整流程，分别记录 Safari 与主屏幕结果。通过后再发小范围链接、二维码和备份提醒，补测其他可用系统版本。iPad 和未测系统单列。Android 继续核验原机升级、签名、旧库和录音，不把 vivo 的 alpha.6 正常反馈算作 alpha.7 结论。

| 实测记录 | Safari | 主屏幕网页 App |
|---|---|---|
| 机型、iOS、构建标识、首次联网和断网重开 | 待测 | 待测 |
| 授权、拒绝后恢复、实时曲线、两条原声与复盘 | 待测 | 待测 |
| 锁屏、切后台、通话、断连、临时 WAV 和再录 | 待测 | 待测 |
| 文件保存、跨入口恢复、重复跳过、重开与逐条核对 | 待测 | 待测 |
| 安全区、键盘、大字体、辅助功能、更新及回退 | 待测 | 待测 |

记录故障时写明最短操作、出现次数与总轮次、原声能否取回。仅用测试素材，不收集设备序列号、个人录音或完整备份。

## 复测入口

在仓库根目录使用现有 Node 和 Playwright 环境。`PLAYWRIGHT_MODULE` 指向已安装模块，`PLAYWRIGHT_CHANNEL` 可选 `msedge`，`PLAYWRIGHT_BROWSERS_PATH` 指向匹配的 WebKit。Windows 选短的临时目录，使用普通临时用户配置。本次非持久 WebKit 配置无法写入 IndexedDB 的 Blob，过长的临时路径还曾导致 Cache API 写盘失败。两项限制独立于上述重开故障。

```powershell
npm.cmd test
if ($LASTEXITCODE) { throw '单元测试失败' }
npm.cmd run build
if ($LASTEXITCODE) { throw '构建或预缓存检查失败' }
node.exe scripts/smoke-apple-pwa.cjs
if ($LASTEXITCODE) { throw '苹果预检失败，检查首次报错与重开前后字节数' }
node.exe scripts/smoke-profile.cjs 20
if ($LASTEXITCODE) { throw '校准回归失败' }
```

P0 修复合入后 `smoke-apple-pwa.cjs` 在 Edge 与 Windows WebKit 均返回 0。之后按产品交接补齐存档、采集、伴奏、复盘、升级和 Android 回归。[Playwright WebKit](https://playwright.dev/docs/browsers#webkit) 是桌面预检环境。本次 Windows 构建未提供麦克风、AudioContext 和 AudioWorklet，WAV 导入分析由 Edge 完成。无法据此确认 iPhone 的真实采音、系统“文件”落盘或中断恢复。
