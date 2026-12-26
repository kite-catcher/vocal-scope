# 第三方开源组件许可说明

本项目集成了以下开源组件与模型：

1. **SwiftF0** (`https://github.com/lars76/swift-f0`)
   - 作者：Lars Nieradzik
   - 协议：MIT License
   - 用途：本地端侧轻量神经网络基频（F0）与有声置信度检测模型 (`public/models/swiftf0.onnx`)。

2. **ONNX Runtime Web** (`onnxruntime-web`)
   - 协议：MIT License
   - 用途：在浏览器 WebAssembly Worker 中运行 SwiftF0 ONNX 模型，所有音频数据全程在本地处理，不上传服务器。

3. **React / Vite / Tailwind CSS / Lucide Icons / idb / Capacitor**
   - 协议：MIT License
