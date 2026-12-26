# VocalScope 开发交接（历史技术摘录）

此版本仅保留技术说明。安装入口和使用方法见 [README](README.md)。

## 三、UI 规范与自动化测试防破坏契约（`v1.5.3` 接线必守）

Codex 后续在 `ArchiveView.tsx`、`App.tsx` 等处接入 `v1.5.3` 存储/备份 UI 时，请严格遵守以下约定，避免视觉回退或触发测试失败：

1. **视觉控件复用约定**：
   - 新增开关一律用 `<button type="button" role="switch" aria-checked={...} className="ios-switch ios-switch-sm">`（禁止回退原生 Checkbox）；
   - 新增 `<select>` 与 `<input type="range">` 放在 `.app-main` 内即自动继承 Apple 细箭头下拉与细轨白钮滑块样式；
   - 新增存储空间/备份恢复区域放在 `ArchiveView` 列表页导入条下方或顶部双卡布局中，使用 `rounded-2xl border border-border bg-card`、浅蓝 Tinted 胶囊（`bg-[#e7f1ff] text-[#0058c4]`）与克制预警条，严禁引入玫红/荧光绿大色块或向用户暴露 `IndexedDB` 字样。
2. **关键 E2E / 单测 DOM 契约（禁止破坏）**：
   - `scripts/smoke-web.cjs` 依赖：
     - 录音列表卡片内 `<h3>{rec.title}</h3>` 的祖父级容器（`.locator('..').locator('..')`）必须同时包含精确名称按钮 `逐帧复盘`；
     - 复盘详情内 `<h2>{activeRec.title}</h2>` 的直接父容器内文本必须包含 `稳定音域 <Low> – <High>`；
     - 按钮精确名称保持不变：`录制当前练唱`、`停止并保存录音`、`清空音高曲线`、`重置音域`、`停止检测`、`存档与复盘`、`逐帧复盘`、`返回列表`、`播放录音`、`导出 WAV`、`导出 CSV`、`实时检测`、`专业模式`、`返回简洁模式`、`校准与音域`、`开声练习`、`重解析并另存`（`重解析并另存` 需在进入详情页后直接可见可点，勿藏入默认折叠面板）；
     - `PitchRollCanvas` 白键 `fillText` 的 X 坐标保持 `PIANO_WIDTH - 7 = 52`。
   - `CalibrationView.test.tsx` 依赖：核心步骤 2、3 必须默认展开可见（`2. 舒适真声采集`、`3. 轻柔假声采集`），`[aria-label="个人声学参考"]` 与 `input[aria-label="真假声判定微调"]` 保持不变。

---


## 五、不可回退的架构红线与开源许可边界

1. **开源许可红线**：核心依赖仅限 **MIT / Apache-2.0 / ISC**（当前实际安装：React `19.3.1`、TS `5.9.3`、ORT Web `1.31.1`、Vite `7.3.8`、PWA `1.3.0`、Capacitor `7.6.11`、Vitest `3.2.7`、`idb` `8.0.4`、`lucide-react` `0.542.0`）。严禁引入 AGPL/GPL 或强耦合 LGPL（注：`PESTO` 为 LGPL-3.0，暂不采用）。
2. **原声优先严格持久化与抢救**：`finishRecording()` → `persistTake()` 必须先以 `durability: 'strict'` 落盘原声 WAV，失败保留 `unsaved` 临时原声与防关页拦截，再离线生成曲线；时长以真实采样为准。
3. **实时与离线推理物理隔离**：离线分析走串行队列 + 独立临时 Worker（完结 `terminate()`），不与实时流共用 `ort.InferenceSession`。
4. **单份 WASM 与离线清单零重复**：每次构建必须通过 `scripts/check-wasm.mjs`。
5. **开声练习零串扰**：`inGuide()` 屏蔽钢琴示范帧进入 `StableRange`。
6. **Android 原生能力保护**：绝不覆盖 Capacitor `BridgeWebChromeClient`；原生端注销 PWA SW；改原生插件必须改 `scripts/WavWriterPlugin.java` 模板。
7. **工程与算法改动解耦**：`v1.5.2` 与 `v1.5.3` **严格冻结 `v1.5.1` 声学核心算法不变**。

---
