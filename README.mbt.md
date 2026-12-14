# loop

Loop 找出 GIF 中画面相似的帧对，帮你把选中的片段制成无限循环动图。

## 快速开始

原生版支持在终端预览动画、复制 GIF 到剪贴板和保存文件。

### 前提条件

已安装 [MoonBit 工具链](https://www.moonbitlang.com/download/)。

### 安装与运行

从 [Mooncakes](https://mooncakes.io/docs/Areo-Joe/loop) 安装 Loop，把 `input.gif` 换成自己的文件路径。

```sh
moon install Areo-Joe/loop/cmd/loop
loop input.gif
```

运行 `loop --help` 查看快捷键和命令行选项。

如果循环时动作有跳跃，可以试试 `loop input.gif --interpolate auto`，也可以用 `--interpolate 3` 指定在接缝处补 3 帧。默认关闭插帧。

## 其他运行方式

### 1. Web

[在浏览器中使用 Loop](https://areo-joe.github.io/loop/)，无需安装。GIF 只在本地处理，不会上传到服务器。

[网页版开发说明和 WASM / JS 性能对比](https://github.com/Areo-Joe/loop/tree/main/web)

### 2. moonx

已安装 MoonBit 的用户可以直接运行 WASM 版，无需单独安装 Loop。支持按序号导出 GIF，终端预览和剪贴板功能需使用原生版。

```sh
moonx Areo-Joe/loop/cmd/loop@latest input.gif
```

## 循环原理

Loop 按播放顺序还原每帧的完整画面，根据像素的 RGB 均方根误差计算相似度。默认列出相似度至少为 90% 的帧对，按帧间隔从大到小排列，保留相邻帧。

导出时保留起始帧，省略匹配帧，让下一轮的起始帧接替它。比如第 2 帧和第 5 帧匹配，导出就会保留第 2、3、4 帧。间隔为 1 时只会得到单帧静图。

## 许可证

[MIT](LICENSE) © 2026 Areo-Joe
