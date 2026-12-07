# MiniMax娘 · MiniMax Code 独立桌面宠 (MiniMax Desktop Pet)

> 🎨 随 **`MiniMax Code`** 协同工作的透明独立 Electron 桌面伴侣。内置双形态 Q 版外观（含 **MiniMax 官方认证章鱼娘形象**），支持 Coding 状态自动联动演出、5 小时 / 周额度实时监控，以及上下文 Token、输出速率、缓存命中率与压缩次数全维度遥测面板。

---

## 📦 快速下载 (Release v0.2.0)

> 💡 **解压与运行包下载**：请前往本仓库 **[Releases v0.2.0 页面](https://github.com/Ancientandmodern/minimax-desktop-pet/releases/tag/v0.2.0)** 获取成品压缩包：
>
> - 🚀 **[点击直接下载：MiniMax娘_独立桌面版_v0.2.0.zip (约 18.0 MB)](https://github.com/Ancientandmodern/minimax-desktop-pet/releases/download/v0.2.0/MiniMax_Desktop_Pet_Standalone_v0.2.0.zip)**
>
> *(注：该压缩包为精简分发包，**不含**约 334 MB 的 `node_modules` 依赖目录。解压后首次双击 `启动 MiniMax 桌宠.cmd` 时，若本机已安装 Node.js / npm，脚本会自动执行 `npm install` 拉取 Electron 运行环境并启动。)*

---

## 🎭 双形态皮肤与角色设定（支持运行期热切换）

可在设置面板的「**外观皮肤**」下拉框中随时无缝切换两套皮肤，**不打断当前正在播放的动画与状态机**；同时支持上传自定义图片（`PNG` / `WebP` / `JPG` / `JPEG`）并一键恢复默认：

1. **🐚 经典海螺版（元气珊瑚 / `coral`）**
   - 珊瑚粉橘色微卷短发，头戴饰有粉色蝴蝶结与 MiniMax 声波徽标的白色贝雷帽；
   - 左手托举橙色海螺配海螺耳坠，斜挎带场记板的创作包，腰间挂着带防风毛套的专业录音机，展现音频与视频多模态灵感。
   - **专属闲置场景**：`🐚 海螺听海`、`🎙️ 采风打拍`、`✨ 海螺彩蛋`。
2. **🐙 M4 章鱼风衣版（章鱼娘 · `m4` · MiniMax 官方认证形象）**
   - 白色贝雷帽配黑白格纹帽檐，帽顶趴着与角色**同步眨眼、联动互动**的可爱小红章鱼；
   - 珊瑚至草莓玫粉渐变短发配元气小虎牙，身着带吸盘细节的珊瑚红触手风衣，腰间悬吊胶囊麦克风与迷你场记板挂饰；
   - **专属闲置场景与台词**：`🐙 抱抱章鱼`、`🎙️ 麦霸飙歌`、`✨ 章鱼捣蛋`，以及专属傲娇 & M4 彩蛋内置台词库。

> ✨ **眨眼体素静止修正**：两套 320px 动画图集（`3840×3200` / 15 个片段）均在图集层针对眼部像素区域（M4 版同时覆盖帽顶小红章鱼双眼与角色双眼）做了像素级对齐与静止修正，眨眼瞬间身体完全零位移、零泛色。

---

## 🚀 启动与自启配置

### Windows
- **直接启动**：双击 **`启动 MiniMax 桌宠.cmd`**。
  - 若已有 `node_modules\electron\dist\electron.exe` 则直接秒开；
  - 启动后会自动检测并附着到 `MiniMax Code` 主窗口右下角（作为 Windows Owner 窗口置顶跟随）；若未开启宿主窗口，则独立停留在桌面供自由拖拽。
- **随 MiniMax Code 自动启动（可选，默认关闭）**：
  - 双击 **`配置随 MiniMax Code 自启.cmd`** 选择 `[1] 开启` 或 `[2] 关闭`，也可直接在右侧面板「演出与设置」中点击开关控制；
  - 启用后会通过无黑框静默 VBS/PowerShell 守望脚本（`scripts/watch-mcode.vbs`）后台守望 `MiniMax Code` 主窗口，打开宿主时自动拉起桌宠，并在需要时自动退出（支持「MiniMax Code 关闭时退出」开关）。
  - 仅在用户主动开启时写入当前用户注册表 `HKCU\Software\Microsoft\Windows\CurrentVersion\Run`。

### macOS / Linux（源码运行）
```bash
npm install
npm start
```
非 Windows 平台会自动以跨平台独立悬浮置顶 + 四边吸附模式运行。

---

## 🖱️ 交互与动画演出

### 鼠标交互
| 操作 | 反馈与效果 |
| --- | --- |
| **左键单击桌宠** | 触发轻戳害羞反应，随后按三段式循环弹出气泡（`① 台词 → ② 换一句 → ③ 收起 → 循环`；若开启「单击先显示指标」，首段展示遥测摘要） |
| **左键长按 `0.22s`** | 拎起后衣领悬空晃荡（晕眩眼 + 单摆摆荡） |
| **左键拖拽** | 自由移动位置（暂停宿主窗口跟随） |
| **5 秒内连点 3 下** | 触发「💢 小生气」互动反应 |
| **右键单击桌宠** | 打开完整控制面板（默认进入「遥测详情」页签；若窗体贴边将自动滑入可视工作区） |
| **右键单击空白处** | 无菜单（区域命中穿透，不误触也不遮挡宿主窗口交互） |

### 会话联动演出
- **Coding 工作态**：检测到 `MiniMax Code` 开始工作轮次时自动切换为「**🎬 导演开机**」（双墨镜 + 场记板 / M4 全息面板）；
- **等待确认**：当会话出现 `waiting_for_user` 时自动弹出「等你拍板啦~」警示气泡提醒；
- **杀青收工**：轮次完成时触发「**🎉 杀青欢呼**」动作，默认播报本轮增量（`+Token` 与 `+工具调用数`）；取消或失败则平滑退场回到待机。

---

## 📊 面板监控与功能明细

### 1. 额度监控条（「遥测详情」顶部）
- 实时展示 **5 小时窗口**与**周窗口**剩余百分比进度条（剩余 $\le 20\%$ 自动转为橙色警示，鼠标悬停可查看已用比例及重置倒计时）。
- **数据源优先级**：
  1. 若在「演出与设置」填写了 API Key 或配置了环境变量 `MINIMAX_API_KEY`，优先请求主推接口 `GET https://api.minimaxi.com/v1/token_plan/remains`；
  2. 留空时自动读取 `MiniMax Code` 本地 OAuth 凭据（`~/.minimax/auth/prod/cn/mcode-public/auth.json`）请求备用接口 `GET https://api.minimaxi.com/v1/api/openplatform/coding_plan/remains`。
- 面板打开时自动拉取，之后每 5 分钟自动刷新，也可手动点击 `↻ 刷新`。

### 2. 会话实时遥测与压缩次数
- **会话流式解析**：增量流式读取 `~/.minimax/v2/sessions/.../messages.jsonl`（自动跳过超大媒体 `content` 字段），展示当前**模型**、**上下文 Token 长度**、**轮次 / 步数**、**输出速度 (`tok/s`)**、**缓存命中率**、**工具调用计数**、**最近工具**、**已加载技能列表**及**会话状态**。
- **上下文压缩次数**：读取 `~/.minimax/v2/observability/logs/runtime-*.log` 中的 `context_compaction*` 事件并按 `attempt_id` 严格去重计数（避免同一压缩流程的多条事件造成重复统计）；若本地 SQLite（`runtime-state.sqlite`）存在相关表则优先读取。

### 3. 演出、外观与自定义台词
- 支持调节**桌宠大小**（`120–360px`）、**不透明度**（`35–100%`）、**气泡缩放**（`65–160%`）、**气泡字号**（`75–160%`）以及**自动收起时长**；
- 在「**台词**」页签支持增删自定义台词（最多 60 条），支持实时占位符替换：
  `{model}` `{ctx}` `{turns}` `{steps}` `{tools}` `{tps}` `{cache}` `{last_tool}`；
- 偏好配置与自定义形象均保存于 Electron `userData` 目录（Windows 下为 `%APPDATA%\mcode-companion\`），程序更新不丢失配置。

---

## 🗂️ 仓库目录结构

```text
minimax-desktop-pet/
├── assets/
│   ├── atlas_320.png               # 经典海螺版图集 (3840×3200, 320px/格, 119 有效格)
│   ├── atlas.json                  # 经典海螺版状态机与 15 片段帧表
│   ├── atlas_m4_320.png            # M4 章鱼风衣版图集 (3840×3200, 320px/格, 120 有效格)
│   └── atlas_m4.json               # M4 章鱼风衣版状态机与 15 片段帧表
├── scripts/
│   ├── get-host-window.ps1         # 探测 MiniMax Code 主窗口位置与存活状态
│   ├── set-window-owner.ps1        # Windows Win32 SetWindowLongPtr 置顶宿主关联
│   ├── watch-mcode.ps1             # 宿主进程后台守望脚本
│   └── watch-mcode.vbs             # 无窗口静默启动守望器的 VBS 包装器
├── tests/
│   ├── monitor.test.cjs            # 会话日志监控单元测试
│   ├── quota.test.cjs              # 额度接口与回退逻辑单元测试
│   └── runtime.test.cjs            # 双皮肤图集与状态机校验测试
├── main.cjs                        # Electron 主进程（透明窗口、IPC、宿主跟踪、自启注册表）
├── preload.cjs                     # 安全上下文桥接脚本 (contextBridge)
├── renderer.js                     # 渲染进程（交互状态机、气泡定位、遥测/设置面板 UI）
├── pet.js                          # 图集播放器、动画状态机、命中测试与皮肤热切换引擎
├── session-monitor.cjs             # MiniMax Code 会话流式解析与指标统计模块
├── quota.cjs                       # 5 小时 / 周额度拉取与凭据解析模块
├── compaction.cjs                  # runtime 日志上下文压缩 attempt_id 去重计数模块
├── index.html                      # 桌宠视窗与三页签控制面板 HTML
├── styles.css                      # 面板、进度条与气泡样式表
├── package.json                    # 项目元信息与运行/校验脚本
├── package-lock.json               # 依赖锁文件
├── 启动 MiniMax 桌宠.cmd            # Windows 一键启动脚本
└── 配置随 MiniMax Code 自启.cmd     # Windows 随宿主自启安装/卸载配置脚本
```

---

## 🧪 开发自检与调试

```bash
npm run check    # 执行全部 JS / CJS 语法检查
npm test         # 运行 monitor / runtime / quota 三个单元测试套件
```

### 实机冒烟测试与状态日志
冒烟产物写入系统临时目录 `%TEMP%\mcode-pet-smoke`，不会污染源码目录：
```powershell
$env:MCODE_PET_SMOKE = "1"
$env:MCODE_PET_SMOKE_SHOTS = "1"
# 建议在未连接活跃会话的空目录测试全部状态断言
$env:MCODE_SESSIONS_DIR = "$env:TEMP\empty-mcode-sessions"
node_modules\electron\dist\electron.exe .
```
排查动画触发问题可设置 `MCODE_PET_DEBUG=1`，状态机与渲染层切换日志会记录到 `%TEMP%\mcode-pet-debug.log`。

---

## 📄 形象来源与制作鸣谢 (Credits)

- **原始角色形象**：本桌宠内置的两套角色原型（**海螺版**与**章鱼娘**）均出自 B站 UP 主 **ZipZipPipe** 原创设计的 AI 娘系列设定，其中 **章鱼娘** 形象已获得 **MiniMax 官方认证**（感谢原作者的精彩创作！）。
- **形象重构与动画制作**：由 **Gemini 4 Hydrogen** 完成双形象的 Q 版化视觉重构以及桌宠全套动画制作。
- **程序工程与具体制作**：由 **MiniMax M4** 完成桌面程序的具体工程制作（包括 320px 图集封装与闪烁校准、Electron 独立桌面版主/渲染程序、宿主窗口附着自启，以及 `MiniMax Code` 遥测与额度监控系统的实现）。

> 本项目仅作开源技术分享与非商业学习交流使用，欢迎通过 Issue 或 Pull Request 交流改进！
