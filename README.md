# GameBox 0.3.0

[下载 Windows 版 GameBox 0.3.0](https://github.com/zhanglegezhang/GameBox/releases/download/v0.3.0/GameBox.exe) · [查看版本说明](https://github.com/zhanglegezhang/GameBox/releases/tag/v0.3.0)

在 Windows 桌面双击根目录的 `GameBox.exe` 进入游戏库。选择《波兰铁拳》进入华沙旧厂区单人闯关，或选择《苏联解体》《俄罗斯方块》游玩方块游戏。也可以用 `GameBox.exe --play ironfist`、`GameBox.exe --play jelly` 或 `GameBox.exe --play tetris` 直接启动游戏。运行需要 WebView2。

游戏库支持搜索、收藏和导入含 `index.html` 的游戏文件夹。收藏、设置和游戏记录保存在 `%APPDATA%\com.zhang.gamebox\library.json`，导入的游戏保存在同目录的 `games` 中。旧版记录可直接读取。

《波兰铁拳》用 A/D 移动，S 趴下，空格跳跃，J/K 轻重击，L 格挡，Esc 暂停。空中轻击命中后接重击可打出空中连击。战败可从当前区域入口满体力重试，退出后从第一关开头重新挑战。

外街前段可拾取长棍，西装混混掉落手枪，装配车间入口有消防斧。空手靠近自动装备，持武器时按 E 与地上的武器交换。J 随站立、趴下和跳跃改变攻击，K 分别使出棒击大地、换弹或旋风斧。手枪每匣 30 发，共 3 匣，换弹完成时丢弃旧匣余弹。武器和余弹随角色进入下一区，重试恢复到该区入口时的装备。

长棍站立按 J 跨步前捅，趴下和跳起时各有对应棍击，比第一拳多打一个身位。地面按 K 小跳前移，空中按 K 顺势下落。脚先落地，棍梢砸到地面时结算一次伤害，向前比第一拳多打两个身位，脚后也有小范围震动。旋风斧可以在地面或空中转一整圈，两侧各覆盖普通棍击的距离。

《苏联解体》和《俄罗斯方块》分别自动保留一局。返回游戏库或关闭窗口会保存当前进度。程序意外退出后，重新打开同一款游戏，选择「继续上局」，倒数三秒后从最近写入的进度继续。游戏结束或确认重新开始时清除该局。存档和备用副本保存在应用数据目录的 `checkpoints` 文件夹。

《苏联解体》0.4.3 修正了补充道具在棋盘移动后的落点。同批触发的增行和减行道具先抵消，再按差额改变棋盘。补充会跟到原目标行的新位置。若目标行被移除，就顺延到它下方最近的保留行。下方没有保留的原行时，本次补充结束。

《苏联解体》0.9.0 加入了八戒的九齿钉耙与钢盔，基础出现率暂设为 10%。同套两格都被消除后，八戒随机上撩或下劈。悟空的基础出现率为 0.1%，挥棒方向左右各半。第三条非空行超过 6 个实格时，向左挥从左端隔格选取，向右挥从右端隔格选取。

0.9.2 起，八戒每一耙都清除当前最高列和较高的相邻列。列高取最上方实格的位置。并列最高时随机选一列，左右邻列同高时随机选一侧。连击按剩余方块重新选列，棋盘清空就收招。

同时消除的多行合为一批，同一次爆炸波及的道具也合为一批。例如 +2 和 −3 同时触发，只需再消 1 行。后续由补充道具填满的每一行，都单独结算。

![解体方块实机画面，棋盘底部的半透明 +1 标出道具落点](tools/ghost-powerup-live.png)

## 修改源码

| 位置 | 内容 |
| --- | --- |
| `ui/index.html`、`styles.css`、`app.js`、`api.js` | 大厅、游戏库和桌面窗口通信 |
| `ui/games/jelly/logic.js` | 棋盘规则、道具概率、坍塌和幽灵落点 |
| `ui/games/jelly/game.js` | 对局状态、动画时序、输入和游戏循环 |
| `ui/games/jelly/render.js`、`audio.js` | Canvas 绘制和 Web Audio 合成音效 |
| `ui/games/jelly/index.html`、`style.css` | 棋盘、预览、规则和暂停面板 |
| `ui/games/ironfist/` | 《波兰铁拳》的三区地形、格斗逻辑、像素绘制与声音 |
| `src-tauri/src/main.rs` | Windows 外壳、资源协议、导入和存储 |

原版封面、横幅、应用图标及合成音效均包含在工程内。《苏联解体》0.6.0 的幽灵图标显示道具坍塌后的实际落点。棋盘不足 10 行且三个道具名额已满时，连续 30 块没有新道具落盘，下一块必带道具。落地时将位置最低的旧道具格变为普通格，同一行取最左侧。续玩会接着上次的落盘次数计数。

## 构建

在项目根目录运行 `build.bat`。脚本按 Cargo.lock 编译，前端和素材一起嵌入根目录的 `GameBox.exe`。若已有游戏窗口占用该文件，先正常关闭窗口，再运行脚本。

发布使用 `stable-x86_64-pc-windows-msvc`，将官方 WebView2 加载器静态链接进 exe。迁移到其他电脑时，安装 Rust MSVC 稳定版、Visual Studio 的 x64 C++ 生成工具和 Windows SDK。本机的构建脚本会自动使用项目内的 `.build-tools/msvc` 与系统 Windows SDK。

## 验证

在项目根目录运行以下命令。本机使用 Node 24 和 Edge。冒烟测试会查找已安装的 Edge 或 Chrome，也支持用 `GAMEBOX_BROWSER` 指定浏览器路径。

```powershell
node --test tools/ironfist-test.js
node tools/test_pw.js
node tools/smoke_test.js
node tools/prob_1m.js
node tools/prob_matrix.js
node tools/jelly-resume-test.js
node --test tools/session-bridge-test.js tools/tetris-resume-test.js
.\build.bat -TestNative
```

Windows 实机自测使用最新源码打包的根目录 `GameBox.exe`。先运行 `build.bat`，再运行 `node tools/resume-desktop-test.js` 验证强制结束进程后的续玩。测试使用独立的数据目录，并核对成品的 SHA-256、内嵌的构建指纹与正在运行的游戏资源。单独检查现有成品可运行 `build.bat -VerifyRelease`。源码改动后需要重新打包并复测。

道具图形可在 `tools/pw-visual.html` 核对，规则文字和排版可在 `tools/rules-preview.html` 核对。
