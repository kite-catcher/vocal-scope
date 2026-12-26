# VocalScope 开发交接（历史技术摘录）

此版本仅保留技术说明。安装入口和使用方法见 [README](README.md)。

## 三、不可回退的架构红线与开发规范

1. **开源许可红线**：核心运行时依赖仅限 **MIT / Apache-2.0 / ISC**（React `19.3.1`、TS `5.9.3`、ORT Web `1.31.1`、Vite `7.3.8`、PWA `1.3.0`、Capacitor `7.6.11`、Vitest `3.2.7`、`idb` `8.0.4`、`lucide-react` `0.542.0`）。严禁引入 AGPL/GPL 或强耦合 LGPL（`PESTO` 为 LGPL-3.0，暂不采用）；所有外部数据集的许可与商用边界须逐条在清单中人工核实，不可想当然用于商用训练。
2. **存储与恢复红线**：原声先以 `durability: 'strict'` 落盘、失败保留临时原声与防关页拦截，再补写曲线；保留 `recordingBackup.ts` 的 4 MiB 分块复制（防 Android SAF `InvalidBlob`）与 Web Locks + 串行队列；恢复仅增量添加缺失 ID，不覆盖目标设备已有备注、全局偏好或独立校准档案。
3. **推理隔离与单 WASM**：实时流与离线临时 Worker 物理隔离；每次 `npm.cmd run build` 必须通过 `scripts/check-wasm.mjs`。
4. **Android 原生保护**：绝不覆盖 Capacitor `BridgeWebChromeClient`；原生端注销 PWA SW；改原生导出插件必须改 `scripts/WavWriterPlugin.java` 模板；注意 `patch-android-manifest.mjs` 会拒绝本地 `gradle` 版本号降级，若从 `feature/v1.6.0-alpha`（`1060001`）切回 `main`（`10503`）打热修包须先核对/还原 `android/app/build.gradle`。
5. **工程与算法解耦**：`v1.6.0-alpha.1` **严格保持 `v1.5.1` 推理、声区判定和评分参数不变**；所有 UI 变更须保证可见性、对比度、触控命中与 Apple HIG 一致性（参考 `StoragePanel.tsx` / `MonitorView.tsx`），不向普通用户暴露 `IndexedDB` 等底层名词。

---
