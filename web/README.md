# [Loop 网页版](https://areo-joe.github.io/loop/)

Solid 2.0 负责页面交互。Web Worker 加载 MoonBit 编译的 WebAssembly，调用与 CLI 相同的 `analyze_gif` 和 `LoopAnalysis::export_gif`。预览和下载使用同一个 GIF Blob。切换文件或修改筛选条件时，页面终止旧 Worker 并释放预览地址。用户的文件和计算结果留在浏览器中。

匹配默认使用 90% 相似度，按帧间隔从大到小排序，保留相邻帧。裁剪时包含起始帧，不包含匹配帧。间隔为 1 会得到单帧静图。

网页版限制输入文件最大 64 MiB、最多 1000 帧，画布宽 × 高 × 帧数不超过 67,108,864。解码器还会检查各帧存储的像素总量。较大的动图可以尝试[命令行版](../README.mbt.md)。

## 开发与测试

安装 MoonBit 工具链和 Node.js 24，在仓库根目录运行以下命令。

```sh
moon update
cd web
npm ci
npm run dev
```

`npm run dev` 与 `npm run build` 都会编译 WASM 并生成像素画示例。修改 MoonBit 代码后需重新执行。生产构建输出到 `web/dist/`。推送到 `main` 时，GitHub Actions 会构建、运行浏览器测试并部署到 GitHub Pages。

在 `web/` 运行以下命令可以复现性能测试、构建和浏览器测试。

```sh
npx playwright install --only-shell chromium
npm run bench
npm run build
npm test
```

设置 `LOOP_URL=https://areo-joe.github.io/loop/` 后运行 `npm test` 可验证线上版本。测试使用合成动图和内置示例。

## WASM 与 JS 基准

在 macOS arm64、Chromium 145.0.7632.6、MoonBit CLI 0.1.20261207 下，用同一份 MoonBit 源码分别构建两个 release 版本。三组输入分别是移动的小图形、滚动背景和整帧变化的色块。每组预热 2 轮，再交替顺序运行 7 轮。逐轮比对所有候选字段和首个片段的完整 GIF 字节，结果一致。

| 尺寸与帧数 | 后端 | 匹配 (ms) | 导出 (ms) | 总耗时 (ms) |
| --- | --- | ---: | ---: | ---: |
| 128 × 96，30 帧 | JS | 14.2 | 15.2 | 28.7 |
| | WASM | 4.0 | 5.6 | 9.6 |
| 320 × 240，48 帧 | JS | 128.3 | 149.3 | 277.6 |
| | WASM | 40.3 | 57.9 | 98.1 |
| 480 × 320，60 帧 | JS | 319.9 | 671.8 | 979.9 |
| | WASM | 95.5 | 260.0 | 355.9 |

各列独立取中位数。匹配包括复制输入、解码和查找帧对。导出包括编码首个片段和复制结果。计时不含网络、模块初始化和界面渲染。三组测试中 JS 总耗时是 WASM 的 2.75–2.99 倍，因此页面只加载 WASM 版引擎。实际耗时取决于设备、帧数和画面内容。
