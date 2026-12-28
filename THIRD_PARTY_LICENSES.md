# 第三方开源组件许可说明

声鸢 VocalKite（原声域视界 VocalScope）的主要第三方组件如下。依赖版本以 `package-lock.json` 为准。下方保留主要运行时组件的许可和署名。发布时还应随所分发的二进制保留对应版本的第三方声明。

| 组件与许可原文 | 许可 | 用途 |
|---|---|---|
| [SwiftF0](https://github.com/lars76/swift-f0/blob/main/LICENSE) · Lars Nieradzik | MIT | 本机基频与有声置信度检测模型 `public/models/swiftf0.onnx` |
| [ONNX Runtime Web](https://github.com/microsoft/onnxruntime/blob/main/LICENSE) · [第三方声明](https://github.com/microsoft/onnxruntime/blob/main/ThirdPartyNotices.txt) | MIT | 在本机 Worker 中通过 WebAssembly 运行模型 |
| [React 与 React DOM](https://github.com/facebook/react/blob/main/LICENSE) | MIT | 应用界面 |
| [Capacitor](https://github.com/ionic-team/capacitor/blob/main/LICENSE) | MIT | Android 容器与原生接口 |
| [Workbox](https://github.com/GoogleChrome/workbox/blob/v7/LICENSE) | MIT | PWA 预缓存与更新 |
| [idb](https://github.com/jakearchibald/idb/blob/v8.0.4/LICENSE) | ISC | 本地录音库与事务 |
| [Lucide](https://github.com/lucide-icons/lucide/blob/main/LICENSE) | ISC，源自 Feather 的部分为 MIT | 操作图标 |

## 开发与本地启动工具

- Vite、vite-plugin-pwa、Vitest、Tailwind CSS、PostCSS、Autoprefixer 和 jsdom 使用 MIT 许可。
- [TypeScript](https://github.com/microsoft/TypeScript/blob/main/LICENSE.txt) 与 [qrcode-terminal](https://github.com/gtanner/qrcode-terminal/blob/master/LICENSE) 使用 Apache License 2.0。后者用于本地局域网启动二维码。

## MIT 许可与署名

```text
SwiftF0                     Copyright (c) 2025-2026 Lars Nieradzik
ONNX Runtime                Copyright (c) Microsoft Corporation
React, React DOM            Copyright (c) Meta Platforms, Inc. and affiliates.
Capacitor                   Copyright (c) 2017-present Drifty Co.
Workbox                     Copyright 2018 Google LLC

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```

## idb

```text
ISC License (ISC)
Copyright (c) 2016, Jake Archibald <jaffathecake@gmail.com>

Permission to use, copy, modify, and/or distribute this software for any purpose with or without fee is hereby granted, provided that the above copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.
```

## lucide-react

```text
ISC License

Copyright (c) for portions of Lucide are held by Cole Bemis 2013-2023 as part of Feather (MIT). All other copyright (c) for Lucide are held by Lucide Contributors 2025.

Permission to use, copy, modify, and/or distribute this software for any
purpose with or without fee is hereby granted, provided that the above
copyright notice and this permission notice appear in all copies.

THE SOFTWARE IS PROVIDED "AS IS" AND THE AUTHOR DISCLAIMS ALL WARRANTIES
WITH REGARD TO THIS SOFTWARE INCLUDING ALL IMPLIED WARRANTIES OF
MERCHANTABILITY AND FITNESS. IN NO EVENT SHALL THE AUTHOR BE LIABLE FOR
ANY SPECIAL, DIRECT, INDIRECT, OR CONSEQUENTIAL DAMAGES OR ANY DAMAGES
WHATSOEVER RESULTING FROM LOSS OF USE, DATA OR PROFITS, WHETHER IN AN
ACTION OF CONTRACT, NEGLIGENCE OR OTHER TORTIOUS ACTION, ARISING OUT OF
OR IN CONNECTION WITH THE USE OR PERFORMANCE OF THIS SOFTWARE.

---

The MIT License (MIT) (for portions derived from Feather)

Copyright (c) 2013-2023 Cole Bemis

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
```
