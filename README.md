# GameBox 0.2.2

[下载 Windows 版 GameBox.exe](https://github.com/zhanglegezhang/GameBox/releases/download/v0.2.2/GameBox.exe)

在 Windows 桌面双击根目录的 `GameBox.exe` 进入游戏库。选择《苏联解体》试玩果冻方块，或选择《俄罗斯方块》进入经典版。也可以用 `GameBox.exe --play jelly` 或 `GameBox.exe --play tetris` 直接启动游戏。运行需要 WebView2。

游戏库支持搜索、收藏和导入含 `index.html` 的游戏文件夹。收藏、设置和游戏记录保存在 `%APPDATA%\com.zhang.gamebox\library.json`，导入的游戏保存在同目录的 `games` 中。旧版记录可直接读取。

《苏联解体》0.4.2 调整了增减行道具的结算。同时消除多行时，把这些行上的增行和减行道具合为一批，先抵消，再按差额增减。差额为零时，棋盘不额外增减。例如 +2 和 −3 同时触发，只需再消 1 行。同一次爆炸波及的增减行道具也合为一批。后续由补充道具填满的每一行，都单独结算。

![果冻方块实机画面，棋盘底部的半透明 +1 标出道具落点](tools/ghost-powerup-live.png)

## 修改源码

| 位置 | 内容 |
| --- | --- |
| `ui/index.html`、`styles.css`、`app.js`、`api.js` | 大厅、游戏库和桌面窗口通信 |
| `ui/games/jelly/logic.js` | 棋盘规则、道具概率、坍塌和幽灵落点 |
| `ui/games/jelly/game.js` | 对局状态、动画时序、输入和游戏循环 |
| `ui/games/jelly/render.js`、`audio.js` | Canvas 绘制和 Web Audio 合成音效 |
| `ui/games/jelly/index.html`、`style.css` | 棋盘、预览、规则和暂停面板 |
| `src-tauri/src/main.rs` | Windows 外壳、资源协议、导入和存储 |

原版封面、横幅、应用图标及合成音效均包含在工程内。果冻版的半透明道具图标显示坍塌后的实际落点。达到棋盘道具数量上限时，落点只显示方块轮廓。

## 构建

在项目根目录运行 `build.bat`。脚本按 Cargo.lock 编译，前端和素材一起嵌入根目录的 `GameBox.exe`。若已有游戏窗口占用该文件，先正常关闭窗口，再运行脚本。

发布使用 `stable-x86_64-pc-windows-msvc`，将官方 WebView2 加载器静态链接进 exe。迁移到其他电脑时，安装 Rust MSVC 稳定版、Visual Studio 的 x64 C++ 生成工具和 Windows SDK。本机的构建脚本会自动使用项目内的 `.build-tools/msvc` 与系统 Windows SDK。

## 验证

在项目根目录运行四套游戏检查和一套桌面外壳单元测试。本机使用 Node 24 和 Edge。冒烟测试会查找已安装的 Edge 或 Chrome，也支持用 `GAMEBOX_BROWSER` 指定浏览器路径。

```powershell
node tools/test_pw.js
node tools/smoke_test.js
node tools/prob_1m.js
node tools/prob_matrix.js
.\build.bat -TestNative
```

道具图形可在 `tools/pw-visual.html` 核对，规则文字和排版可在 `tools/rules-preview.html` 核对。
