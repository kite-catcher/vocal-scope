# VocalScope 开发交接（历史技术摘录）

此版本仅保留技术说明。安装入口和使用方法见 [README](README.md)。

## 二、不可回退的架构红线与开发规范

1. **开源许可红线**：核心运行时依赖仅限 **MIT / Apache-2.0 / ISC**（React `19.3.1`、TS `5.9.3`、ORT Web `1.31.1`、Vite `7.3.8`、PWA `1.3.0`、Capacitor `7.6.11`、Vitest `3.2.7`、`vite-node` `3.2.4`、`idb` `8.0.4`、`lucide-react` `0.542.0`）。严禁引入 AGPL/GPL 或强耦合 LGPL（`PESTO` 为 LGPL-3.0，暂不采用）；每个外部数据集均须人工核实许可条款与商用/训练边界。
2. **数据隔离与防过拟合红线**：原始音频、逐条标签、清单、盲测锁与核听切片全部存放在 **`外部数据根目录\`**（严禁写入 C 盘、严禁入 Git 或打包进 APK）；必须先在 `dev` 调参实验，冻结候选后再一次性运行 `holdout`，严禁看 `holdout` 反调参数。
3. **存储与恢复红线**：原声先以 `durability: 'strict'` 落盘、失败保留临时原声与防关页拦截，再补写曲线；保留 `recordingBackup.ts` 4 MiB 分块复制（防 Android SAF `InvalidBlob`）与 Web Locks + 串行队列；恢复仅增量添加缺失 ID。
4. **推理隔离与单 WASM**：实时流与离线临时 Worker 物理隔离；每次 `npm.cmd run build` 必须通过 `scripts/check-wasm.mjs`。
5. **Android 原生保护**：绝不覆盖 Capacitor `BridgeWebChromeClient`；原生端注销 PWA SW；改原生导出插件必须改 `scripts/WavWriterPlugin.java` 模板；若从 `feature/v1.6.0-alpha`（`1060001`）切回 `main`（`10503`）打热修包，须先核对/还原 `android/app/build.gradle`。

---
