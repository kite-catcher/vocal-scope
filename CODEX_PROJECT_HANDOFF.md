# VocalScope 开发交接（历史技术摘录）

此版本仅保留技术说明。安装入口和使用方法见 [README](README.md)。

## 6. 代码位置与改动边界

- `src/audio/audioEngine.ts` 管理采集，`src/audio/session.ts` 的 `fileGate` 负责文件门限。`src/audio/workers/pitchWorker.ts` 在离线模式先将输入转至 16 kHz 做 SwiftF0，再在原采样率分析声学特征。降低门限不会改变已经算出的模型置信度。实时和离线临时 Worker 保持隔离。
- `src/audio/dsp/vocalAcoustics.ts` 计算谐波、倒谱、谐噪比。`registerClassifier.ts` 处理倒谱与谐波证据、个人校准、平滑和待确认。`src/audio/types.ts` 定义声区类型与录音格式。修改公共类型前要考虑历史缓存、复盘、备份和导出。
- `scripts/evaluation/runner.ts` 将真实 Worker 接入本地串行评测，SwiftF0 初始化失败就停止。`acoustic_study.py` 在外侧处理样本、卷积和合成干扰，`acousticStudy.ts` 只接收 PCM、预设和实验控制，不接收标签、歌手或测点。`simulation.ts` 是从旧基准移出的相同反射和低通函数。`summarize_acoustics.py` 负责计分。`review-acoustics.ts` 为单文件入口。
- `scripts/evaluation/acousticCandidates.ts` 是本轮唯一的候选逻辑。`reviewRoom` 复核 14 至 32 帧稳定发声段的假声票，检查高频谐波相对两侧间隙的突出度，改票置信最多 0.65。`gainForWeakFile` 对整段弱输入最多增加 24 dB，只改内存副本。`recoverWeak` 检查连续性、音高变化和谐波形状，只补原来未发声的帧。算法没有使用个人校准引用，返回简化统计对象，不能直接写入应用 PitchFrame。
- `src/storage/recordingStore.ts` 和 `recordingBackup.ts` 保持 IndexedDB v2 的 meta、frames、audio 三表，先以严格持久性保存原声，失败保留临时原声和防关页保护。保留 Web Locks 互斥、串行队列、4 MiB 分块备份和只恢复缺失 ID。不要破坏 Android SAF 的 InvalidBlob 修复或覆盖 BridgeWebChromeClient。原生导出改 `scripts/WavWriterPlugin.java` 模板。Android 注销 PWA SW。
- `src/components` 保留浅色界面、高对比琴键、只读复盘曲线、稳定 ResizeObserver。专业模式采音诊断在不高于 16 kHz 时提示。不要借算法试验改界面、误删用户校准或修改存档。
- 项目复用 React 19、TypeScript 5.9、Vite 7、Capacitor 7、ONNX Runtime Web 和 vite-node。精确安装版本查 `package-lock.json`。沿用项目许可限制，新增运行时依赖先核对 MIT、Apache-2.0 或 ISC 兼容性。构建必须通过 `scripts/check-wasm.mjs` 的单份 WASM 与预缓存检查。
