# v1.6.0-alpha.2 复盘智能弱音补检

目标是升级现有「增强弱声」。仅在用户开启并另存时运行。原声、已检出音高和实时采集保持不变。

1. 在 `src/audio/__tests__` 用真实离线 Worker 对比原增强和补检。覆盖全弱、强弱交替、静音、干扰、进度和帧时间，先确认旧版漏检。
2. 从评测脚本提取共用的增益、掩码和补检条件至 `src/audio/weakRecovery.ts`。保留评测入口。无合适区域跳过，最多一次额外 SwiftF0 推理，不把增益后电平写入存档。
3. 沿 `ArchiveView → audioEngine → pitchWorker` 传递选项，复用另存与共享原声，展示补检量。YIN 保持原增强行为。验证旧档、备份、WAV 和音高完整性。
4. 运行 Vitest、Python 单测、构建和单 WASM 校验。用 Edge Playwright 验证桌面及 360、390 px、采集与存储。核验 APK 版本、签名和内置资源。归档 alpha.2 后再开展双轨。
